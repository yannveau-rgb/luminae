import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { parseHttpUrl, sanitizeTitle } from '@/lib/safe-url';
import { isUuid } from '@/lib/utils';

export const maxDuration = 30;

/**
 * POST /api/widget/navigation
 * Enregistre le changement de page du visiteur (comme dans HubSpot Chat)
 * et insère un événement système discret dans le fil de conversation.
 *
 * Sécurité (SEC-2) :
 * - Contrôle de quota (60 événements / 10 min)
 * - Validation stricte du schéma de l'URL (HTTP/HTTPS uniquement, rejet de javascript:)
 * - Vérification d'appartenance : la conversation doit appartenir au porteur du token
 * - Assainissement du titre de page
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, conversationId, url, title } = body as {
      token?: string;
      conversationId?: string;
      url?: string;
      title?: string;
    };

    if (!isUuid(token) || !isUuid(conversationId) || !url) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.navigation, req, token);
    if (limited) return limited;

    const validatedUrl = parseHttpUrl(url);
    if (!validatedUrl) {
      return NextResponse.json({ error: 'URL invalide ou non autorisée.' }, { status: 400 });
    }
    const cleanUrl = validatedUrl.toString();

    const db = supabaseAdmin();

    // 1. Résolution du visiteur et vérification stricte de l'appartenance de la conversation (anti-IDOR)
    const [{ data: visitor }, { data: conv }] = await Promise.all([
      db.from('visitors').select('id').eq('token', token).maybeSingle(),
      db.from('conversations').select('id, visitor_id, status, source_url').eq('id', conversationId).maybeSingle()
    ]);

    if (!visitor || !conv || conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    // Si l'URL n'a pas changé, inutile de dupliquer l'événement
    if (conv.source_url === cleanUrl) {
      return NextResponse.json({ ok: true, unchanged: true });
    }

    const cleanTitle = sanitizeTitle(title, 120);
    const eventText = cleanTitle
      ? `🧭 Page consultée : ${cleanUrl} · « ${cleanTitle} »`
      : `🧭 Page consultée : ${cleanUrl}`;

    // 2. Mettre à jour l'URL source sur la conversation
    await db
      .from('conversations')
      .update({
        source_url: cleanUrl,
        updated_at: new Date().toISOString()
      })
      .eq('id', conv.id);

    // 3. Insérer le message système
    const { data: msg } = await db
      .from('messages')
      .insert({
        conversation_id: conv.id,
        sender: 'system',
        content: eventText
      })
      .select('*')
      .single();

    if (msg) {
      await broadcast(`conv:${conv.id}`, 'message:new', msg);
    }

    await broadcast(`conv:${conv.id}`, 'conversation:update', {
      id: conv.id,
      source_url: cleanUrl
    });

    await broadcast('inbox:all', 'inbox:update', {
      conversation_id: conv.id
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[widget/navigation]', err);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}
