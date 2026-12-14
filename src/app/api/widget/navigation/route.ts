import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { formatNavigationEvent, parseHttpUrl } from '@/lib/safe-url';
import { stripSensitiveUrlParams } from '@/lib/support-helpers';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';

export const maxDuration = 30;

/**
 * POST /api/widget/navigation
 * Enregistre le changement de page du visiteur sur sa conversation (scopée par bot).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, contextToken, conversationId, url, title } = body as {
      token?: string;
      contextToken?: string;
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
    const cleanUrl = stripSensitiveUrlParams(validatedUrl.toString());

    const auth = await authenticateWidgetAction({
      req,
      token,
      contextToken,
      conversationId,
      requireExistingConversation: true
    });
    if (!auth.ok || !auth.conversation) {
      return NextResponse.json(
        { error: auth.ok ? 'Conversation introuvable.' : auth.error },
        { status: auth.ok ? 404 : auth.status }
      );
    }

    const conv = auth.conversation;
    if (conv.source_url === cleanUrl) {
      return NextResponse.json({ ok: true, unchanged: true });
    }

    const db = supabaseAdmin();
    const eventText = formatNavigationEvent(cleanUrl, title);

    await db
      .from('conversations')
      .update({
        source_url: cleanUrl,
        updated_at: new Date().toISOString()
      })
      .eq('id', conv.id);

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
      conversation_id: conv.id,
      brand_id: auth.ctx.brandId,
      bot_id: auth.ctx.botId
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[widget/navigation]', err);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}
