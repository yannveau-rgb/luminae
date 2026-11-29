import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { escalateConversation, runBotPipeline } from '@/lib/bot-engine';
import { evaluateWorkflows } from '@/lib/workflow-engine';
import { notifyAgents } from '@/lib/notify';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { formatNavigationEvent, parseHttpUrl } from '@/lib/safe-url';
import { isUuid } from '@/lib/utils';
import { extractAnonymousAuthUserId, loadVisitorMessages } from '@/lib/widget-messages';
import { signAttachments } from '@/lib/storage';
import type { Database } from '@/lib/supabase/database.types';
import type { Attachment, BotSettings, Conversation, VisitorContext } from '@/lib/types';

type ConvRow = Database['public']['Tables']['conversations']['Row'];

export const maxDuration = 60;

/**
 * POST /api/widget/messages
 * Message du visiteur : crée la conversation si besoin, insère le message,
 * puis lance le moteur bot (statut « bot ») ou notifie les agents.
 */
export async function POST(req: Request) {
  try {
    const authUserId = await extractAnonymousAuthUserId(req);
    const body = await req.json().catch(() => ({}));
    const { token, conversationId, content, context, attachments } = body as {
      token?: string;
      conversationId?: string;
      content?: string;
      context?: VisitorContext;
      attachments?: Array<{
        storage_path: string;
        file_name: string;
        mime_type: string;
        size_bytes: number;
      }>;
    };

    const pendingAttachments = Array.isArray(attachments)
      ? attachments
          .filter(
            (a) =>
              a &&
              typeof a.storage_path === 'string' &&
              typeof a.file_name === 'string' &&
              typeof a.mime_type === 'string' &&
              typeof a.size_bytes === 'number'
          )
          .slice(0, 3)
      : [];

    const rawText = (content ?? '').toString().trim().slice(0, 2000);
    const text = rawText || (pendingAttachments.length > 0 ? '📎 Pièce jointe' : '');
    if (!isUuid(token) || !text) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    // Quota AVANT tout travail : cette route déclenche un embedding puis une
    // complétion Mistral. C'est le point le plus coûteux de la surface publique.
    const limited = await enforce(WIDGET_RULES.message, req, token);
    if (limited) return limited;

    const db = supabaseAdmin();

    // Mode Incident avec pause des nouveaux messages : bloque proprement avant
    // toute création de conversation ou appel IA Mistral lors d'une panne massive.
    const { data: settingsInc } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
    const incStore =
      settingsInc?.suggestions && typeof settingsInc.suggestions === 'object' && !Array.isArray(settingsInc.suggestions)
        ? (settingsInc.suggestions as Record<string, unknown>)
        : null;
    const inc = incStore?.incident && typeof incStore.incident === 'object' ? (incStore.incident as Record<string, unknown>) : null;
    if (inc?.enabled && inc?.pause_new_messages) {
      const incMsg =
        typeof inc.message === 'string' && inc.message.trim()
          ? inc.message.trim()
          : 'Incident en cours : la messagerie est momentanément suspendue pendant le rétablissement du service.';
      return NextResponse.json({ error: incMsg, incident: true }, { status: 503 });
    }
    // Pas d'auth_user_id dans l'upsert : il écraserait un rattachement existant.
    // On ne le pose que s'il est vide (voir plus bas).
    const visitorPayload: Record<string, any> = { token, last_seen_at: new Date().toISOString() };

    let { data: visitor } = await db
      .from('visitors')
      .upsert(visitorPayload, { onConflict: 'token' })
      .select('*')
      .single();
    if (!visitor) {
      const { data: existing } = await db.from('visitors').select('*').eq('token', token).maybeSingle();
      visitor = existing;
    }
    if (visitor && authUserId && !visitor.auth_user_id) {
      await db.from('visitors').update({ auth_user_id: authUserId }).eq('id', visitor.id).is('auth_user_id', null);
      visitor.auth_user_id = authUserId;
    }
    if (!visitor) return NextResponse.json({ error: 'Visiteur introuvable.' }, { status: 500 });

    // Résoudre la conversation : existante et non résolue, sinon nouvelle.
    let conv: ConvRow | null = null;
    if (isUuid(conversationId)) {
      const { data } = await db
        .from('conversations')
        .select('*')
        .eq('id', conversationId)
        .eq('visitor_id', visitor.id)
        .maybeSingle();
      if (data && data.status !== 'resolved') conv = data;
    }
    if (!conv) {
      const safeContextUrl = parseHttpUrl(context?.url)?.toString() ?? null;
      const base = {
        visitor_id: visitor.id,
        source_url: safeContextUrl,
        os: context?.os ?? null,
        browser: context?.browser ?? null,
        device_type: context?.device_type ?? null
      };
      // Le client peut fournir l'id de la conversation pour s'abonner au canal
      // Realtime AVANT l'envoi (évite de rater la 1re réponse du bot). On l'utilise
      // seulement s'il est libre ; en cas de collision on laisse la base générer l'id.
      const desiredId = isUuid(conversationId) ? conversationId : undefined;
      let created: ConvRow | null = null;
      if (desiredId) {
        const { data } = await db.from('conversations').insert({ id: desiredId, ...base }).select('*').single();
        created = data;
      }
      if (!created) {
        const { data } = await db.from('conversations').insert(base).select('*').single();
        created = data;
      }
      if (!created) return NextResponse.json({ error: 'La conversation n’a pas pu être créée.' }, { status: 500 });
      conv = created;
      await broadcast('inbox:all', 'inbox:update', { conversation_id: conv.id });
    } else if (context?.url && parseHttpUrl(context.url)) {
      const validatedNewUrl = parseHttpUrl(context.url)!.toString();
      if (conv.source_url !== validatedNewUrl) {
        // Le visiteur a navigué vers une nouvelle page depuis son dernier message
        await db.from('conversations').update({ source_url: validatedNewUrl, updated_at: new Date().toISOString() }).eq('id', conv.id);
        conv.source_url = validatedNewUrl;

        const navContent = formatNavigationEvent(validatedNewUrl, context.title);
        const { data: navMsg } = await db
          .from('messages')
          .insert({
            conversation_id: conv.id,
            sender: 'system',
            content: navContent
          })
          .select('*')
          .single();

        if (navMsg) {
          await broadcast(`conv:${conv.id}`, 'message:new', navMsg);
        }
        await broadcast(`conv:${conv.id}`, 'conversation:update', { id: conv.id, source_url: validatedNewUrl });
      }
    }

    // Insérer le message visiteur.
    const { data: msg, error: msgErr } = await db
      .from('messages')
      .insert({ conversation_id: conv.id, sender: 'visitor', content: text })
      .select('*')
      .single();
    if (msgErr) throw new Error(msgErr.message);

    // Si la conversation était en snooze, la réponse du correspondant la réveille immédiatement.
    if ((conv as any).snoozed_until) {
      await db
        .from('conversations')
        .update({ snoozed_until: null, updated_at: new Date().toISOString() } as any)
        .eq('id', conv.id);
      (conv as any).snoozed_until = null;
    }

    // Rattacher les pièces jointes préalablement téléversées pour cette conversation.
    let signedMsgAttachments: (Attachment & { url: string | null })[] = [];
    const safePrefix = `conversations/${conv.id}/`;
    const validAtts = pendingAttachments.filter((a) => a.storage_path.startsWith(safePrefix));
    if (validAtts.length > 0) {
      const { data: insertedAtts } = await db
        .from('attachments')
        .insert(
          validAtts.map((a) => ({
            message_id: msg.id,
            storage_path: a.storage_path,
            file_name: a.file_name.slice(0, 120),
            mime_type: a.mime_type.slice(0, 100),
            size_bytes: a.size_bytes
          }))
        )
        .select('*');
      if (insertedAtts && insertedAtts.length > 0) {
        signedMsgAttachments = await signAttachments(insertedAtts as Attachment[]);
      }
    }

    await broadcast(`conv:${conv.id}`, 'message:new', { ...msg, attachments: signedMsgAttachments });
    await broadcast(`conv:${conv.id}`, 'conversation:update', { id: conv.id, status: conv.status });

    // Tout message du visiteur rafraîchit la boîte de réception. L'ancienne
    // version ne le faisait que pour les conversations déjà escaladées : le
    // compteur de non-lus (migration 0012) et le dernier message ne bougeaient
    // donc pas en direct pendant la phase bot.
    await broadcast('inbox:all', 'inbox:update', { conversation_id: conv.id });

    // Exécution des workflows intelligents (tagging, notes internes, auto-réponses, assignation)
    let workflowAnswered = false;
    let wfSuggestCall = false;
    try {
      const wfResult = await evaluateWorkflows({
        conversationId: conv.id,
        visitorMessage: text,
        sourceUrl: conv.source_url,
      });

      wfSuggestCall = Boolean(wfResult.suggestCall);

      // 1-2. Notes internes et tags : un seul insert, puis diffusion `note:new`
      // sur le canal isolé `conv:internal:${conv.id}` (SEC-C01).
      const noteContents = [
        ...wfResult.internalNotes,
        ...wfResult.tags.map((tag) => `🏷️ Tag automatique : ${tag}`)
      ];
      if (noteContents.length > 0) {
        const { data: notes } = await db
          .from('messages')
          .insert(
            noteContents.map((content) => ({
              conversation_id: conv.id,
              sender: 'system' as const,
              content,
              internal_note: true
            }))
          )
          .select('*');
        for (const n of notes ?? []) await broadcast(`conv:internal:${conv.id}`, 'note:new', n);
      }

      // 3. Réponses automatiques du workflow (linéaire ou Studio visuel)
      if (wfResult.botReplies.length > 0 && conv.status === 'bot') {
        const { data: botMsgs } = await db
          .from('messages')
          .insert(
            wfResult.botReplies.map((replyText) => ({
              conversation_id: conv.id,
              sender: 'bot' as const,
              content: replyText
            }))
          )
          .select('*');
        for (const bm of botMsgs ?? []) {
          await broadcast(`conv:${conv.id}`, 'message:new', bm);
        }
        workflowAnswered = true;
      }

      // 4. Assignation automatique d'un agent ou escalade si configuré dans le workflow
      if (wfResult.assignedAgentId) {
        if (isUuid(wfResult.assignedAgentId)) {
          await db.from('conversations').update({
            assigned_agent_id: wfResult.assignedAgentId,
            status: 'assigned'
          }).eq('id', conv.id);
          await broadcast(`conv:${conv.id}`, 'conversation:update', {
            id: conv.id,
            status: 'assigned'
          });
          await broadcast(`conv:internal:${conv.id}`, 'conversation:update', {
            id: conv.id,
            assigned_agent_id: wfResult.assignedAgentId,
            status: 'assigned'
          });
          conv.status = 'assigned';
          conv.assigned_agent_id = wfResult.assignedAgentId;
        } else if (conv.status === 'bot') {
          // Délègue à escalateConversation() pour bénéficier des horaires, du routage,
          // des alertes Slack/Webhooks et du résumé IA proactif.
          const { data: botSettingsRow } = await db.from('bot_settings').select('*').eq('id', 1).maybeSingle();
          await escalateConversation(conv as unknown as Conversation, botSettingsRow as BotSettings, 'explicit');
          const { data: postEsc } = await db
            .from('conversations')
            .select('status, assigned_agent_id')
            .eq('id', conv.id)
            .maybeSingle();
          if (postEsc) {
            conv.status = postEsc.status;
            conv.assigned_agent_id = postEsc.assigned_agent_id;
          }
        }
      } else if (wfResult.resolved) {
        await db.from('conversations').update({
          status: 'resolved',
          resolved_at: new Date().toISOString()
        }).eq('id', conv.id);
        await broadcast(`conv:${conv.id}`, 'conversation:update', {
          id: conv.id,
          status: 'resolved'
        });
        conv.status = 'resolved';
      }
    } catch (wfErr) {
      console.warn('[widget/messages] Erreur évaluation workflow:', wfErr);
    }

    if (conv.status === 'bot' && !workflowAnswered) {
      // Le moteur bot répond (ou escalade). Réponse et statut arrivent au widget
      // via Realtime (il est déjà abonné grâce à l'id fourni). Une panne du bot ne
      // doit PAS renvoyer 500 : le message visiteur est déjà enregistré et diffusé.
      try {
        await runBotPipeline(conv.id, text);
      } catch (botErr) {
        console.error('[widget/messages] pipeline bot', botErr);
        await broadcast(`conv:${conv.id}`, 'typing', { from: 'bot', on: false });
      }
    } else if (conv.status !== 'bot' && conv.status !== 'resolved') {
      // Déjà escaladée : notifier l'agent assigné ou toute l'équipe.
      await notifyAgents({
        type: 'new_message',
        title: 'Nouveau message du visiteur',
        body: text.slice(0, 140),
        conversationId: conv.id,
        onlyAgentId: conv.status === 'assigned' ? conv.assigned_agent_id ?? undefined : undefined
      });
    }

    // Statut à jour (l'escalade a pu passer la conversation en « waiting »).
    const [{ data: fresh }, latestMsgs] = await Promise.all([
      db.from('conversations').select('id, status').eq('id', conv.id).single(),
      loadVisitorMessages(conv.id)
    ]);

    return NextResponse.json({
      conversationId: conv.id,
      status: fresh?.status ?? conv.status,
      messages: latestMsgs.length > 0 ? latestMsgs : [msg],
      suggestCall: wfSuggestCall
    });
  } catch (err: any) {
    console.error('[widget/messages]', err);
    return NextResponse.json({ error: 'Le message n’a pas pu être envoyé. Réessayez.' }, { status: 500 });
  }
}
