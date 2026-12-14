import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';
import { dispatchBrandWebhook } from '@/lib/integrations-dispatch';

/**
 * POST /api/widget/feedback
 * Vote 👍/👎 sur une réponse du bot (scopé sur le bot du visiteur).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { messageId, value, token, contextToken } = body as {
      messageId?: string;
      value?: string;
      token?: string;
      contextToken?: string;
    };
    if (!isUuid(messageId) || !isUuid(token) || (value !== 'up' && value !== 'down')) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.feedback, req, token);
    if (limited) return limited;

    const auth = await authenticateWidgetAction({ req, token, contextToken });
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const { ctx } = auth;

    const db = supabaseAdmin();
    const { data: msg } = await db
      .from('messages')
      .select('id, sender, conversation_id')
      .eq('id', messageId)
      .maybeSingle();
    if (!msg || msg.sender !== 'bot') {
      return NextResponse.json({ error: 'Feedback possible uniquement sur une réponse du bot.' }, { status: 400 });
    }

    const { data: conv } = await db
      .from('conversations')
      .select('id, visitor_id, bot_id')
      .eq('id', msg.conversation_id)
      .maybeSingle();
    if (!conv || conv.visitor_id !== ctx.visitorId || conv.bot_id !== ctx.botId) {
      return NextResponse.json({ error: 'Message introuvable.' }, { status: 404 });
    }

    const { error } = await db.from('message_feedback').upsert(
      { message_id: messageId, value, visitor_id: ctx.visitorId },
      { onConflict: 'message_id' }
    );
    if (error) throw new Error(error.message);

    void dispatchBrandWebhook(ctx.brandId, 'feedback.submitted', {
      conversationId: conv.id,
      messageId,
      value,
      botId: ctx.botId
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[widget/feedback]', err);
    return NextResponse.json({ error: 'Le feedback n’a pas pu être enregistré.' }, { status: 500 });
  }
}
