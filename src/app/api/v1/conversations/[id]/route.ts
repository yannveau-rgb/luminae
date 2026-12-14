import { NextResponse } from 'next/server';
import { authenticateApiKey } from '@/lib/api-keys';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/conversations/[id]
 * Retourne le détail d'une conversation, son visiteur (sans token) et ses messages actifs.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiKey(req, 'conversations:read');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: 'Identifiant de conversation invalide.' }, { status: 400 });
  }

  const db = supabaseAdmin();
  const { data: conv, error } = await db
    .from('conversations')
    .select(
      'id, brand_id, bot_id, ticket_number, visitor_id, status, priority, tags, source_url, visitor_profile, custom_context, assigned_agent_id, summary, escalation_reason, created_at, updated_at, resolved_at'
    )
    .eq('id', id)
    .maybeSingle();

  if (error || !conv || !auth.key.allowedBrandIds.includes(conv.brand_id)) {
    return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
  }

  const [{ data: visitor }, { data: messages }] = await Promise.all([
    db
      .from('visitors')
      .select('id, display_name, email, phone, company, external_id, custom_data, notes, first_seen_at, last_seen_at')
      .eq('id', conv.visitor_id)
      .maybeSingle(),
    db
      .from('messages')
      .select('id, sender, content, internal_note, created_at, edited_at')
      .eq('conversation_id', conv.id)
      .is('deleted_at', null)
      .order('created_at', { ascending: true })
  ]);

  return NextResponse.json({
    conversation: conv,
    visitor: visitor ?? null,
    messages: messages ?? []
  });
}
