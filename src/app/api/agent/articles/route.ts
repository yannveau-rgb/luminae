import { NextResponse } from 'next/server';
import { assertBrandAccess, AuthError, getAllowedBrandIds, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { embedText } from '@/lib/mistral';
import { getDefaultBot, getDefaultOrganization, syncResourceBotLinks } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';

export const maxDuration = 60;

/**
 * GET /api/agent/articles?botId=...
 * Retourne les articles accessibles au bot de la conversation (ou aux marques autorisées de l'agent)
 * pour la recherche rapide `/kb` dans le composeur conseiller.
 */
export async function GET(req: Request) {
  try {
    const agent = await requireAgent();
    const db = supabaseAdmin();
    const botIdParam = new URL(req.url).searchParams.get('botId');
    const requestedBotId = botIdParam && isUuid(botIdParam) ? botIdParam : null;

    let targetBotIds: string[] | null = null;
    if (requestedBotId) {
      const { data: bot } = await db.from('bots').select('id, brand_id').eq('id', requestedBotId).maybeSingle();
      if (!bot) return NextResponse.json({ articles: [] });
      await assertBrandAccess(agent, bot.brand_id);
      targetBotIds = [bot.id];
    } else {
      const allowedBrandIds = await getAllowedBrandIds(agent);
      if (allowedBrandIds !== null) {
        if (allowedBrandIds.length === 0) return NextResponse.json({ articles: [] });
        const { data: brandBots } = await db.from('bots').select('id').in('brand_id', allowedBrandIds);
        targetBotIds = (brandBots ?? []).map((b) => b.id);
      }
    }

    const [{ data: rawArticles, error }, { data: botLinks }] = await Promise.all([
      db
        .from('articles')
        .select('id, title, content, category, tags, audiences, scope, updated_at')
        .order('updated_at', { ascending: false })
        .limit(400),
      targetBotIds !== null && targetBotIds.length > 0
        ? db.from('article_bots').select('article_id').in('bot_id', targetBotIds)
        : Promise.resolve({ data: null as Array<{ article_id: string }> | null })
    ]);

    if (error) throw new Error(error.message);

    const allowedScopedIds = botLinks ? new Set(botLinks.map((l) => l.article_id)) : null;
    const filtered = (rawArticles ?? []).filter((a: any) => {
      if (targetBotIds === null) return true;
      if (a.scope === 'global') return true;
      return allowedScopedIds ? allowedScopedIds.has(a.id) : false;
    });

    return NextResponse.json({
      articles: filtered.map((a: any) => ({
        id: a.id,
        title: a.title,
        content: (a.content ?? '').slice(0, 600),
        category: a.category ?? null,
        tags: Array.isArray(a.tags) ? a.tags : [],
        audiences: Array.isArray(a.audiences) && a.audiences.length > 0 ? a.audiences : ['all']
      }))
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[agent/articles GET]', err);
    return NextResponse.json({ error: 'Impossible de charger la base de connaissances.' }, { status: 500 });
  }
}

/**
 * POST /api/agent/articles
 * Permet à tout agent authentifié de transformer une bonne réponse de conversation
 * en article scopé au bot de cette conversation (« + En faire un article » depuis l'Inbox).
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const agent = await requireAgent();
    const limited = await enforce(AGENT_RULES.adminAi, req, agent.id);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const { title, content, category, tags, bot_id: rawBotId } = body as {
      title?: string;
      content?: string;
      category?: string;
      tags?: unknown;
      bot_id?: string;
    };

    const db = supabaseAdmin();
    let targetBotId: string | null = null;
    if (typeof rawBotId === 'string' && isUuid(rawBotId)) {
      const { data: bot } = await db.from('bots').select('id, brand_id').eq('id', rawBotId).maybeSingle();
      if (!bot) return NextResponse.json({ error: 'Assistant introuvable.' }, { status: 404 });
      await assertBrandAccess(agent, bot.brand_id);
      targetBotId = bot.id;
    } else {
      const def = await getDefaultBot();
      if (def) {
        await assertBrandAccess(agent, def.brand.id);
        targetBotId = def.bot.id;
      }
    }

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
      : ['inbox'];

    let embedding: number[] | null = null;
    let indexError: string | null = null;
    try {
      embedding = await embedText(`${t}\n\n${c}`);
    } catch (e) {
      indexError = e instanceof Error ? e.message : 'Erreur d’indexation.';
    }

    const org = await getDefaultOrganization();
    const { data: article, error } = await db
      .from('articles')
      .insert({
        organization_id: org?.id ?? null,
        scope: 'scoped',
        title: t,
        content: c,
        category: (category ?? 'Support Client').toString().trim().slice(0, 60),
        tags: tagList,
        embedding,
        created_by: agent.id
      })
      .select('id, title, category, tags, scope, created_at, updated_at')
      .single();
    if (error || !article) throw new Error(error?.message ?? 'Insertion échouée');

    if (targetBotId) {
      await syncResourceBotLinks('article_bots', 'article_id', article.id, 'scoped', [targetBotId]);
    }

    return NextResponse.json({ article: { ...article, bot_ids: targetBotId ? [targetBotId] : [], indexed: !!embedding }, indexError });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[agent/articles]', err);
    return NextResponse.json({ error: 'L’article n’a pas pu être créé.' }, { status: 500 });
  }
}
