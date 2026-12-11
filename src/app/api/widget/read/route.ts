import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';

/**
 * POST /api/widget/read
 * Accusé de lecture du visiteur en temps réel (scopé par bot).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, contextToken, conversationId } = body as {
      token?: string;
      contextToken?: string;
      conversationId?: string;
    };

    if (!isUuid(token) || !isUuid(conversationId)) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.typing, req, token);
    if (limited) return limited;

    const auth = await authenticateWidgetAction({
      req,
      token,
      contextToken,
      conversationId,
      requireExistingConversation: true
    });
    if (!auth.ok || !auth.conversation) {
      return NextResponse.json(
        { error: auth.ok ? 'Conversation introuvable.' : auth.error },
        { status: auth.ok ? 404 : auth.status }
      );
    }

    const db = supabaseAdmin();
    const nowIso = new Date().toISOString();
    await db.from('visitors').update({ last_seen_at: nowIso }).eq('id', auth.ctx.visitorId);
    await broadcast(`conv:${auth.conversation.id}`, 'visitor:read', { at: nowIso });

    return NextResponse.json({ ok: true, at: nowIso });
  } catch (err) {
    console.error('[widget/read]', err);
    return NextResponse.json({ error: 'Impossible de confirmer la lecture.' }, { status: 500 });
  }
}
