import { NextResponse } from 'next/server';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { buildIceServers } from '@/lib/turn-server';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';

/**
 * POST /api/widget/turn
 * Configuration ICE (STUN + TURN éphémère) pour le visiteur (scopée par bot).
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

    const limited = await enforce(WIDGET_RULES.call, req, token);
    if (limited) return limited;

    const auth = await authenticateWidgetAction({
      req,
      token,
      contextToken,
      conversationId,
      requireExistingConversation: true
    });
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    return NextResponse.json({ iceServers: buildIceServers() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[widget/turn]', err);
    return NextResponse.json({ error: 'Configuration réseau indisponible.' }, { status: 500 });
  }
}
