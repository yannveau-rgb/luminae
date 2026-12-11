import { NextResponse } from 'next/server';
import { assertConversationAccess, AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { broadcast } from '@/lib/broadcast';
import { isUuid } from '@/lib/utils';
import { isPublicHttpsUrl, sanitizeNormalizedCoords, formatAgentPublicName } from '@/lib/cobrowse';

const ALLOWED_ACTIONS = new Set([
  'request',
  'cursor',
  'click',
  'scroll',
  'scroll_top',
  'draw',
  'clear_draw',
  'fill',
  'navigate',
  'refresh',
  'ping',
  'stop'
]);

const ALLOWED_DRAW_COLORS = new Set(['#E25C4A', '#0E8C7D', '#F59E0B', '#2563EB']);

/**
 * Route sécurisée pour les interactions de co-navigation / assistance en direct.
 * Accessible uniquement aux conseillers authentifiés (requireAgent).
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
      label,
      points,
      color,
      value,
      url,
      targetTag,
      targetText
    } = body as {
      conversationId?: string;
      action?:
        | 'request'
        | 'cursor'
        | 'click'
        | 'scroll'
        | 'scroll_top'
        | 'draw'
        | 'clear_draw'
        | 'fill'
        | 'navigate'
        | 'refresh'
        | 'ping'
        | 'stop';
      x?: number;
      y?: number;
      deltaY?: number;
      interactive?: boolean;
      label?: string;
      points?: Array<{ x?: number; y?: number }>;
      color?: string;
      value?: string;
      url?: string;
      targetTag?: string;
      targetText?: string;
    };

    if (!isUuid(conversationId)) {
      return NextResponse.json({ error: 'ID de conversation invalide.' }, { status: 400 });
    }
    await assertConversationAccess(agent, conversationId);

    if (!action || !ALLOWED_ACTIONS.has(action)) {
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
      const safeLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 60) : undefined;
      await broadcast(`conv:${conversationId}`, 'cobrowse:click', {
        agent_name: publicAgentName,
        x: coords.x,
        y: coords.y,
        interactive: Boolean(interactive),
        ...(safeLabel ? { label: safeLabel } : {}),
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

    if (action === 'scroll_top') {
      await broadcast(`conv:${conversationId}`, 'cobrowse:scroll_top', {
        agent_name: publicAgentName
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'draw') {
      const cleanPoints = Array.isArray(points)
        ? points
            .slice(0, 80)
            .map((p) => sanitizeNormalizedCoords(Number(p?.x ?? 0), Number(p?.y ?? 0)))
        : [];
      if (cleanPoints.length < 2) {
        return NextResponse.json({ error: 'Tracé insuffisant.' }, { status: 400 });
      }
      const safeColor = typeof color === 'string' && ALLOWED_DRAW_COLORS.has(color) ? color : '#E25C4A';
      await broadcast(`conv:${conversationId}`, 'cobrowse:draw', {
        agent_name: publicAgentName,
        points: cleanPoints,
        color: safeColor
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'clear_draw') {
      await broadcast(`conv:${conversationId}`, 'cobrowse:clear_draw', {
        agent_name: publicAgentName
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'fill') {
      const coords = sanitizeNormalizedCoords(x ?? 50, y ?? 50);
      const cleanVal = typeof value === 'string' ? value.replace(/[\x00-\x1F\x7F]/g, '').slice(0, 300) : '';
      await broadcast(`conv:${conversationId}`, 'cobrowse:fill', {
        agent_name: publicAgentName,
        x: coords.x,
        y: coords.y,
        value: cleanVal
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'navigate') {
      const cleanUrl = typeof url === 'string' ? url.trim().slice(0, 500) : '';
      if (!cleanUrl || !isPublicHttpsUrl(cleanUrl)) {
        return NextResponse.json({ error: 'Seules les URLs https:// publiques valides sont autorisées.' }, { status: 400 });
      }
      const safeLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 80) : undefined;
      await broadcast(`conv:${conversationId}`, 'cobrowse:navigate', {
        agent_name: publicAgentName,
        url: cleanUrl,
        ...(safeLabel ? { label: safeLabel } : {})
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'refresh') {
      await broadcast(`conv:${conversationId}`, 'cobrowse:refresh', {
        agent_name: publicAgentName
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
