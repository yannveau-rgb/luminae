import { supabaseAdmin } from './supabase/admin';
import { getDefaultOrganization, loadBotsCatalogMap, type BotScopeSummary } from './multi-brand';
import { isUuid } from './utils';

export interface CollectionWithStats {
  id: string;
  organization_id: string;
  brand_id: string | null;
  brand_name: string | null;
  brand_color: string | null;
  name: string;
  description: string;
  is_public_help_center: boolean;
  bot_ids: string[];
  bots: BotScopeSummary[];
  article_count: number;
  created_at: string;
  updated_at: string;
}

/** Liste toutes les collections avec leur marque, le décompte d'articles et les bots abonnés. */
export async function listCollectionsWithStats(): Promise<CollectionWithStats[]> {
  const db = supabaseAdmin();
  const org = await getDefaultOrganization();
  if (!org) return [];

  const [{ data: collections, error }, { data: links }, { data: articles }, { data: brands }, catalogMap] =
    await Promise.all([
      db
        .from('knowledge_collections')
        .select('*')
        .eq('organization_id', org.id)
        .order('name', { ascending: true }),
      db.from('bot_collections').select('bot_id, collection_id'),
      db.from('articles').select('id, collection_id'),
      db.from('brands').select('id, name, primary_color').eq('organization_id', org.id),
      loadBotsCatalogMap()
    ]);

  if (error) {
    throw new Error(error.message);
  }

  const brandMap = new Map<string, { name: string; color: string }>();
  for (const b of brands ?? []) {
    brandMap.set(b.id, { name: b.name, color: b.primary_color || '#0B7A6E' });
  }

  const botsByCol = new Map<string, string[]>();
  for (const l of links ?? []) {
    const arr = botsByCol.get(l.collection_id) ?? [];
    arr.push(l.bot_id);
    botsByCol.set(l.collection_id, arr);
  }

  const countByCol = new Map<string, number>();
  for (const a of articles ?? []) {
    if (!a.collection_id) continue;
    countByCol.set(a.collection_id, (countByCol.get(a.collection_id) ?? 0) + 1);
  }

  return (collections ?? []).map((c) => {
    const br = c.brand_id ? brandMap.get(c.brand_id) : undefined;
    const botIds = botsByCol.get(c.id) ?? [];
    const bots = botIds
      .map((id) => catalogMap.get(id))
      .filter((b): b is BotScopeSummary => Boolean(b));
    return {
      id: c.id,
      organization_id: c.organization_id,
      brand_id: c.brand_id,
      brand_name: br?.name ?? null,
      brand_color: br?.color ?? null,
      name: c.name,
      description: c.description ?? '',
      is_public_help_center: Boolean(c.is_public_help_center),
      bot_ids: botIds,
      bots,
      article_count: countByCol.get(c.id) ?? 0,
      created_at: c.created_at,
      updated_at: c.updated_at
    };
  });
}

/** Remplace les abonnements `bot_collections` d'une collection par les bots valides demandés. */
export async function syncCollectionBots(collectionId: string, rawBotIds: unknown): Promise<string[]> {
  const db = supabaseAdmin();
  const rawList = Array.isArray(rawBotIds)
    ? rawBotIds.filter((id): id is string => typeof id === 'string' && isUuid(id))
    : [];
  const uniqueIds = Array.from(new Set(rawList));

  let validBotIds: string[] = [];
  if (uniqueIds.length > 0) {
    const { data: existingBots } = await db.from('bots').select('id').in('id', uniqueIds);
    validBotIds = (existingBots ?? []).map((b) => b.id);
  }

  await db.from('bot_collections').delete().eq('collection_id', collectionId);

  if (validBotIds.length > 0) {
    await db.from('bot_collections').insert(
      validBotIds.map((botId) => ({
        bot_id: botId,
        collection_id: collectionId
      }))
    );
  }

  return validBotIds;
}

/** Retourne les IDs de collections auxquelles un assistant est abonné. */
export async function getBotCollectionIds(botId: string): Promise<string[]> {
  if (!botId) return [];
  const db = supabaseAdmin();
  const { data } = await db.from('bot_collections').select('collection_id').eq('bot_id', botId);
  return (data ?? []).map((r) => r.collection_id);
}
