import { NextResponse } from 'next/server';
import { broadcast } from '@/lib/broadcast';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { maskSensitiveText } from '@/lib/cobrowse';

/**
 * POST /api/widget/cobrowse
 * Permet au visiteur de répondre à une demande de co-navigation (accept / reject / stop)
 * et de synchroniser son défilement (viewport) en direct avec l'agent.
 *
 * Sécurité & RGPD :
 * - Vérification de token visiteur & propriété de la conversation (anti-IDOR).
 * - Rate limiting strict.
 * - Masquage et assainissement des résumés d'éléments.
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
      };
    };

    if (!isUuid(token) || !isUuid(conversationId) || !action) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    if (!['accept', 'reject', 'stop', 'sync'].includes(action)) {
      return NextResponse.json({ error: 'Action non reconnue.' }, { status: 400 });
    }

    // Rate-limit anti-spam (réutilise typing rule adaptée pour les flux légers)
    const limited = await enforce(WIDGET_RULES.typing, req, token);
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
      // Nettoyage et sécurisation RGPD du viewport
      const sanitizedViewport = {
        url: typeof viewport.url === 'string' ? viewport.url.slice(0, 500) : '',
        title: typeof viewport.title === 'string' ? maskSensitiveText(viewport.title.slice(0, 150)) : '',
        scrollX: typeof viewport.scrollX === 'number' ? Math.round(viewport.scrollX) : 0,
        scrollY: typeof viewport.scrollY === 'number' ? Math.round(viewport.scrollY) : 0,
        viewportWidth: typeof viewport.viewportWidth === 'number' ? Math.round(viewport.viewportWidth) : 0,
        viewportHeight: typeof viewport.viewportHeight === 'number' ? Math.round(viewport.viewportHeight) : 0,
        docWidth: typeof viewport.docWidth === 'number' ? Math.round(viewport.docWidth) : 0,
        docHeight: typeof viewport.docHeight === 'number' ? Math.round(viewport.docHeight) : 0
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
