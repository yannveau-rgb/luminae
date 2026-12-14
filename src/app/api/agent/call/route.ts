import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { assertConversationAccess, AuthError, requireAgent } from '@/lib/auth';
import { broadcast } from '@/lib/broadcast';
import { formatAgentPublicName } from '@/lib/cobrowse';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';
import { sanitizeIceCandidates, sanitizeSdp } from '@/lib/webrtc';

/**
 * POST /api/agent/call
 * Signalisation WebRTC côté conseiller (appel audio + demande de partage d'écran complet).
 * Accessible uniquement aux conseillers authentifiés.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));
    const { conversationId, action, callId, sdp, candidates } = body as {
      conversationId?: string;
      action?: 'invite' | 'offer' | 'answer' | 'ice' | 'request_screen' | 'hangup';
      callId?: string;
      sdp?: unknown;
      candidates?: unknown;
    };

    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'ID de conversation invalide.' }, { status: 400 });
    }
    await assertConversationAccess(agent, conversationId);

    if (!action || !['invite', 'offer', 'answer', 'ice', 'request_screen', 'hangup'].includes(action)) {
      return NextResponse.json({ error: 'Action d’appel non reconnue.' }, { status: 400 });
    }

    const publicAgentName = formatAgentPublicName(agent.full_name);
    const resolvedCallId = typeof callId === 'string' && isUuid(callId) ? callId : randomUUID();

    if (action === 'invite') {
      const mode = body.mode === 'screen_only' ? 'screen_only' : 'audio';
      await broadcast(`conv:${conversationId}`, 'call:invite', {
        call_id: resolvedCallId,
        agent_id: agent.id,
        agent_name: publicAgentName,
        mode
      });
      return NextResponse.json({ ok: true, callId: resolvedCallId, mode });
    }

    if (action === 'offer') {
      const cleanSdp = sanitizeSdp(sdp);
      if (!cleanSdp || cleanSdp.type !== 'offer') {
        return NextResponse.json({ error: 'Offre SDP invalide.' }, { status: 400 });
      }
      await broadcast(`conv:${conversationId}`, 'call:offer', {
        call_id: resolvedCallId,
        sdp: cleanSdp,
        from: 'agent',
        agent_name: publicAgentName
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'answer') {
      const cleanSdp = sanitizeSdp(sdp);
      if (!cleanSdp || cleanSdp.type !== 'answer') {
        return NextResponse.json({ error: 'Réponse SDP invalide.' }, { status: 400 });
      }
      await broadcast(`conv:${conversationId}`, 'call:answer', {
        call_id: resolvedCallId,
        sdp: cleanSdp,
        from: 'agent'
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'ice') {
      const cleanCandidates = sanitizeIceCandidates(candidates);
      if (cleanCandidates.length > 0) {
        await broadcast(`conv:${conversationId}`, 'call:ice', {
          call_id: resolvedCallId,
          candidates: cleanCandidates,
          from: 'agent'
        });
      }
      return NextResponse.json({ ok: true });
    }

    if (action === 'request_screen') {
      await broadcast(`conv:${conversationId}`, 'call:screen_request', {
        call_id: resolvedCallId,
        agent_name: publicAgentName
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'hangup') {
      const mode = body.mode === 'screen_only' ? 'screen_only' : 'audio';
      // Motif en liste fermée : le visiteur affiche un message, jamais un texte libre.
      const reason = ['connection_failed', 'timeout', 'no_answer', 'device_lost', 'error'].includes(body.reason) ? body.reason : undefined;
      await broadcast(`conv:${conversationId}`, 'call:hangup', {
        call_id: resolvedCallId,
        by: 'agent',
        agent_name: publicAgentName,
        mode,
        reason
      });
      const { data: sysMsg } = await supabaseAdmin()
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content:
            mode === 'screen_only'
              ? `Partage d’écran terminé par ${agent.full_name || publicAgentName}.`
              : `Appel audio terminé par ${agent.full_name || publicAgentName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Action invalide.' }, { status: 400 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/call]', err);
    return NextResponse.json({ error: 'Erreur de signalisation d’appel.' }, { status: 500 });
  }
}
