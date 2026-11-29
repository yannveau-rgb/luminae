import { NextResponse } from 'next/server';
import { broadcast } from '@/lib/broadcast';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { parseHttpUrl } from '@/lib/safe-url';
import { stripSensitiveUrlParams } from '@/lib/support-helpers';
import { isUuid } from '@/lib/utils';
import { maskSensitiveText, sanitizeElementsSummary } from '@/lib/cobrowse';

/**
 * POST /api/widget/cobrowse
 * Permet au visiteur de répondre à une demande de co-navigation (accept / reject / stop)
 * et de synchroniser son défilement (viewport + résumé DOM RGPD) en direct avec l'agent.
 *
 * Sécurité & RGPD :
 * - Vérification de token visiteur & propriété de la conversation (anti-IDOR).
 * - Rate limiting strict.
 * - Masquage et assainissement des résumés d'éléments et validation d'URL HTTP(S).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, conversationId, action, viewport } = body as {
      token?: string;
      conversationId?: string;
      action?: 'accept' | 'reject' | 'stop' | 'sync';
      viewport?: {
        url?: string;
        title?: string;
        scrollX?: number;
        scrollY?: number;
        viewportWidth?: number;
        viewportHeight?: number;
        docWidth?: number;
        docHeight?: number;
        elementsSummary?: unknown;
      };
    };

    if (!isUuid(token) || !isUuid(conversationId) || !action) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    if (!['accept', 'reject', 'stop', 'sync'].includes(action)) {
      return NextResponse.json({ error: 'Action non reconnue.' }, { status: 400 });
    }

    // Rate-limit anti-spam : seau dédié, pour ne pas partager le quota de la
    // saisie (changer l'un modifiait l'autre).
    const limited = await enforce(action === 'sync' ? WIDGET_RULES.cobrowseSync : WIDGET_RULES.cobrowse, req, token);
    if (limited) return limited;

    const db = supabaseAdmin();
    const [{ data: visitor }, { data: conv }] = await Promise.all([
      db.from('visitors').select('id, display_name').eq('token', token).maybeSingle(),
      db.from('conversations').select('id, visitor_id').eq('id', conversationId).maybeSingle()
    ]);

    if (!visitor || !conv || conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    if (action === 'accept') {
      await broadcast(`conv:${conversationId}`, 'cobrowse:accepted', {
        visitor_name: visitor.display_name || 'Le visiteur'
      });
      return NextResponse.json({ ok: true, status: 'accepted' });
    }

    if (action === 'reject') {
      await broadcast(`conv:${conversationId}`, 'cobrowse:rejected', {
        visitor_name: visitor.display_name || 'Le visiteur'
      });
      return NextResponse.json({ ok: true, status: 'rejected' });
    }

    if (action === 'stop') {
      await broadcast(`conv:${conversationId}`, 'cobrowse:stop', {
        by: 'visitor',
        visitor_name: visitor.display_name || 'Le visiteur'
      });
      return NextResponse.json({ ok: true, status: 'stopped' });
    }

    if (action === 'sync' && viewport) {
      // Limite connue : aucun état serveur ne dit si une session a été acceptée
      // (pas de migration), donc un visiteur peut émettre un `sync` hors session.
      // C'est le conseiller qui s'en protège : il ignore `cobrowse:viewport` tant
      // qu'il n'a pas demandé la co-navigation et reçu `cobrowse:accepted`.
      // Paramètres sensibles (jetons, e-mails…) retirés avant diffusion au conseiller.
      const parsedUrl = typeof viewport.url === 'string' ? parseHttpUrl(viewport.url)?.toString() ?? '' : '';
      const safeUrl = parsedUrl ? stripSensitiveUrlParams(parsedUrl) : '';
      // Nettoyage et sécurisation RGPD du viewport + éléments DOM Wireframe
      const sanitizedViewport = {
        url: safeUrl.slice(0, 500),
        title: typeof viewport.title === 'string' ? maskSensitiveText(viewport.title.slice(0, 150)) : '',
        scrollX: typeof viewport.scrollX === 'number' ? Math.max(0, Math.round(viewport.scrollX)) : 0,
        scrollY: typeof viewport.scrollY === 'number' ? Math.max(0, Math.round(viewport.scrollY)) : 0,
        viewportWidth: typeof viewport.viewportWidth === 'number' ? Math.max(0, Math.round(viewport.viewportWidth)) : 0,
        viewportHeight: typeof viewport.viewportHeight === 'number' ? Math.max(0, Math.round(viewport.viewportHeight)) : 0,
        docWidth: typeof viewport.docWidth === 'number' ? Math.max(0, Math.round(viewport.docWidth)) : 0,
        docHeight: typeof viewport.docHeight === 'number' ? Math.max(0, Math.round(viewport.docHeight)) : 0,
        elementsSummary: sanitizeElementsSummary(viewport.elementsSummary)
      };

      await broadcast(`conv:${conversationId}`, 'cobrowse:viewport', sanitizedViewport);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Action invalide.' }, { status: 400 });
  } catch (err) {
    console.error('[widget/cobrowse]', err);
    return NextResponse.json({ error: 'Impossible de traiter la co-navigation.' }, { status: 500 });
  }
}
