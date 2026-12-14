import { NextResponse } from 'next/server';
import { authenticateApiKey } from '@/lib/api-keys';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/conversations
 * API REST externe (Bearer lum_sk_..., scope `conversations:read`).
 * Query params : limit (<= 50), offset (>= 0), status, visitor_id, external_id.
 */
export async function GET(req: Request) {
  const auth = await authenticateApiKey(req, 'conversations:read');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { allowedBrandIds } = auth.key;
  if (allowedBrandIds.length === 0) {
    return NextResponse.json({ conversations: [], total: 0 });
  }

  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get('limit') ?? 20);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.round(rawLimit))) : 20;
  const rawOffset = Number(url.searchParams.get('offset') ?? 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.round(rawOffset)) : 0;
  const status = (url.searchParams.get('status') ?? '').trim();
  const visitorId = (url.searchParams.get('visitor_id') ?? '').trim();
  const externalId = (url.searchParams.get('external_id') ?? '').trim();

  const db = supabaseAdmin();
  let filterVisitorIds: string[] | null = null;
  if (externalId) {
    const { data: vRows } = await db
      .from('visitors')
      .select('id')
      .in('brand_id', allowedBrandIds)
      .eq('external_id', externalId)
      .limit(50);
    filterVisitorIds = (vRows ?? []).map((v) => v.id);
    if (filterVisitorIds.length === 0) {
      return NextResponse.json({ conversations: [], total: 0 });
    }
  }

  let q = db
    .from('conversations')
    .select(
      'id, brand_id, bot_id, ticket_number, visitor_id, status, priority, tags, source_url, visitor_profile, assigned_agent_id, summary, escalation_reason, created_at, updated_at, resolved_at',
      { count: 'exact' }
    )
    .in('brand_id', allowedBrandIds)
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (status && ['bot', 'waiting', 'assigned', 'resolved'].includes(status)) {
    q = q.eq('status', status);
  }
  if (visitorId && isUuid(visitorId)) {
    q = q.eq('visitor_id', visitorId);
  }
  if (filterVisitorIds) {
    q = q.in('visitor_id', filterVisitorIds);
  }

  const { data, count, error } = await q;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    conversations: data ?? [],
    total: count ?? (data ?? []).length,
    limit,
    offset
  });
}
