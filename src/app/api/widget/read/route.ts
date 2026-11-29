import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';

/**
 * POST /api/widget/read
 * Accusé de lecture du visiteur en temps réel :
 * Depuis la révocation de la policy Realtime INSERT visiteur (0018), le client widget
 * ne peut plus émettre `visitor:read` directement sur WebSocket. Cette route vérifie
 * l'appartenance de la conversation au token visiteur, met à jour `visitors.last_seen_at`
 * et diffuse `visitor:read` via `service_role`.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, conversationId } = body as { token?: string; conversationId?: string };

    if (!isUuid(token) || !isUuid(conversationId)) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.typing, req, token);
    if (limited) return limited;

    const db = supabaseAdmin();
    const { data: visitor } = await db
      .from('visitors')
      .select('id')
      .eq('token', token)
      .maybeSingle();
    if (!visitor) {
      return NextResponse.json({ error: 'Visiteur introuvable.' }, { status: 404 });
    }

    const { data: conv } = await db
      .from('conversations')
      .select('id, visitor_id')
      .eq('id', conversationId)
      .maybeSingle();
    if (!conv || conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    const nowIso = new Date().toISOString();
    await db.from('visitors').update({ last_seen_at: nowIso }).eq('id', visitor.id);
    await broadcast(`conv:${conv.id}`, 'visitor:read', { at: nowIso });

    return NextResponse.json({ ok: true, at: nowIso });
  } catch (err) {
    console.error('[widget/read]', err);
    return NextResponse.json({ error: 'Impossible de confirmer la lecture.' }, { status: 500 });
  }
}
