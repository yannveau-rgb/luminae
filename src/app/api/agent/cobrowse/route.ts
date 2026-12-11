import { NextResponse } from 'next/server';
import { assertConversationAccess, AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { broadcast } from '@/lib/broadcast';
import { isUuid } from '@/lib/utils';
import { sanitizeNormalizedCoords, formatAgentPublicName } from '@/lib/cobrowse';

/**
 * Route sécurisée pour les interactions de co-navigation / assistance en direct.
 * Accessible uniquement aux conseillers authentifiés (requireAgent).
 *
 * Actions supportées :
 *  - 'request' : Demande d'assistance envoyée au visiteur (affiche la modale d'autorisation RGPD)
 *  - 'cursor'  : Déplacement du pointeur laser conseiller (x, y en %)
 *  - 'click'   : Mise en surbrillance d'une zone ou clic d'aide interactif
 *  - 'ping'    : Signe de vie périodique d'une session active
 *  - 'stop'    : Fin immédiate de la session d'assistance
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));
    const {
      conversationId,
      action,
      x,
      y,
      deltaY,
      interactive,
      targetTag,
      targetText
    } = body as {
      conversationId?: string;
      action?: 'request' | 'cursor' | 'click' | 'scroll' | 'ping' | 'stop';
      x?: number;
      y?: number;
      deltaY?: number;
      interactive?: boolean;
      targetTag?: string;
      targetText?: string;
    };

    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'ID de conversation invalide.' }, { status: 400 });
    }
    await assertConversationAccess(agent, conversationId);

    if (!action || !['request', 'cursor', 'click', 'scroll', 'ping', 'stop'].includes(action)) {
      return NextResponse.json({ error: 'Action non reconnue.' }, { status: 400 });
    }

    const publicAgentName = formatAgentPublicName(agent.full_name);

    if (action === 'request') {
      await broadcast(`conv:${conversationId}`, 'cobrowse:request', {
        agent_id: agent.id,
        agent_name: publicAgentName
      });
      return NextResponse.json({ ok: true, status: 'requested' });
    }

    if (action === 'cursor') {
      const coords = sanitizeNormalizedCoords(x ?? 50, y ?? 50);
      await broadcast(`conv:${conversationId}`, 'cobrowse:cursor', {
        agent_name: publicAgentName,
        x: coords.x,
        y: coords.y
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'click') {
      const coords = sanitizeNormalizedCoords(x ?? 50, y ?? 50);
      await broadcast(`conv:${conversationId}`, 'cobrowse:click', {
        agent_name: publicAgentName,
        x: coords.x,
        y: coords.y,
        interactive: Boolean(interactive),
        targetTag: typeof targetTag === 'string' ? targetTag.slice(0, 30) : undefined,
        targetText: typeof targetText === 'string' ? targetText.slice(0, 100) : undefined
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'scroll') {
      const dy = Math.max(-1200, Math.min(1200, Math.round(Number(deltaY) || 0)));
      await broadcast(`conv:${conversationId}`, 'cobrowse:scroll', {
        agent_name: publicAgentName,
        deltaY: dy
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'ping') {
      // Signe de vie : le widget abandonne la session après ~10 min sans signal du conseiller.
      await broadcast(`conv:${conversationId}`, 'cobrowse:ping', {});
      return NextResponse.json({ ok: true });
    }

    if (action === 'stop') {
      await broadcast(`conv:${conversationId}`, 'cobrowse:stop', {
        by: 'agent',
        agent_name: publicAgentName
      });
      return NextResponse.json({ ok: true, status: 'stopped' });
    }

    return NextResponse.json({ error: 'Action invalide.' }, { status: 400 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/cobrowse]', err);
    return NextResponse.json({ error: 'Erreur lors de la session de co-navigation.' }, { status: 500 });
  }
}
