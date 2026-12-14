import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { escalateConversation, runBotPipeline } from '@/lib/bot-engine';
import { evaluateWorkflows } from '@/lib/workflow-engine';
import { notifyAgents } from '@/lib/notify';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { formatNavigationEvent, parseHttpUrl } from '@/lib/safe-url';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';
import { dispatchBrandWebhook, dispatchSlackAlert } from '@/lib/integrations-dispatch';
import { getBotWithBrand } from '@/lib/multi-brand';
import { extractAnonymousAuthUserId, loadVisitorMessages } from '@/lib/widget-messages';
import { signAttachments } from '@/lib/storage';
import type { Database } from '@/lib/supabase/database.types';
import type { Attachment, Conversation, VisitorContext } from '@/lib/types';

type ConvRow = Database['public']['Tables']['conversations']['Row'];

export const maxDuration = 60;

/**
 * POST /api/widget/messages
 * Message du visiteur : vérifie le contexte signé du bot (`X-Luminae-Context`),
 * crée la conversation rattachée à `(brand_id, bot_id, site_id)`, insère le message,
 * exécute les workflows autorisés pour ce bot puis lance le moteur bot cloisonné.
 */
export async function POST(req: Request) {
  try {
    const authUserId = await extractAnonymousAuthUserId(req);
    const body = await req.json().catch(() => ({}));
    const { token, contextToken, conversationId, content, context, attachments } = body as {
      token?: string;
      contextToken?: string;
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
    const text = rawText || (pendingAttachments.length > 0 ? 'Pièce jointe' : '');
    if (!isUuid(token) || !text) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    // Quota AVANT tout travail coûteux.
    const limited = await enforce(WIDGET_RULES.message, req, token);
    if (limited) return limited;

    const auth = await authenticateWidgetAction({
      req,
      token,
      contextToken,
      conversationId: isUuid(conversationId) ? conversationId : null
    });
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { ctx } = auth;
    const bundle = await getBotWithBrand(ctx.botId);
    if (!bundle || bundle.bot.status !== 'active' || bundle.brand.status !== 'active') {
      return NextResponse.json({ error: 'Cet assistant est temporairement indisponible.' }, { status: 403 });
    }

    const inc = bundle.bot.incident_config;
    if (inc?.enabled && inc?.pause_new_messages) {
      const incMsg =
        typeof inc.message === 'string' && inc.message.trim()
          ? inc.message.trim()
          : 'Incident en cours : la messagerie est momentanément suspendue pendant le rétablissement du service.';
      return NextResponse.json({ error: incMsg, incident: true }, { status: 503 });
    }

    const db = supabaseAdmin();
    await db
      .from('visitors')
      .update({
        last_seen_at: new Date().toISOString(),
        ...(authUserId && !ctx.visitor.auth_user_id ? { auth_user_id: authUserId } : {})
      })
      .eq('id', ctx.visitorId);

    // Résoudre la conversation sur CE bot uniquement : existante et non résolue, sinon nouvelle.
    let conv: ConvRow | null = null;
    if (isUuid(conversationId)) {
      const { data } = await db
        .from('conversations')
        .select('*')
        .eq('id', conversationId)
        .eq('visitor_id', ctx.visitorId)
        .eq('bot_id', ctx.botId)
        .maybeSingle();
      if (data && data.status !== 'resolved') conv = data;
    }

    let isNewConversation = false;
    if (!conv) {
      isNewConversation = true;
      const safeContextUrl = parseHttpUrl(context?.url)?.toString() ?? null;
      const base = {
        visitor_id: ctx.visitorId,
        brand_id: ctx.brandId,
        bot_id: ctx.botId,
        site_id: ctx.siteId,
        source_url: safeContextUrl,
        os: context?.os ?? null,
        browser: context?.browser ?? null,
        device_type: context?.device_type ?? null
      };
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
      await broadcast('inbox:all', 'inbox:update', {
        conversation_id: conv.id,
        brand_id: ctx.brandId,
        bot_id: ctx.botId
      });
    } else if (context?.url && parseHttpUrl(context.url)) {
      const validatedNewUrl = parseHttpUrl(context.url)!.toString();
      if (conv.source_url !== validatedNewUrl) {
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

    const { data: msg, error: msgErr } = await db
      .from('messages')
      .insert({ conversation_id: conv.id, sender: 'visitor', content: text })
      .select('*')
      .single();
    if (msgErr) throw new Error(msgErr.message);

    const wasSnoozed = Boolean((conv as any).snoozed_until && new Date((conv as any).snoozed_until).getTime() > Date.now());
    if ((conv as any).snoozed_until) {
      await db
        .from('conversations')
        .update({ snoozed_until: null, updated_at: new Date().toISOString() } as any)
        .eq('id', conv.id);
      (conv as any).snoozed_until = null;
      if (wasSnoozed) {
        const { data: wakeNote } = await db
          .from('messages')
          .insert({
            conversation_id: conv.id,
            sender: 'system',
            content: 'Mise en pause levée automatiquement : nouveau message du correspondant.',
            internal_note: true
          })
          .select('*')
          .single();
        if (wakeNote) await broadcast(`conv:internal:${conv.id}`, 'note:new', wakeNote);
        await broadcast(`conv:internal:${conv.id}`, 'conversation:update', {
          id: conv.id,
          status: conv.status,
          snoozed_until: null
        });
      }
    }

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

    await Promise.all([
      broadcast(`conv:${conv.id}`, 'message:new', { ...msg, attachments: signedMsgAttachments }),
      broadcast(`conv:${conv.id}`, 'conversation:update', { id: conv.id, status: conv.status }),
      broadcast('inbox:all', 'inbox:update', {
        conversation_id: conv.id,
        brand_id: ctx.brandId,
        bot_id: ctx.botId
      })
    ]);

    if (isNewConversation) {
      void dispatchBrandWebhook(ctx.brandId, 'conversation.created', {
        conversationId: conv.id,
        botId: ctx.botId,
        visitorId: ctx.visitorId,
        sourceUrl: conv.source_url
      });
      void dispatchSlackAlert(ctx.brandId, 'new_conversation', {
        title: 'Nouvelle conversation',
        summary: text.slice(0, 140),
        conversationId: conv.id,
        brandName: bundle.brand.name
      });
    }
    void dispatchBrandWebhook(ctx.brandId, 'message.visitor', {
      conversationId: conv.id,
      messageId: msg.id,
      botId: ctx.botId,
      content: text.slice(0, 500)
    });

    // Workflows intelligents cloisonnés par bot
    let workflowAnswered = false;
    let wfSuggestCall = false;
    try {
      const wfResult = await evaluateWorkflows({
        conversationId: conv.id,
        botId: ctx.botId,
        brandId: ctx.brandId,
        visitorMessage: text,
        sourceUrl: conv.source_url
      });

      wfSuggestCall = Boolean(wfResult.suggestCall);

      const noteContents = [
        ...wfResult.internalNotes,
        ...wfResult.tags.map((tag) => `Tag automatique : ${tag}`)
      ];
      if (noteContents.length > 0) {
        const { data: notes } = await db
          .from('messages')
          .insert(
            noteContents.map((noteText) => ({
              conversation_id: conv.id,
              sender: 'system' as const,
              content: noteText,
              internal_note: true
            }))
          )
          .select('*');
        for (const n of notes ?? []) await broadcast(`conv:internal:${conv.id}`, 'note:new', n);
      }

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

      if (wfResult.diagnosticsToTrigger.length > 0 && conv.status === 'bot') {
        const actorLabel =
          bundle.normalizedSettings.bot_name || bundle.bot.display_name || bundle.bot.name || 'Lumi';
        const diagNotes: string[] = [];
        const fallbackReplies: string[] = [];

        for (const kind of wfResult.diagnosticsToTrigger) {
          if (kind === 'speed_test') {
            await broadcast(`conv:${conv.id}`, 'assist:speed_test', { agent_name: actorLabel });
            diagNotes.push('Test de débit internet lancé automatiquement par un workflow.');
            fallbackReplies.push(
              'Je viens d’ouvrir un test rapide de votre débit internet. Dès que vous m’aurez envoyé le résultat, je l’analyserai pour vous aider.'
            );
          } else if (kind === 'media_test') {
            await broadcast(`conv:${conv.id}`, 'assist:media_test', { agent_name: actorLabel });
            diagNotes.push('Test Micro & Caméra lancé automatiquement par un workflow.');
            fallbackReplies.push(
              'Je viens d’ouvrir le testeur Micro & Caméra. Envoyez-moi le rapport à la fin du test afin que je puisse l’analyser.'
            );
          } else if (kind === 'technical_diagnostic') {
            await broadcast(`conv:${conv.id}`, 'diagnostic:request', { agent_name: actorLabel });
            diagNotes.push('Résumé technique demandé automatiquement par un workflow.');
            fallbackReplies.push(
              'Pouvez-vous accepter l’envoi du résumé technique ? Je vais analyser les erreurs détectées dès réception.'
            );
          }
        }

        if (diagNotes.length > 0) {
          const { data: insertedDiagNotes } = await db
            .from('messages')
            .insert(
              diagNotes.map((content) => ({
                conversation_id: conv.id,
                sender: 'system' as const,
                content,
                internal_note: true
              }))
            )
            .select('*');
          for (const dn of insertedDiagNotes ?? []) {
            await broadcast(`conv:internal:${conv.id}`, 'note:new', dn);
          }
        }

        if (conv.status === 'bot' && wfResult.botReplies.length === 0 && fallbackReplies.length > 0) {
          const { data: botDiagMsgs } = await db
            .from('messages')
            .insert({
              conversation_id: conv.id,
              sender: 'bot' as const,
              content: fallbackReplies[0]
            })
            .select('*')
            .single();
          if (botDiagMsgs) {
            await broadcast(`conv:${conv.id}`, 'message:new', botDiagMsgs);
          }
          workflowAnswered = true;
        }
      }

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
          await escalateConversation(conv as unknown as Conversation, bundle.normalizedSettings, 'explicit');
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
      try {
        await runBotPipeline(conv.id, text);
      } catch (botErr) {
        console.error('[widget/messages] pipeline bot', botErr);
        await broadcast(`conv:${conv.id}`, 'typing', { from: 'bot', on: false });
      }
    } else if (conv.status !== 'bot' && conv.status !== 'resolved') {
      await notifyAgents({
        type: 'new_message',
        title: 'Nouveau message du visiteur',
        body: text.slice(0, 140),
        conversationId: conv.id,
        brandId: ctx.brandId,
        onlyAgentId: conv.status === 'assigned' ? conv.assigned_agent_id ?? undefined : undefined
      });
    }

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
