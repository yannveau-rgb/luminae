import { NextResponse } from 'next/server';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';
import { sanitizeIceCandidates, sanitizeSdp } from '@/lib/webrtc';

type VisitorCallAction =
  | 'accept'
  | 'reject'
  | 'offer'
  | 'answer'
  | 'ice'
  | 'screen_started'
  | 'screen_stopped'
  | 'screen_rejected'
  | 'hangup';

/** Motifs de refus/abandon acceptés : liste fermée, jamais de texte libre diffusé au conseiller. */
const ALLOWED_REASONS = [
  'mic_denied',
  'screen_cancelled',
  'screen_unsupported',
  'not_connected',
  'unsupported',
  'timeout',
  'no_answer',
  'connection_failed',
  'device_lost',
  'error'
] as const;

const ALLOWED_ACTIONS: readonly VisitorCallAction[] = [
  'accept',
  'reject',
  'offer',
  'answer',
  'ice',
  'screen_started',
  'screen_stopped',
  'screen_rejected',
  'hangup'
];

/**
 * POST /api/widget/call
 * Signalisation WebRTC côté visiteur (acceptation d'appel audio, négociation SDP/ICE,
 * partage d'écran complet à la demande, raccrochage).
 *
 * Sécurité :
 * - Vérification stricte du token visiteur + propriété de la conversation (anti-IDOR).
 * - Limitation de débit dédiée (appels vs signalisation ICE/SDP).
 * - Validation stricte des payloads SDP et ICE avant diffusion sur conv:{id}.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, conversationId, callId, action, sdp, candidates, reason, mode } = body as {
      token?: string;
      conversationId?: string;
      callId?: string;
      action?: VisitorCallAction;
      sdp?: unknown;
      candidates?: unknown;
      reason?: unknown;
      mode?: unknown;
    };

    if (!isUuid(token) || !isUuid(conversationId) || !action || !ALLOWED_ACTIONS.includes(action)) {
      return NextResponse.json({ error: 'Requête d’appel invalide.' }, { status: 400 });
    }

    const isSignal = action === 'offer' || action === 'answer' || action === 'ice';
    // Les signaux de fin ont leur propre seau : dans `call`, ils pouvaient tomber en 429
    // et laisser l'appel « en cours » côté conseiller.
    const isEnd =
      action === 'hangup' || action === 'screen_stopped' || action === 'reject' || action === 'screen_rejected';
    const rule = isSignal ? WIDGET_RULES.callSignal : isEnd ? WIDGET_RULES.callEnd : WIDGET_RULES.call;
    const limited = await enforce(rule, req, token);
    if (limited) return limited;

    const db = supabaseAdmin();
    const [{ data: visitor }, { data: conv }] = await Promise.all([
      db.from('visitors').select('id, display_name').eq('token', token).maybeSingle(),
      db.from('conversations').select('id, visitor_id').eq('id', conversationId).maybeSingle()
    ]);

    if (!visitor || !conv || conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    const safeCallId = typeof callId === 'string' && isUuid(callId) ? callId : '';
    const visitorName = visitor.display_name || 'Le visiteur';
    const safeReason =
      typeof reason === 'string' && (ALLOWED_REASONS as readonly string[]).includes(reason) ? reason : undefined;
    const safeMode = mode === 'screen_only' ? 'screen_only' : 'audio';

    if (action === 'accept') {
      await broadcast(`conv:${conversationId}`, 'call:accept', {
        call_id: safeCallId,
        visitor_name: visitorName
      });
      const { data: sysMsg } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content: `Appel audio démarré avec ${visitorName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
      return NextResponse.json({ ok: true });
    }

    if (action === 'reject') {
      await broadcast(`conv:${conversationId}`, 'call:reject', {
        call_id: safeCallId,
        visitor_name: visitorName,
        reason: safeReason
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'offer') {
      const cleanSdp = sanitizeSdp(sdp);
      if (!cleanSdp || cleanSdp.type !== 'offer') {
        return NextResponse.json({ error: 'Offre SDP invalide.' }, { status: 400 });
      }
      await broadcast(`conv:${conversationId}`, 'call:offer', {
        call_id: safeCallId,
        sdp: cleanSdp,
        from: 'visitor'
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'answer') {
      const cleanSdp = sanitizeSdp(sdp);
      if (!cleanSdp || cleanSdp.type !== 'answer') {
        return NextResponse.json({ error: 'Réponse SDP invalide.' }, { status: 400 });
      }
      await broadcast(`conv:${conversationId}`, 'call:answer', {
        call_id: safeCallId,
        sdp: cleanSdp,
        from: 'visitor'
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'ice') {
      const cleanCandidates = sanitizeIceCandidates(candidates);
      if (cleanCandidates.length > 0) {
        await broadcast(`conv:${conversationId}`, 'call:ice', {
          call_id: safeCallId,
          candidates: cleanCandidates,
          from: 'visitor'
        });
      }
      return NextResponse.json({ ok: true });
    }

    if (action === 'screen_started') {
      await broadcast(`conv:${conversationId}`, 'call:screen_started', {
        call_id: safeCallId,
        visitor_name: visitorName
      });
      const { data: sysMsg } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content: `Partage d’écran complet démarré par ${visitorName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
      return NextResponse.json({ ok: true });
    }

    if (action === 'screen_stopped') {
      await broadcast(`conv:${conversationId}`, 'call:screen_stopped', {
        call_id: safeCallId,
        visitor_name: visitorName
      });
      const { data: sysMsg } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content: `Partage d’écran arrêté par ${visitorName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
      return NextResponse.json({ ok: true });
    }

    if (action === 'screen_rejected') {
      await broadcast(`conv:${conversationId}`, 'call:screen_rejected', {
        call_id: safeCallId,
        visitor_name: visitorName,
        reason: safeReason
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'hangup') {
      await broadcast(`conv:${conversationId}`, 'call:hangup', {
        call_id: safeCallId,
        by: 'visitor',
        visitor_name: visitorName,
        mode: safeMode,
        reason: safeReason
      });
      const { data: sysMsg } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content:
            safeMode === 'screen_only'
              ? `Partage d’écran terminé par ${visitorName}.`
              : `Appel audio terminé par ${visitorName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Action invalide.' }, { status: 400 });
  } catch (err) {
    console.error('[widget/call]', err);
    return NextResponse.json({ error: 'Erreur de signalisation d’appel.' }, { status: 500 });
  }
}
