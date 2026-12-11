import { NextResponse } from 'next/server';
import { assertConversationAccess, AuthError, requireAgent } from '@/lib/auth';
import { broadcast } from '@/lib/broadcast';
import { formatAgentPublicName } from '@/lib/cobrowse';
import { origineEtrangere } from '@/lib/csrf';
import { isUuid } from '@/lib/utils';

/**
 * POST /api/agent/diagnostic
 * Demande au visiteur d'envoyer une capture de diagnostic technique (erreurs JS console,
 * requêtes HTTP 4xx/5xx, écran, langue) avec son consentement explicite.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));
    const { conversationId } = body as { conversationId?: string };

    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'ID de conversation invalide.' }, { status: 400 });
    }
    await assertConversationAccess(agent, conversationId);

    await broadcast(`conv:${conversationId}`, 'diagnostic:request', {
      agent_name: formatAgentPublicName(agent.full_name)
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/diagnostic]', err);
    return NextResponse.json({ error: 'Impossible de demander le diagnostic.' }, { status: 500 });
  }
}
