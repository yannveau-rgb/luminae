import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { escalateConversation } from '@/lib/bot-engine';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { parseHttpUrl } from '@/lib/safe-url';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';
import { getBotWithBrand } from '@/lib/multi-brand';
import { loadVisitorMessages } from '@/lib/widget-messages';
import type { VisitorContext } from '@/lib/types';

/**
 * POST /api/widget/escalate
 * Demande explicite de parler à un humain → escalade immédiate scopée sur le bot actif.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, contextToken, conversationId, context } = body as {
      token?: string;
      contextToken?: string;
      conversationId?: string;
      context?: VisitorContext;
    };
    if (!isUuid(token) || (conversationId !== undefined && conversationId !== null && !isUuid(conversationId))) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.escalate, req, token);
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
    const db = supabaseAdmin();
    let conv: any = auth.conversation;

    if (!conv) {
      const safeContextUrl = parseHttpUrl(context?.url)?.toString() ?? null;
      const insertPayload = {
        ...(isUuid(conversationId) ? { id: conversationId } : {}),
        visitor_id: ctx.visitorId,
        brand_id: ctx.brandId,
        bot_id: ctx.botId,
        site_id: ctx.siteId,
        source_url: safeContextUrl,
        os: context?.os ?? null,
        browser: context?.browser ?? null,
        device_type: context?.device_type ?? null
      };
      const { data: createdConv } = await db.from('conversations').insert(insertPayload).select('*').single();
      conv = createdConv;
    }

    if (!conv) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    if (conv.status === 'bot') {
      const bundle = await getBotWithBrand(ctx.botId);
      if (bundle) {
        await escalateConversation(conv as any, bundle.normalizedSettings, 'explicit');
      }
    }

    const [{ data: fresh }, messages] = await Promise.all([
      db.from('conversations').select('id, status').eq('id', conv.id).single(),
      loadVisitorMessages(conv.id)
    ]);
    if (!fresh) return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    return NextResponse.json({
      conversationId: fresh.id,
      status: fresh.status,
      messages
    });
  } catch (err: any) {
    console.error('[widget/escalate]', err);
    return NextResponse.json({ error: 'L’escalade n’a pas pu être effectuée.' }, { status: 500 });
  }
}
