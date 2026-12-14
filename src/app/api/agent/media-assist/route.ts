import { NextResponse } from 'next/server';
import { assertConversationAccess, AuthError, requireAgent } from '@/lib/auth';
import { broadcast } from '@/lib/broadcast';
import { formatAgentPublicName } from '@/lib/cobrowse';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

/**
 * POST /api/agent/media-assist
 * Actions d'assistance rapide côté conseiller :
 *  - 'request_media_test'  : ouvre le testeur interactif Micro & Caméra chez le visiteur
 *  - 'request_speed_test'  : lance le test de débit internet chez le visiteur
 *  - 'request_screenshot'  : propose au visiteur d'envoyer une capture d'écran en 1 clic
 *  - 'send_quick_assist'   : envoie une carte Assistance rapide Windows avec code à 6 caractères
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));
    const { conversationId, action, code } = body as {
      conversationId?: string;
      action?: 'request_media_test' | 'request_speed_test' | 'request_screenshot' | 'send_quick_assist';
      code?: string;
    };

    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'ID de conversation invalide.' }, { status: 400 });
    }
    await assertConversationAccess(agent, conversationId);

    const publicAgentName = formatAgentPublicName(agent.full_name);
    const actorName = agent.full_name || agent.email;
    const db = supabaseAdmin();

    if (action === 'request_media_test') {
      await broadcast(`conv:${conversationId}`, 'assist:media_test', {
        agent_name: publicAgentName
      });
      const { data: sysMsg } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content: `Test interactif Micro & Caméra envoyé au visiteur par ${actorName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
      return NextResponse.json({ ok: true });
    }

    if (action === 'request_speed_test') {
      await broadcast(`conv:${conversationId}`, 'assist:speed_test', {
        agent_name: publicAgentName
      });
      const { data: sysMsg } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content: `Test de débit internet envoyé au visiteur par ${actorName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
      return NextResponse.json({ ok: true });
    }

    if (action === 'request_screenshot') {
      const { data: sysMsg } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content: `Demande de capture d’écran envoyée au visiteur par ${actorName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
      await broadcast(`conv:${conversationId}`, 'assist:screenshot', {
        id: sysMsg?.id ?? null,
        agent_name: publicAgentName
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'send_quick_assist') {
      const cleanCode = typeof code === 'string' ? code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8) : '';
      if (cleanCode.length < 6) {
        return NextResponse.json(
          { error: 'Saisissez un code Assistance rapide valide (6 caractères).' },
          { status: 400 }
        );
      }

      await broadcast(`conv:${conversationId}`, 'assist:quick_assist', {
        agent_name: publicAgentName,
        code: cleanCode
      });

      const { data: sysMsg } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          // Code partiel seulement : la note interne reste lisible de toute l'équipe.
          content: `Carte Assistance rapide Windows envoyée (code ••••${cleanCode.slice(-2)}) par ${actorName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (sysMsg) await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);

      // Le client connaît déjà le code (il vient de le saisir) : on ne le renvoie pas.
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Action non reconnue.' }, { status: 400 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/media-assist]', err);
    return NextResponse.json({ error: 'Impossible d’envoyer la demande d’assistance.' }, { status: 500 });
  }
}
