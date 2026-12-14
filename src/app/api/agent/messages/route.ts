import { NextResponse } from 'next/server';
import { assertBrandAccess, assertConversationAccess, AuthError, requireAgent } from '@/lib/auth';
import { getBotWithBrand } from '@/lib/multi-brand';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { origineEtrangere } from '@/lib/csrf';
import { sanitizeHtml } from '@/lib/sanitize';
import { formatAgentPublicName } from '@/lib/cobrowse';
import { notifyAgents } from '@/lib/notify';
import { sendReplyNotificationEmail } from '@/lib/email-continuity';
import { signAttachments } from '@/lib/storage';
import { extractDiagnosticReceipts } from '@/lib/support-helpers';
import { isUuid } from '@/lib/utils';
import type { Database } from '@/lib/supabase/database.types';
import type { Attachment } from '@/lib/types';

type ConvUpdate = Database['public']['Tables']['conversations']['Update'];

interface AttachmentInput {
  storage_path: string;
  file_name?: string;
  mime_type?: string;
  size_bytes?: number;
}

/** Texte brut dérivé d'un HTML (pour la colonne `content`, l'IA, les notifs). */
function htmlToText(html: string): string {
  return html
    .replace(/<\s*(br|\/p|\/div|\/li)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * POST /api/agent/messages
 * Message d'un agent (ou note interne) dans une conversation.
 * Une réponse sur une conversation « waiting »/« bot » vaut prise en charge.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));
    const { conversationId, content, contentHtml, internalNote, replyToNoteId, attachments } = body as {
      conversationId?: string;
      content?: string;
      contentHtml?: string;
      internalNote?: boolean;
      replyToNoteId?: string;
      attachments?: AttachmentInput[];
    };

    // Contenu riche éventuel : on sanitise le HTML et on dérive le texte brut.
    const rawHtml = (contentHtml ?? '').toString();
    const safeHtml = rawHtml ? sanitizeHtml(rawHtml).slice(0, 8000) : '';
    const text = (safeHtml ? htmlToText(safeHtml) : (content ?? '').toString().trim()).slice(0, 4000);
    const expectedPrefix = conversationId ? `conversations/${conversationId}/` : '';
    const requestedFiles = Array.isArray(attachments) ? attachments : [];
    const files = requestedFiles
      .filter(
        (a) =>
          a &&
          typeof a.storage_path === 'string' &&
          expectedPrefix !== '' &&
          (a.storage_path.startsWith(expectedPrefix) || a.storage_path.startsWith('canned/')) &&
          !a.storage_path.includes('..')
      )
      .slice(0, 10);

    // Une pièce jointe écartée (autre conversation, chemin invalide, au-delà de
    // 10) ne doit pas disparaître en silence : l'agent croirait l'avoir envoyée.
    if (requestedFiles.length > files.length) {
      return NextResponse.json(
        {
          error:
            'Certaines pièces jointes ne peuvent pas être envoyées (elles appartiennent à une autre conversation ou dépassent la limite de 10). Retirez-les puis réessayez.'
        },
        { status: 400 }
      );
    }

    // Un message doit avoir du texte OU au moins une pièce jointe.
    if (!conversationId || (!text && files.length === 0)) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: conv } = await db.from('conversations').select('*').eq('id', conversationId).maybeSingle();
    if (!conv) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }
    await assertBrandAccess(agent, conv.brand_id);

    // Validation stricte côté serveur de `replyToNoteId` : une réponse à une note interne
    // est OBLIGATOIREMENT interne, même si `internalNote` est omis ou falsifié côté client.
    let parentNote: { id: string; conversation_id: string; internal_note: boolean; agent_id: string | null } | null = null;
    if (replyToNoteId !== undefined && replyToNoteId !== null && replyToNoteId !== '') {
      if (typeof replyToNoteId !== 'string' || !isUuid(replyToNoteId)) {
        return NextResponse.json({ error: 'Identifiant de note parente invalide.' }, { status: 400 });
      }
      const { data: noteRow } = await db
        .from('messages')
        .select('id, conversation_id, internal_note, agent_id')
        .eq('id', replyToNoteId)
        .maybeSingle();
      if (!noteRow || noteRow.conversation_id !== conv.id || !noteRow.internal_note) {
        return NextResponse.json({ error: 'Note interne parente introuvable dans cette conversation.' }, { status: 404 });
      }
      parentNote = noteRow;
    }

    const effectiveInternal = Boolean(internalNote) || Boolean(parentNote);

    const { data: msg, error: msgErr } = await db
      .from('messages')
      .insert({
        conversation_id: conv.id,
        sender: 'agent',
        agent_id: agent.id,
        content: text || (files.length ? '(pièce jointe)' : ''),
        content_html: safeHtml && safeHtml !== text ? safeHtml : null,
        internal_note: effectiveInternal
      })
      .select('*')
      .single();
    if (msgErr) throw new Error(msgErr.message);

    // Enregistrement des pièces jointes rattachées à ce message.
    let signedFiles: (Attachment & { url: string | null })[] = [];
    if (files.length > 0) {
      const { data: inserted } = await db
        .from('attachments')
        .insert(
          files.map((f) => ({
            message_id: msg.id,
            storage_path: f.storage_path,
            file_name: f.file_name ?? null,
            mime_type: f.mime_type ?? null,
            size_bytes: typeof f.size_bytes === 'number' ? f.size_bytes : null
          }))
        )
        .select('*');
      signedFiles = await signAttachments((inserted ?? []) as Attachment[]);
    }

    // Prise en charge automatique + remise à zéro des non-lus (uniquement sur réponse publique).
    const patch: ConvUpdate = { updated_at: new Date().toISOString(), unread_count: 0 };
    if (!effectiveInternal && (conv.status === 'waiting' || conv.status === 'bot')) {
      patch.status = 'assigned';
      patch.assigned_agent_id = agent.id;
    }
    const { data: fresh, error: upErr } = await db
      .from('conversations')
      .update(patch)
      .eq('id', conv.id)
      .select('*')
      .single();
    if (upErr || !fresh) throw new Error(upErr?.message ?? 'Mise à jour impossible.');

    const publicAgentName = formatAgentPublicName(agent.full_name);
    const enriched = { ...msg, agent_name: publicAgentName, attachments: signedFiles };
    if (effectiveInternal) {
      // SEC-C01 : ne jamais diffuser une note interne sur `conv:{id}` auquel le visiteur est abonné.
      await broadcast(`conv:internal:${conv.id}`, 'note:new', enriched);

      // Notifie l'auteur de la note parente ainsi que les collègues mentionnés via @Prénom
      const notifiedIds = new Set<string>();
      const notifyTasks: Promise<void>[] = [];
      if (parentNote?.agent_id && parentNote.agent_id !== agent.id) {
        notifiedIds.add(parentNote.agent_id);
        notifyTasks.push(
          notifyAgents({
            type: 'mention',
            title: `Réponse de ${publicAgentName} à votre note interne`,
            body: text.slice(0, 140),
            conversationId: conv.id,
            onlyAgentId: parentNote.agent_id,
            exceptAgentId: agent.id,
            brandId: conv.brand_id
          })
        );
      }

      const mentionMatches = [...text.matchAll(/@([^\s@,.;:!?]{2,32})/g)].map((m) => m[1].toLowerCase());
      if (mentionMatches.length > 0) {
        const { data: teamRows } = await db.from('agents').select('id, full_name, email');
        for (const member of teamRows ?? []) {
          if (member.id === agent.id || notifiedIds.has(member.id)) continue;
          const full = (member.full_name ?? '').toLowerCase();
          const first = full.split(/\s+/)[0] ?? '';
          const emailLocal = (member.email ?? '').split('@')[0]?.toLowerCase() ?? '';
          if (mentionMatches.some((q) => (first && first.startsWith(q)) || (full && full.includes(q)) || (emailLocal && emailLocal.startsWith(q)))) {
            notifiedIds.add(member.id);
            notifyTasks.push(
              notifyAgents({
                type: 'mention',
                title: `${agent.full_name ?? agent.email} vous a mentionné`,
                body: text.slice(0, 140),
                conversationId: conv.id,
                onlyAgentId: member.id,
                exceptAgentId: agent.id,
                brandId: conv.brand_id
              })
            );
          }
        }
      }
      if (notifyTasks.length > 0) {
        await Promise.allSettled(notifyTasks);
      }
    } else {
      await broadcast(`conv:${conv.id}`, 'message:new', enriched);
    }
    await broadcast(`conv:${conv.id}`, 'conversation:update', {
      id: fresh.id,
      status: fresh.status,
      updated_at: fresh.updated_at
    });
    await broadcast(`conv:internal:${conv.id}`, 'conversation:update', {
      id: fresh.id,
      status: fresh.status,
      assigned_agent_id: fresh.assigned_agent_id,
      unread_count: fresh.unread_count
    });
    await broadcast('inbox:all', 'inbox:update', { conversation_id: fresh.id });

    // Continuité par e-mail : si le visiteur a renseigné son e-mail et n'a pas été vu depuis > 2 min,
    // on lui envoie la réponse avec un lien direct pour reprendre sa conversation (best-effort).
    if (!effectiveInternal && text) {
      const { data: vis } = await db
        .from('visitors')
        .select('display_name, email, last_seen_at')
        .eq('id', conv.visitor_id)
        .maybeSingle();
      if (vis?.email) {
        const lastSeenMs = vis.last_seen_at ? new Date(vis.last_seen_at).getTime() : 0;
        if (Date.now() - lastSeenMs > 2 * 60 * 1000) {
          const [botBundle, siteRow] = await Promise.all([
            getBotWithBrand(conv.bot_id).catch(() => null),
            conv.site_id
              ? db.from('brand_sites').select('public_key').eq('id', conv.site_id).maybeSingle()
              : Promise.resolve({ data: null })
          ]);
          sendReplyNotificationEmail({
            to: vis.email,
            visitorName: vis.display_name,
            agentName: publicAgentName,
            ticketNumber: fresh.ticket_number,
            conversationId: fresh.id,
            replyText: text,
            resumeUrl: fresh.source_url,
            brandName: botBundle?.brand.name,
            brandColor: botBundle?.brand.primary_color,
            siteKey: siteRow.data?.public_key ?? null
          }).catch(() => {});
        }
      }
    }

    const { diagnostic: cleanDiag } = extractDiagnosticReceipts(fresh.diagnostic as Record<string, unknown> | null);
    return NextResponse.json({ message: enriched, conversation: { ...fresh, diagnostic: cleanDiag } });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/messages POST]', err);
    return NextResponse.json({ error: 'Le message n’a pas pu être envoyé.' }, { status: 500 });
  }
}

