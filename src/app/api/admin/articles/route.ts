import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { embedText } from '@/lib/mistral';
import {
  getDefaultBot,
  getDefaultOrganization,
  loadBotsCatalogMap,
  syncResourceBotLinks,
  type BotScopeSummary
} from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';

export const maxDuration = 60;

/** GET /api/admin/articles?brandId=&botId=&scope=global|scoped&full=1 — liste des articles + portée multi-bots. */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();
    const { searchParams } = new URL(req.url);
    const full = searchParams.get('full') === '1';
    const brandId = searchParams.get('brandId');
    const botId = searchParams.get('botId');
    const scopeFilter = searchParams.get('scope');
    const exclusive = searchParams.get('exclusive') === '1';

    const base = full ? 'id, title, content, category, tags' : 'id, title, category, tags';
    const [{ data: articles, error: artErr }, { data: indexed }, { data: links }, catalogMap] = await Promise.all([
      db
        .from('articles')
        .select(`${base}, scope, audiences, created_at, updated_at`)
        .order('updated_at', { ascending: false }),
      db.from('articles').select('id').not('embedding', 'is', null),
      db.from('article_bots').select('article_id, bot_id'),
      loadBotsCatalogMap()
    ]);

    if (artErr) throw new Error(artErr.message);

    const indexedIds = new Set((indexed ?? []).map((r) => r.id));
    const botsByArticle = new Map<string, string[]>();
    for (const l of links ?? []) {
      const arr = botsByArticle.get(l.article_id) ?? [];
      arr.push(l.bot_id);
      botsByArticle.set(l.article_id, arr);
    }

    let items = (articles ?? []).map((a: any) => {
      const scope: 'global' | 'scoped' = a.scope === 'global' ? 'global' : 'scoped';
      const rawBotIds = scope === 'global' ? [] : (botsByArticle.get(a.id) ?? []);
      const bots: BotScopeSummary[] = rawBotIds
        .map((id) => catalogMap.get(id))
        .filter((b): b is BotScopeSummary => Boolean(b));
      return {
        ...a,
        scope,
        bot_ids: rawBotIds,
        bots,
        audiences: Array.isArray(a.audiences) && a.audiences.length > 0 ? a.audiences : ['all'],
        indexed: indexedIds.has(a.id)
      };
    });

    if (scopeFilter === 'global' || scopeFilter === 'scoped') {
      items = items.filter((a) => a.scope === scopeFilter);
    }
    if (botId && isUuid(botId)) {
      items = items.filter((a) =>
        exclusive ? a.scope === 'scoped' && a.bot_ids.includes(botId) : a.scope === 'global' || a.bot_ids.includes(botId)
      );
    } else if (brandId && isUuid(brandId)) {
      items = items.filter(
        (a) => a.scope === 'global' || a.bots.some((b: BotScopeSummary) => b.brand_id === brandId)
      );
    }

    return NextResponse.json({ articles: items });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'Impossible de charger les articles.' }, { status: 500 });
  }
}

/** POST /api/admin/articles — créer un article (dynamiquement partagé ou ciblé) et l'indexer. */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const { title, content, category, tags, audiences, scope: rawScope, bot_ids: rawBotIds } = body as {
      title?: string;
      content?: string;
      category?: string;
      tags?: unknown;
      audiences?: unknown;
      scope?: unknown;
      bot_ids?: unknown;
    };

    const scope: 'global' | 'scoped' = rawScope === 'global' ? 'global' : 'scoped';
    const audienceList = Array.isArray(audiences)
      ? audiences
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().toLowerCase())
          .filter((x) => ['all', 'visiteur', 'candidat', 'intervenant', 'gestionnaire'].includes(x))
      : ['all'];
    const cleanAudiences = audienceList.length > 0 ? Array.from(new Set(audienceList)) : ['all'];

    const t = (title ?? '').toString().trim().slice(0, 160);
    const c = (content ?? '').toString().trim().slice(0, 12000);
    if (!t || !c) {
      return NextResponse.json({ error: 'Le titre et le contenu sont requis.' }, { status: 400 });
    }
    const tagList = Array.isArray(tags)
      ? tags
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().toLowerCase().slice(0, 40))
          .filter(Boolean)
          .slice(0, 12)
      : [];

    let embedding: number[] | null = null;
    let indexError: string | null = null;
    try {
      embedding = await embedText(`${t}\n\n${c}`);
    } catch (e) {
      indexError = e instanceof Error ? e.message : 'Erreur d’indexation.';
    }

    const org = await getDefaultOrganization();
    const res = await supabaseAdmin()
      .from('articles')
      .insert({
        organization_id: org?.id ?? null,
        scope,
        title: t,
        content: c,
        category: (category ?? '').toString().trim().slice(0, 60),
        tags: tagList,
        audiences: cleanAudiences,
        embedding,
        created_by: admin.id
      })
      .select('id, title, category, tags, scope, audiences, created_at, updated_at')
      .single();

    if (res.error || !res.data) throw new Error(res.error?.message ?? 'Insertion échouée');

    let targetBotIds = rawBotIds;
    if (scope === 'scoped' && !Array.isArray(rawBotIds)) {
      const def = await getDefaultBot();
      targetBotIds = def ? [def.bot.id] : [];
    }

    const syncedBotIds = await syncResourceBotLinks('article_bots', 'article_id', res.data.id, scope, targetBotIds);
    const catalogMap = await loadBotsCatalogMap();
    const bots = syncedBotIds
      .map((id) => catalogMap.get(id))
      .filter((b): b is BotScopeSummary => Boolean(b));

    return NextResponse.json({
      article: {
        ...res.data,
        scope,
        bot_ids: syncedBotIds,
        bots,
        indexed: !!embedding
      },
      indexError
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/articles]', err);
    return NextResponse.json({ error: 'L’article n’a pas pu être créé.' }, { status: 500 });
  }
}
