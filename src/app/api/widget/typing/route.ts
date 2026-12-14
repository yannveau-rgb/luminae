import { NextResponse } from 'next/server';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';

/**
 * POST /api/widget/typing
 * Relaye l'indicateur de saisie du visiteur vers les agents (scopé par bot).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { conversationId, typing, preview, token, contextToken } = body as {
      conversationId?: string;
      typing?: boolean;
      preview?: string;
      token?: string;
      contextToken?: string;
    };
    if (!isUuid(conversationId) || !isUuid(token)) {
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
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const cleanPreview =
      typing && typeof preview === 'string'
        ? preview.replace(/\s+/g, ' ').trim().slice(0, 160)
        : '';

    await broadcast(`conv:${conversationId}`, 'typing', {
      from: 'visitor',
      on: Boolean(typing),
      preview: cleanPreview
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[widget/typing]', err);
    return NextResponse.json({ error: 'Impossible de diffuser la saisie.' }, { status: 500 });
  }
}
