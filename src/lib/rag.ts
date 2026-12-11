import { embedText } from './mistral';
import { supabaseAdmin } from './supabase/admin';
import { contextTags } from './device';
import { computeHybridScore, lexicalOverlapScore } from './rag-hybrid';
import type { BotSettings, VisitorContext } from './types';

/** Article retrouvé, avec score combiné (similarité + bonus lexical RRF + bonus tags contexte). */
export interface RetrievedArticle {
  id: string;
  title: string;
  content: string;
  category: string;
  tags: string[];
  similarity: number;
  boost: number;
  score: number;
}

const TAG_BONUS = 0.08;

export interface RetrieveContextOptions {
  botId?: string | null;
  allowedAudiences?: string[];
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

  if (embedding) {
    const scopedRes = await db.rpc('match_articles_for_bot', {
      query_embedding: embedding,
      query_text: question,
      p_bot_id: botId,
      allowed_audiences: allowedAudiences,
      match_count: candidateLimit
    });

    if (!scopedRes.error && Array.isArray(scopedRes.data)) {
      rows = scopedRes.data;
    } else {
      console.error('[rag] match_articles_for_bot indisponible — repli fail-closed', scopedRes.error?.message);
      return [];
    }
  } else {
    // Mode lexical pur (0 appel Mistral) : uniquement les articles globaux ou liés au bot
    const [{ data: globalArticles }, { data: linkedRows }] = await Promise.all([
      db
        .from('articles')
        .select('id, title, content, category, tags, audiences')
        .eq('scope', 'global')
        .limit(200),
      db
        .from('article_bots')
        .select('article_id')
        .eq('bot_id', botId)
    ]);

    const linkedIds = (linkedRows ?? []).map((r) => r.article_id);
    let scopedArticles: any[] = [];
    if (linkedIds.length > 0) {
      const { data: linkedData } = await db
        .from('articles')
        .select('id, title, content, category, tags, audiences')
        .in('id', linkedIds)
        .limit(200);
      scopedArticles = linkedData ?? [];
    }

    const byId = new Map<string, any>();
    for (const a of [...(globalArticles ?? []), ...scopedArticles]) {
      byId.set(a.id, a);
    }

    const allowedSet = new Set(allowedAudiences);
    const filtered = Array.from(byId.values()).filter((r) => {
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

