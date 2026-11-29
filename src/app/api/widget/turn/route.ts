import { NextResponse } from 'next/server';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { buildIceServers } from '@/lib/turn-server';
import { isUuid } from '@/lib/utils';

/**
 * POST /api/widget/turn
 * Configuration ICE (STUN + TURN éphémère) pour le visiteur. Le token visiteur et
 * la propriété de la conversation sont vérifiés comme pour /api/widget/call :
 * sans cela, la route offrirait du relais TURN à n'importe qui.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, conversationId } = body as { token?: string; conversationId?: string };
    if (!isUuid(token) || !isUuid(conversationId)) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.call, req, token);
    if (limited) return limited;

    const db = supabaseAdmin();
    const [{ data: visitor }, { data: conv }] = await Promise.all([
      db.from('visitors').select('id').eq('token', token).maybeSingle(),
      db.from('conversations').select('id, visitor_id').eq('id', conversationId).maybeSingle()
    ]);
    if (!visitor || !conv || conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    return NextResponse.json({ iceServers: buildIceServers() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[widget/turn]', err);
    return NextResponse.json({ error: 'Configuration réseau indisponible.' }, { status: 500 });
  }
}
