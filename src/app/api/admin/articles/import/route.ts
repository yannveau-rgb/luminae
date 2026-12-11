import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { embedText } from '@/lib/mistral';
import { normalizeAudiences, parseKnowledgeFile, type ParsedArticle } from '@/lib/knowledge-importer';
import { getDefaultBot, getDefaultOrganization, syncResourceBotLinks } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

const MAX_IMPORT_ARTICLES = 100;

/**
 * POST /api/admin/articles/import
 * Importation et conversion automatique d'un document complet (.md, .json, .csv, .txt) en articles RAG
 * avec portée multi-bots contrôlée et protection stricte du mode `replace`.
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const { action, rawContent, fileName, mode, articles: directArticles, scope: rawScope, bot_ids: rawBotIds } = body as {
      action: 'preview' | 'import';
      rawContent?: string;
      fileName?: string;
      mode?: 'append' | 'replace';
      articles?: ParsedArticle[];
      scope?: unknown;
      bot_ids?: unknown;
    };

    let parsedArticles: ParsedArticle[] = [];

    if (Array.isArray(directArticles) && directArticles.length > 0) {
      parsedArticles = directArticles;
    } else if (typeof rawContent === 'string' && rawContent.trim()) {
      parsedArticles = parseKnowledgeFile(rawContent, fileName);
    } else {
      return NextResponse.json({ error: 'Contenu de fichier ou liste d’articles requis.' }, { status: 400 });
    }

    if (parsedArticles.length === 0) {
      return NextResponse.json({ error: 'Aucun article n’a pu être extrait de ce document.' }, { status: 400 });
    }
    const detectedCount = parsedArticles.length;
    const truncated = detectedCount > MAX_IMPORT_ARTICLES;
    if (truncated) {
      parsedArticles = parsedArticles.slice(0, MAX_IMPORT_ARTICLES);
    }

    if (action === 'preview') {
      return NextResponse.json({
        success: true,
        count: parsedArticles.length,
        detected: detectedCount,
        truncated,
        max: MAX_IMPORT_ARTICLES,
        articles: parsedArticles
      });
    }

    const db = supabaseAdmin();
    const targetScope: 'global' | 'scoped' = rawScope === 'global' ? 'global' : 'scoped';
    let targetBotIds: string[] = Array.isArray(rawBotIds)
      ? Array.from(new Set(rawBotIds.filter((x): x is string => typeof x === 'string' && isUuid(x))))
      : [];

    if (targetScope === 'scoped' && !Array.isArray(rawBotIds)) {
      const def = await getDefaultBot();
      targetBotIds = def ? [def.bot.id] : [];
    }

    if (mode === 'replace') {
      // Sécurité multi-marques : on interdit d'effacer toute la base si plusieurs bots ou partage global.
      if (targetScope !== 'scoped' || targetBotIds.length !== 1) {
        return NextResponse.json(
          {
            error:
              'Le mode « Remplacer » exige de cibler un seul assistant spécifique afin de ne jamais supprimer les articles des autres marques.'
          },
          { status: 400 }
        );
      }

      const targetBotId = targetBotIds[0];
      const { data: botLinks, error: linkErr } = await db
        .from('article_bots')
        .select('article_id')
        .eq('bot_id', targetBotId);
      if (linkErr) {
        return NextResponse.json({ error: 'Impossible de lire les articles du bot cible.' }, { status: 500 });
      }

      const linkedIds = (botLinks ?? []).map((r) => r.article_id);
      if (linkedIds.length > 0) {
        // Ne supprimer que les articles `scoped` exclusivement rattachés à cet unique bot.
        const [{ data: allLinksForThese }, { data: artScopes }] = await Promise.all([
          db.from('article_bots').select('article_id, bot_id').in('article_id', linkedIds),
          db.from('articles').select('id, scope').in('id', linkedIds)
        ]);

        const linkCountByArticle = new Map<string, number>();
        for (const l of allLinksForThese ?? []) {
          linkCountByArticle.set(l.article_id, (linkCountByArticle.get(l.article_id) ?? 0) + 1);
        }
        const scopedSet = new Set(
          (artScopes ?? []).filter((a) => a.scope !== 'global').map((a) => a.id)
        );
        const exclusiveIds = linkedIds.filter(
          (aid) => scopedSet.has(aid) && (linkCountByArticle.get(aid) ?? 0) === 1
        );
        const sharedIds = linkedIds.filter((aid) => !exclusiveIds.includes(aid));

        if (sharedIds.length > 0) {
          // Pour les articles mutualisés avec d'autres bots, on retire uniquement le lien vers ce bot.
          await db.from('article_bots').delete().eq('bot_id', targetBotId).in('article_id', sharedIds);
        }
        if (exclusiveIds.length > 0) {
          const { error: delErr } = await db.from('articles').delete().in('id', exclusiveIds);
          if (delErr) {
            return NextResponse.json(
              { error: 'La suppression des anciens articles du bot a échoué : rien n’a été importé.' },
              { status: 500 }
            );
          }
        }
      }
    }

    const org = await getDefaultOrganization();
    let indexedCount = 0;
    let failedIndexCount = 0;
    const insertedArticles: { id: string; title: string; category: string }[] = [];
    const errors: string[] = [];

    for (const item of parsedArticles) {
      const title = item.title.slice(0, 160);
      const content = item.content.slice(0, 12000);
      const category = (item.category || 'Général').slice(0, 80);
      const tags = (item.tags || []).slice(0, 10);
      const audiences = normalizeAudiences(item.audiences) ?? ['all'];

      let embedding: number[] | null = null;
      try {
        embedding = await embedText(`${title}\n\n${content}`);
        indexedCount++;
      } catch (e) {
        failedIndexCount++;
        if (errors.length < 5) {
          errors.push(`${title} — ${e instanceof Error ? e.message : 'Échec embedding'}`);
        }
      }

      const { data: inserted, error: insErr } = await db
        .from('articles')
        .insert({
          organization_id: org?.id ?? null,
          scope: targetScope,
          title,
          content,
          category,
          tags,
          audiences,
          embedding,
          created_by: admin.id
        })
        .select('id, title, category')
        .single();

      if (insErr || !inserted) {
        errors.push(`Erreur insertion '${title}': ${insErr?.message ?? 'inconnu'}`);
      } else {
        await syncResourceBotLinks('article_bots', 'article_id', inserted.id, targetScope, targetBotIds);
        insertedArticles.push(inserted);
      }
    }

    return NextResponse.json({
      success: true,
      count: insertedArticles.length,
      indexed: indexedCount,
      failedIndex: failedIndexCount,
      detected: detectedCount,
      truncated,
      max: MAX_IMPORT_ARTICLES,
      errors: errors.slice(0, 5)
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/articles/import]', err);
    return NextResponse.json({ error: 'Échec de l’importation de la base de connaissances.' }, { status: 500 });
  }
}
