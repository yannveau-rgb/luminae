import { embedText } from './mistral';
import { supabaseAdmin } from './supabase/admin';
import { contextTags } from './device';
import { computeHybridScore, lexicalOverlapScore } from './rag-hybrid';
import { isEntityVisibleInRuntime } from './revisions-pure';
import type { BotSettings, VisitorContext } from './types';

/** Article retrouvé, avec score combiné (similarité + bonus lexical RRF + bonus tags contexte). */
export interface RetrievedArticle {
  id: string;
  title: string;
  content: string;
  category: string;
  tags: string[];
  collection_id?: string | null;
  similarity: number;
  boost: number;
  score: number;
}

const TAG_BONUS = 0.08;

export interface RetrieveContextOptions {
  botId?: string | null;
  allowedAudiences?: string[];
  collectionIds?: string[] | null;
}

/**
 * Recherche RAG Hybride cloisonnée par BOT et par AUDIENCE (Sémantique pgvector + Lexicale BM25/RRF) :
 * 1. embedding de la question (Mistral, sauf mode lexical pur)
 * 2. recherche SQL dure via `match_articles_for_bot` (scope = 'global' ou lié dans `article_bots`)
 * 3. fusion RRF / score lexical (`lexicalOverlapScore`) + bonus tags de contexte
 * 4. filtre sous le seuil configurable (`rag_threshold`)
 *
 * Sécurité : fail-closed — si `botId` est absent, retourne `[]` (aucun article exposé).
 */
