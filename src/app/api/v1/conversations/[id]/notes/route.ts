import { NextResponse } from 'next/server';
import { authenticateApiKey } from '@/lib/api-keys';
import { broadcast } from '@/lib/broadcast';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/conversations/[id]/notes
 * Ajoute une note interne sur une conversation (invisible du visiteur, diffusée uniquement côté agent).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiKey(req, 'notes:write');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: 'Identifiant de conversation invalide.' }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const rawContent = typeof body?.content === 'string' ? body.content.trim().slice(0, 2000) : '';
  if (!rawContent) {
    return NextResponse.json({ error: 'Champ « content » requis (non vide).' }, { status: 400 });
  }

  const db = supabaseAdmin();
  const { data: conv } = await db
    .from('conversations')
    .select('id, brand_id')
    .eq('id', id)
    .maybeSingle();

  if (!conv || !auth.key.allowedBrandIds.includes(conv.brand_id)) {
    return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
  }

  const { data: note, error } = await db
    .from('messages')
    .insert({
      conversation_id: conv.id,
      sender: 'system',
      content: rawContent,
      internal_note: true
    })
    .select('id, conversation_id, sender, content, internal_note, created_at')
    .single();

  if (error || !note) {
    return NextResponse.json({ error: error?.message ?? 'Impossible de créer la note.' }, { status: 500 });
  }

  // Note interne : diffusée strictement sur le canal interne conseiller, jamais sur conv:{id}
  await broadcast(`conv:internal:${conv.id}`, 'note:new', note);

  return NextResponse.json({ note }, { status: 201 });
}