/**
 * PATCH /api/agent/messages
 * Édition en temps réel d'un message envoyé (ou d'une note interne) :
 * met à jour le message en base et diffuse `message:update` au correspondant.
 */
export async function PATCH(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));
    const { messageId, content, contentHtml } = body as {
      messageId?: string;
      content?: string;
      contentHtml?: string;
    };

    if (!messageId || typeof messageId !== 'string') {
      return NextResponse.json({ error: 'Identifiant du message manquant.' }, { status: 400 });
    }

    const rawHtml = (contentHtml ?? '').toString();
    const safeHtml = rawHtml ? sanitizeHtml(rawHtml).slice(0, 8000) : '';
    const text = (safeHtml ? htmlToText(safeHtml) : (content ?? '').toString().trim()).slice(0, 4000);
    if (!text) {
      return NextResponse.json({ error: 'Le message ne peut pas être vide.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: existing } = await db
      .from('messages')
      .select('*')
      .eq('id', messageId)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Message introuvable.' }, { status: 404 });
    }
    await assertConversationAccess(agent, existing.conversation_id);
    // Seuls les messages d'agent sont modifiables : l'auteur, ou un admin (modération).
    if (existing.sender !== 'agent' || (existing.agent_id !== agent.id && agent.role !== 'admin')) {
      return NextResponse.json({ error: 'Vous ne pouvez modifier que vos propres messages.' }, { status: 403 });
    }
    if (existing.deleted_at) {
      return NextResponse.json({ error: 'Ce message a été supprimé.' }, { status: 410 });
    }

    // Contenu édité (texte + rendu riche éventuel).
    const patch = {
      content: text,
      content_html: safeHtml && safeHtml !== text ? safeHtml : null
    };

    // `edited_at` alimente la mention « modifié » chez le correspondant.
    const { data: updated, error: upErr } = await db
      .from('messages')
      .update({ ...patch, edited_at: new Date().toISOString() })
      .eq('id', messageId)
      .select('*')
      .single();

    if (upErr || !updated) {
      throw new Error(upErr?.message ?? 'Échec de la modification.');
    }

    const { data: rawFiles } = await db
      .from('attachments')
      .select('*')
      .eq('message_id', updated.id);
    const signedFiles = await signAttachments((rawFiles ?? []) as Attachment[]);

    let authorName = agent.full_name;
    if (updated.agent_id && updated.agent_id !== agent.id) {
      const { data: author } = await db.from('agents').select('full_name').eq('id', updated.agent_id).maybeSingle();
      authorName = author?.full_name ?? null;
    }
    const enriched = {
      ...updated,
      agent_name: formatAgentPublicName(authorName),
      attachments: signedFiles
    };

    // L'édition ne change pas l'ordre des messages, mais elle doit rafraîchir
    // l'horodatage de la conversation — sinon la boîte de réception ne remonte
    // pas la conversation modifiée (bulle « dernier message » figée).
    const now = new Date().toISOString();
    await db.from('conversations').update({ updated_at: now }).eq('id', updated.conversation_id);

    if (updated.internal_note) {
      await broadcast(`conv:internal:${updated.conversation_id}`, 'message:update', enriched);
    } else {
      await broadcast(`conv:${updated.conversation_id}`, 'message:update', enriched);
    }
    await broadcast(`conv:${updated.conversation_id}`, 'conversation:update', {
      id: updated.conversation_id,
      updated_at: now
    });
    await broadcast('inbox:all', 'inbox:update', { conversation_id: updated.conversation_id });

    return NextResponse.json({ message: enriched });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/messages PATCH]', err);
    return NextResponse.json({ error: 'Impossible de modifier ce message.' }, { status: 500 });
  }
}

