import { supabaseAdmin } from './supabase/admin';
import { getDefaultBrand, getSiteByPublicKey } from './multi-brand';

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

  const [{ data: publicArticles, error: artErr }, { data: botLinks }] = await Promise.all([
    db
      .from('articles')
      .select('id, title, content, category, tags, scope, updated_at')
      .overlaps('audiences', ['all', 'visiteur'])
      .order('updated_at', { ascending: false })
      .limit(300),
    targetBotIds.length > 0
      ? db.from('article_bots').select('article_id').in('bot_id', targetBotIds)
      : Promise.resolve({ data: [] as Array<{ article_id: string }> })
  ]);

  if (artErr) throw new Error(artErr.message);

  const allowedScopedIds = new Set((botLinks ?? []).map((l) => l.article_id));
  const all: HelpCenterArticle[] = (publicArticles ?? [])
    .filter((a: any) => a.scope === 'global' || allowedScopedIds.has(a.id))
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
