import { supabaseAdmin } from './supabase/admin';
import { getDefaultBrand, getSiteByPublicKey } from './multi-brand';
import { isEntityVisibleInRuntime } from './revisions-pure';

export interface HelpCenterArticle {
  id: string;
  title: string;
  content: string;
  category: string | null;
  tags: string[] | null;
  updated_at: string;
}

export interface HelpCenterPayload {
  brand: {
    id: string | null;
    slug: string | null;
    name: string;
    logo_url: string | null;
    accent_color: string;
    site_key: string | null;
  };
  categories: string[];
  articles: HelpCenterArticle[];
}

/**
 * Charge le Centre d'aide public cloisonné par site (`?key=`) ou par marque (`?brand=`),
 * avec repli sur la marque par défaut. N'expose jamais d'articles internes ni d'articles
 * rattachés exclusivement aux bots d'une autre marque.
 */
export async function loadPublicHelpCenter(opts: {
  brandSlug?: string | null;
  siteKey?: string | null;
  query?: string | null;
  category?: string | null;
}): Promise<HelpCenterPayload> {
  const db = supabaseAdmin();
  const cleanKey = (opts.siteKey ?? '').trim();
  const cleanSlug = (opts.brandSlug ?? '').trim().toLowerCase();

  let brandId: string | null = null;
  let brandSlug: string | null = null;
  let brandName = 'Luminae';
  let logoUrl: string | null = null;
  let accentColor = '#0B7A6E';
  let resolvedSiteKey: string | null = null;
  let targetBotIds: string[] = [];

  if (cleanKey) {
    const bundle = await getSiteByPublicKey(cleanKey);
    if (bundle && bundle.site.is_active && bundle.brand.status === 'active' && bundle.bot.status === 'active') {
      brandId = bundle.brand.id;
      brandSlug = bundle.brand.slug;
      brandName = bundle.brand.name;
      logoUrl = bundle.brand.logo_url ?? null;
      accentColor = bundle.bot.accent_color || bundle.brand.primary_color || '#0B7A6E';
      resolvedSiteKey = bundle.site.public_key;
      targetBotIds = [bundle.bot.id];
    }
  }

  if (!brandId && cleanSlug) {
    const { data: brandRow } = await db
      .from('brands')
      .select('id, slug, name, logo_url, primary_color, status')
      .eq('slug', cleanSlug)
      .eq('status', 'active')
      .maybeSingle();
    if (brandRow) {
      brandId = brandRow.id;
      brandSlug = brandRow.slug;
      brandName = brandRow.name;
      logoUrl = brandRow.logo_url ?? null;
      accentColor = brandRow.primary_color || '#0B7A6E';
      const [{ data: brandBots }, { data: firstSite }] = await Promise.all([
        db.from('bots').select('id').eq('brand_id', brandRow.id).eq('status', 'active'),
        db.from('brand_sites').select('public_key').eq('brand_id', brandRow.id).eq('is_active', true).limit(1).maybeSingle()
      ]);
      targetBotIds = (brandBots ?? []).map((b) => b.id);
      resolvedSiteKey = firstSite?.public_key ?? null;
    }
  }

  if (!brandId) {
    const defBrand = await getDefaultBrand();
    if (defBrand) {
      brandId = defBrand.id;
      brandSlug = defBrand.slug;
      brandName = defBrand.name;
      logoUrl = defBrand.logo_url ?? null;
      accentColor = defBrand.primary_color || '#0B7A6E';
      const [{ data: brandBots }, { data: firstSite }] = await Promise.all([
        db.from('bots').select('id').eq('brand_id', defBrand.id).eq('status', 'active'),
        db.from('brand_sites').select('public_key').eq('brand_id', defBrand.id).eq('is_active', true).limit(1).maybeSingle()
      ]);
      targetBotIds = (brandBots ?? []).map((b) => b.id);
      resolvedSiteKey = firstSite?.public_key ?? null;
    }
  }

  const [{ data: botLinks, error: linksErr }, { data: botCols, error: botColsErr }, { data: publicCols, error: pubColsErr }] =
    await Promise.all([
      targetBotIds.length > 0
        ? db.from('article_bots').select('article_id').in('bot_id', targetBotIds)
        : Promise.resolve({ data: [] as Array<{ article_id: string }>, error: null }),
      targetBotIds.length > 0
        ? db.from('bot_collections').select('collection_id').in('bot_id', targetBotIds)
        : Promise.resolve({ data: [] as Array<{ collection_id: string }>, error: null }),
      db.from('knowledge_collections').select('id').eq('is_public_help_center', true)
    ]);

  if (linksErr) throw new Error(linksErr.message);

  const linkedIds = Array.from(new Set((botLinks ?? []).map((l) => l.article_id).filter(Boolean)));
  const collectionsReady = !botColsErr && !pubColsErr;

  const publicSet = new Set((publicCols ?? []).map((c) => c.id));
  const publicCollectionIds = collectionsReady
    ? Array.from(new Set((botCols ?? []).map((c) => c.collection_id).filter((cid) => publicSet.has(cid))))
    : [];

  let colArticles: any[] = [];
  let globalLegacy: any[] = [];
  let scopedLegacy: any[] = [];

  if (collectionsReady) {
    const [colRes, gRes, sRes] = await Promise.all([
      publicCollectionIds.length > 0
        ? db
            .from('articles')
            .select('id, title, content, category, tags, scope, collection_id, publish_status, updated_at')
            .in('collection_id', publicCollectionIds)
            .overlaps('audiences', ['all', 'visiteur'])
            .order('updated_at', { ascending: false })
            .limit(300)
        : Promise.resolve({ data: [] as any[], error: null }),
      db
        .from('articles')
        .select('id, title, content, category, tags, scope, collection_id, publish_status, updated_at')
        .is('collection_id', null)
        .eq('scope', 'global')
        .overlaps('audiences', ['all', 'visiteur'])
        .order('updated_at', { ascending: false })
        .limit(300),
      linkedIds.length > 0
        ? db
            .from('articles')
            .select('id, title, content, category, tags, scope, collection_id, publish_status, updated_at')
            .is('collection_id', null)
            .in('id', linkedIds)
            .overlaps('audiences', ['all', 'visiteur'])
            .order('updated_at', { ascending: false })
            .limit(300)
        : Promise.resolve({ data: [] as any[], error: null })
    ]);
    if (colRes.error) throw new Error(colRes.error.message);
    if (gRes.error) throw new Error(gRes.error.message);
    if (sRes.error) throw new Error(sRes.error.message);
    colArticles = colRes.data ?? [];
    globalLegacy = gRes.data ?? [];
    scopedLegacy = sRes.data ?? [];
  } else {
    const [globalRes, scopedRes] = await Promise.all([
      db
        .from('articles')
        .select('id, title, content, category, tags, scope, publish_status, updated_at')
        .eq('scope', 'global')
        .overlaps('audiences', ['all', 'visiteur'])
        .order('updated_at', { ascending: false })
        .limit(300),
      linkedIds.length > 0
        ? db
            .from('articles')
            .select('id, title, content, category, tags, scope, publish_status, updated_at')
            .in('id', linkedIds)
            .overlaps('audiences', ['all', 'visiteur'])
            .order('updated_at', { ascending: false })
            .limit(300)
        : Promise.resolve({ data: [] as any[], error: null })
    ]);
    if (globalRes.error) throw new Error(globalRes.error.message);
    if (scopedRes.error) throw new Error(scopedRes.error.message);
    globalLegacy = globalRes.data ?? [];
    scopedLegacy = scopedRes.data ?? [];
  }

  const byId = new Map<string, any>();
  for (const a of [...colArticles, ...globalLegacy, ...scopedLegacy]) {
    if (a?.id && isEntityVisibleInRuntime(a.publish_status, false)) byId.set(a.id, a);
  }

  const all: HelpCenterArticle[] = Array.from(byId.values())
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
    .map((a: any) => ({
      id: a.id,
      title: a.title,
      content: a.content,
      category: a.category ?? null,
      tags: Array.isArray(a.tags) ? a.tags : [],
      updated_at: a.updated_at
    }));

  const categories = Array.from(
    new Set(all.map((a) => (a.category ?? '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'fr'));

  let filtered = all;
  const category = (opts.category ?? '').trim();
  const q = (opts.query ?? '').trim().toLowerCase();

  if (category) {
    filtered = filtered.filter((a) => (a.category ?? '').trim() === category);
  }
  if (q) {
    const terms = q.split(/\s+/).filter(Boolean);
    filtered = filtered.filter((a) => {
      const hay = `${a.title} ${a.content} ${a.category ?? ''} ${(a.tags ?? []).join(' ')}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }

  return {
    brand: {
      id: brandId,
      slug: brandSlug,
      name: brandName,
      logo_url: logoUrl,
      accent_color: accentColor,
      site_key: resolvedSiteKey
    },
    categories,
    articles: filtered
  };
}
