import { getDefaultOrganization } from './multi-brand';
import { supabaseAdmin } from './supabase/admin';
import type { RevisionAction, RevisionEntityType } from './revisions-pure';

export * from './revisions-pure';

export interface ConfigRevisionRecord {
  id: string;
  entity_type: RevisionEntityType;
  entity_id: string;
  entity_name: string;
  action: RevisionAction;
  actor_id: string | null;
  actor_name: string;
  summary: string;
  snapshot: Record<string, unknown> | null;
  created_at: string;
}

export async function recordConfigRevision(params: {
  entityType: RevisionEntityType;
  entityId: string;
  entityName: string;
  action: RevisionAction;
  actor: { id: string; full_name?: string | null; email: string };
  summary?: string;
  snapshot?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    const org = await getDefaultOrganization();
    if (!org) return;
    const actorName = (params.actor.full_name ?? '').trim() || params.actor.email || 'Administrateur';
    const db = supabaseAdmin();
    await db.from('config_revisions').insert({
      organization_id: org.id,
      entity_type: params.entityType,
      entity_id: params.entityId,
      entity_name: params.entityName.slice(0, 160),
      action: params.action,
      actor_id: params.actor.id,
      actor_name: actorName.slice(0, 120),
      summary: (params.summary ?? '').slice(0, 400),
      snapshot: (params.snapshot ?? null) as any
    });
  } catch (err) {
    console.warn('[revisions] Journalisation ignorée :', err instanceof Error ? err.message : err);
  }
}

export async function listConfigRevisions(params: {
  entityType?: RevisionEntityType;
  entityId?: string;
  limit?: number;
}): Promise<ConfigRevisionRecord[]> {
  const db = supabaseAdmin();
  let query = db
    .from('config_revisions')
    .select('id, entity_type, entity_id, entity_name, action, actor_id, actor_name, summary, snapshot, created_at')
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(params.limit ?? 30, 1), 100));

  if (params.entityType) query = query.eq('entity_type', params.entityType);
  if (params.entityId) query = query.eq('entity_id', params.entityId);

  const { data, error } = await query;
  if (error || !data) return [];
  return data as unknown as ConfigRevisionRecord[];
}
