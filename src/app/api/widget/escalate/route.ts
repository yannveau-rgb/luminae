import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { escalateConversation } from '@/lib/bot-engine';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { parseHttpUrl } from '@/lib/safe-url';
import { isUuid } from '@/lib/utils';
import type { BotSettings, VisitorContext } from '@/lib/types';

/**
 * POST /api/widget/escalate
 * Demande explicite de parler à un humain → escalade immédiate (crée la conversation si le visiteur n'a pas encore écrit).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, conversationId, context } = body as {
      token?: string;
      conversationId?: string;
      context?: VisitorContext;
    };
    if (!isUuid(token) || (conversationId !== undefined && conversationId !== null && !isUuid(conversationId))) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.escalate, req, token);
    if (limited) return limited;

    const db = supabaseAdmin();
    let { data: visitor } = await db.from('visitors').select('id').eq('token', token).maybeSingle();
    if (!visitor) {
      const { data: createdVisitor } = await db
        .from('visitors')
        .upsert({ token, last_seen_at: new Date().toISOString() }, { onConflict: 'token' })
        .select('id')
        .single();
      visitor = createdVisitor;
    }
    if (!visitor) {
      return NextResponse.json({ error: 'Visiteur introuvable.' }, { status: 404 });
    }

    let { data: conv } = conversationId
      ? await db.from('conversations').select('*').eq('id', conversationId).maybeSingle()
      : { data: null };

    if (conv && conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    if (!conv) {
      const safeContextUrl = parseHttpUrl(context?.url)?.toString() ?? null;
      const insertPayload = {
        ...(isUuid(conversationId) ? { id: conversationId } : {}),
        visitor_id: visitor.id,
        source_url: safeContextUrl,
        os: context?.os ?? null,
        browser: context?.browser ?? null,
        device_type: context?.device_type ?? null
      };
      const { data: createdConv } = await db.from('conversations').insert(insertPayload).select('*').single();
      conv = createdConv;
    }

    if (!conv) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    if (conv.status === 'bot') {
      const { data: settings } = await db.from('bot_settings').select('*').eq('id', 1).maybeSingle();
      await escalateConversation(conv as any, settings as BotSettings, 'explicit');
    }

    const [{ data: fresh }, { data: messages }] = await Promise.all([
      db.from('conversations').select('id, status').eq('id', conv.id).single(),
      db
        .from('messages')
        .select('*')
        .eq('conversation_id', conv.id)
        .is('deleted_at', null)
        .neq('internal_note', true)
        .order('created_at', { ascending: true })
    ]);
    if (!fresh) return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    return NextResponse.json({
      conversationId: fresh.id,
      status: fresh.status,
      messages: messages ?? []
    });
  } catch (err: any) {
    console.error('[widget/escalate]', err);
    return NextResponse.json({ error: 'L’escalade n’a pas pu être effectuée.' }, { status: 500 });
  }
}