export async function retrieveContext(
  question: string,
  context: VisitorContext | null,
  settings: Pick<BotSettings, 'rag_threshold' | 'rag_top_k'> & { bot_id?: string },
  audiencesOrOptions?: string[] | RetrieveContextOptions
): Promise<RetrievedArticle[]> {
  const opts: RetrieveContextOptions = Array.isArray(audiencesOrOptions)
    ? { allowedAudiences: audiencesOrOptions, botId: settings.bot_id }
    : { ...(audiencesOrOptions ?? {}), botId: audiencesOrOptions?.botId ?? settings.bot_id };

  const botId = (opts.botId ?? '').trim();
  if (!botId) {
    console.warn('[rag] retrieveContext appelé sans botId — rejet fail-closed');
    return [];
  }
  const allowedAudiences =
    opts.allowedAudiences && opts.allowedAudiences.length > 0 ? opts.allowedAudiences : ['all'];

  const db = supabaseAdmin();
  const candidateLimit = Math.max(settings.rag_top_k * 3, 12);

  let embedding: number[] | null = null;
  try {
    embedding = await embedText(question);
  } catch (err) {
    console.warn('[rag] Embeddings Mistral indisponibles ou désactivés — repli lexical :', err instanceof Error ? err.message : err);
  }

  let rows: any[] | null = null;

  const overrideCollectionIds =
    Array.isArray(opts.collectionIds) && opts.collectionIds.length > 0 ? opts.collectionIds : null;

  if (embedding) {
    let scopedRes = await db.rpc('match_articles_for_bot', {
      query_embedding: embedding,
      query_text: question,
      p_bot_id: botId,
      allowed_audiences: allowedAudiences,
      match_count: candidateLimit,
      p_collection_ids: overrideCollectionIds
    });

    if (
      scopedRes.error &&
      !overrideCollectionIds &&
      /p_collection_ids|match_articles_for_bot/i.test(scopedRes.error.message ?? '')
    ) {
      scopedRes = await db.rpc('match_articles_for_bot', {
        query_embedding: embedding,
        query_text: question,
        p_bot_id: botId,
        allowed_audiences: allowedAudiences,
        match_count: candidateLimit
      });
    }

    if (!scopedRes.error && Array.isArray(scopedRes.data)) {
      rows = scopedRes.data;
    } else {
      console.error('[rag] match_articles_for_bot indisponible — repli fail-closed', scopedRes.error?.message);
      return [];
    }
  } else {
    // Mode lexical pur (0 appel Mistral) : collections abonnées du bot (ou ciblées) + repli hérité
    const byId = new Map<string, any>();

    if (overrideCollectionIds) {
      const { data: colArticles } = await db
        .from('articles')
        .select('id, title, content, category, tags, audiences, collection_id, publish_status')
        .in('collection_id', overrideCollectionIds)
        .limit(200);
      for (const a of colArticles ?? []) byId.set(a.id, a);
    } else {
      const [{ data: botCols, error: botColsErr }, { data: globalLegacy }, { data: linkedRows }] = await Promise.all([
        db.from('bot_collections').select('collection_id').eq('bot_id', botId),
        db
          .from('articles')
          .select('id, title, content, category, tags, audiences, collection_id, publish_status')
          .eq('scope', 'global')
          .is('collection_id', null)
          .limit(200),
        db.from('article_bots').select('article_id').eq('bot_id', botId)
      ]);

      const subscribedColIds = !botColsErr ? (botCols ?? []).map((r) => r.collection_id) : [];
      const linkedIds = (linkedRows ?? []).map((r) => r.article_id);

      const [colRes, legacyScopedRes] = await Promise.all([
        subscribedColIds.length > 0
          ? db
              .from('articles')
              .select('id, title, content, category, tags, audiences, collection_id, publish_status')
              .in('collection_id', subscribedColIds)
              .limit(200)
          : Promise.resolve({ data: [] as any[] }),
        linkedIds.length > 0
          ? db
              .from('articles')
              .select('id, title, content, category, tags, audiences, collection_id, publish_status')
              .in('id', linkedIds)
              .is('collection_id', null)
              .limit(200)
          : Promise.resolve({ data: [] as any[] })
      ]);

      for (const a of [...(colRes.data ?? []), ...(globalLegacy ?? []), ...(legacyScopedRes.data ?? [])]) {
        byId.set(a.id, a);
      }
    }

    const allowedSet = new Set(allowedAudiences);
    const filtered = Array.from(byId.values()).filter((r) => {
      if (!isEntityVisibleInRuntime(r.publish_status, false)) return false;
      if (!Array.isArray(r.audiences) || r.audiences.length === 0) return true;
      return r.audiences.some((a: string) => allowedSet.has(a));
    });
    rows = filtered.map((r) => ({ ...r, similarity: 0, lexical_rank: 0 }));
  }

  const wanted = context
    ? contextTags({ os: context.os || '', browser: context.browser || '', device_type: context.device_type || '' })
    : [];

  const scored: RetrievedArticle[] = (rows ?? []).map((row) => {
    const tags: string[] = row.tags ?? [];
    const matching = wanted.filter((w) => w && tags.some((t) => t.toLowerCase() === w));
    const lexScore = lexicalOverlapScore(question, {
      title: row.title ?? '',
      content: row.content ?? '',
      category: row.category ?? '',
      tags
    });
    const computed = embedding
      ? computeHybridScore({
          semanticSimilarity: Number(row.similarity ?? 0),
          lexicalScore: lexScore,
          sqlLexicalRank: Number(row.lexical_rank ?? 0),
          matchingTagCount: matching.length,
          tagBonus: TAG_BONUS
        })
      : {
          boost: matching.length * TAG_BONUS,
          score: Math.min(1, lexScore + matching.length * TAG_BONUS)
        };
    const { boost, score } = computed;

    return {
      id: row.id,
      title: row.title,
      content: row.content,
      category: row.category,
      tags,
      collection_id: row.collection_id ?? null,
      similarity: Number(row.similarity ?? 0),
      boost,
      score
    };
  });

  const effectiveThreshold = embedding ? settings.rag_threshold : Math.min(settings.rag_threshold, 0.18);

  return scored
    .filter((a) => a.score >= effectiveThreshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, settings.rag_top_k);
}