/**
 * DELETE /api/agent/messages
 * Suppression en temps réel d'un message (ou d'une note interne).
 *
 * Suppression LOGIQUE (`deleted_at` / `deleted_by`) : la ligne est conservée
 * pour la traçabilité (qui, quand, quel contenu) et simplement écartée des
 * listes par un filtre `deleted_at is null`. Elle est effacée définitivement
 * lors de la purge de conservation, en cascade avec la conversation. Diffuse
 * `message:delete` pour que le message s'efface immédiatement chez le
 * correspondant.
 */
export async function DELETE(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent();
    const url = new URL(req.url);
    let messageId = url.searchParams.get('id') ?? '';
    if (!messageId) {
      const body = await req.json().catch(() => ({}));
      messageId = typeof body.messageId === 'string' ? body.messageId : '';
    }

    if (!messageId) {
      return NextResponse.json({ error: 'Identifiant du message manquant.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: existing } = await db
      .from('messages')
      .select('id, conversation_id, internal_note, sender, agent_id, deleted_at')
      .eq('id', messageId)
      .maybeSingle();

    if (!existing) {
      return NextResponse.json({ error: 'Message introuvable.' }, { status: 404 });
    }
    await assertConversationAccess(agent, existing.conversation_id);
    if (existing.sender !== 'agent' || (existing.agent_id !== agent.id && agent.role !== 'admin')) {
      return NextResponse.json({ error: 'Vous ne pouvez supprimer que vos propres messages.' }, { status: 403 });
    }
    // Idempotent : rejouer une suppression déjà faite n'est pas une erreur.
    if (existing.deleted_at) {
      return NextResponse.json({ ok: true, id: existing.id });
    }

    const now = new Date().toISOString();
    const { error: delErr } = await db
      .from('messages')
      .update({ deleted_at: now, deleted_by: agent.id })
      .eq('id', existing.id);
    if (delErr) {
      throw new Error(delErr.message);
    }

    // La suppression ne change pas l'ordre des messages mais doit rafraîchir
    // l'horodatage de la conversation (aperçu « dernier message » de la boîte).
    await db.from('conversations').update({ updated_at: now }).eq('id', existing.conversation_id);

    const deletePayload = { id: existing.id, conversation_id: existing.conversation_id };
    if (existing.internal_note) {
      await broadcast(`conv:internal:${existing.conversation_id}`, 'message:delete', deletePayload);
    } else {
      await broadcast(`conv:${existing.conversation_id}`, 'message:delete', deletePayload);
    }
    await broadcast(`conv:${existing.conversation_id}`, 'conversation:update', {
      id: existing.conversation_id,
      updated_at: now
    });
    await broadcast('inbox:all', 'inbox:update', { conversation_id: existing.conversation_id });

    return NextResponse.json({ ok: true, id: existing.id });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/messages DELETE]', err);
    return NextResponse.json({ error: 'Impossible de supprimer ce message.' }, { status: 500 });
  }
}
