import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { createRgpdRequest, getRgpdRequests } from '@/lib/rgpd-store';
import { notifyAgents } from '@/lib/notify';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';

export const maxDuration = 60;

/**
 * POST /api/widget/erase-request
 * Soumission d'une demande de droit à l'effacement RGPD supervisée (scopée sur la marque et le bot).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, contextToken, conversationId } = body as {
      token?: string;
      contextToken?: string;
      conversationId?: string;
    };

    if (!isUuid(token)) {
      return NextResponse.json({ error: 'Session invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.erase_request, req, token);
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
    const { ctx, conversation } = auth;
    const visitor = ctx.visitor;
    const db = supabaseAdmin();

    const visitorLabel =
      visitor.display_name ||
      visitor.email ||
      `Visiteur #${visitor.id.slice(0, 8)}`;

    const existing = await getRgpdRequests();
    const alreadyPending = existing.find((r) => r.visitor_id === visitor.id && r.status === 'pending');
    if (alreadyPending) {
      return NextResponse.json({
        ok: true,
        requestId: alreadyPending.id,
        alreadyPending: true,
        message: 'Votre demande d’effacement a déjà été transmise à notre équipe et est en cours de traitement.'
      });
    }

    const validConvId = conversation?.id ?? null;

    const rgpdReq = await createRgpdRequest({
      brand_id: ctx.brandId,
      bot_id: ctx.botId,
      visitor_id: visitor.id,
      visitor_name: visitorLabel,
      conversation_id: validConvId,
      source_url: conversation?.source_url ?? null
    });

    if (validConvId) {
      await db.from('messages').insert({
        conversation_id: validConvId,
        sender: 'system',
        content: `🔒 [RGPD] Le visiteur ${visitorLabel} a formulé une demande officielle de suppression de ses données personnelles (Droit à l'oubli). Une action manuelle de purge est requise par un conseiller ou l'administrateur.`,
        internal_note: true
      });
      await broadcast(`conv:${validConvId}`, 'message:new', {
        id: `sys_rgpd_${Date.now()}`,
        conversation_id: validConvId,
        sender: 'system',
        content: 'Votre demande d’effacement de données a été enregistrée et sera traitée manuellement par notre équipe.',
        created_at: new Date().toISOString()
      });
    }

    await notifyAgents({
      type: 'new_message',
      title: '🔒 Demande d’effacement RGPD',
      body: `Le visiteur ${visitorLabel} demande la purge manuelle de ses données personnelles.`,
      conversationId: validConvId ?? undefined,
      brandId: ctx.brandId
    });

    if (validConvId) {
      await broadcast('inbox:all', 'inbox:update', {
        conversation_id: validConvId,
        brand_id: ctx.brandId,
        bot_id: ctx.botId
      });
    }

    return NextResponse.json({
      ok: true,
      requestId: rgpdReq.id,
      message: 'Votre demande d’effacement a été transmise avec succès à notre équipe. Elle sera traitée manuellement dans le respect des délais RGPD.'
    });
  } catch (err: any) {
    console.error('[widget/erase-request]', err);
    return NextResponse.json(
      { error: 'Impossible de transmettre la demande d’effacement.' },
      { status: 500 }
    );
  }
}
