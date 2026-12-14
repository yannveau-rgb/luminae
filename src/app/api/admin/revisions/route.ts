import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { listConfigRevisions, type RevisionEntityType } from '@/lib/revisions';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/revisions?entityType=rule|workflow|article&entityId=<uuid>&limit=30
 * Retourne l'historique des modifications (« qui a changé quoi, quand »).
 */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const { searchParams } = new URL(req.url);
    const rawType = searchParams.get('entityType');
    const entityType: RevisionEntityType | undefined =
      rawType === 'rule' || rawType === 'workflow' || rawType === 'article' ? rawType : undefined;
    const rawId = searchParams.get('entityId')?.trim() ?? '';
    const entityId = rawId && isUuid(rawId) ? rawId : undefined;
    const limit = Number(searchParams.get('limit') ?? 30);

    const revisions = await listConfigRevisions({
      entityType,
      entityId,
      limit: Number.isFinite(limit) ? limit : 30
    });

    return NextResponse.json({ revisions });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/revisions GET]', err);
    return NextResponse.json({ error: 'Impossible de charger l’historique.' }, { status: 500 });
  }
}
