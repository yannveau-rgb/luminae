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

/**
 * Recherche RAG Hybride (Sémantique pgvector + Lexicale Full-Text Français BM25/RRF) :
 * 1. embedding de la question (Mistral)
 * 2. recherche hybride via `match_articles_hybrid` (avec repli transparent sur `match_articles`)
 * 3. fusion RRF / score lexical (`lexicalOverlapScore`) + bonus tags de contexte (OS / appareil / navigateur)
 * 4. filtre sous le seuil configurable (`bot_settings.rag_threshold`)
 */
export async function retrieveContext(
  question: string,
  context: VisitorContext | null,
  settings: Pick<BotSettings, 'rag_threshold' | 'rag_top_k'>
): Promise<RetrievedArticle[]> {
  const embedding = await embedText(question);
  const db = supabaseAdmin();
  const candidateLimit = Math.max(settings.rag_top_k * 3, 12);

  let rows: any[] | null = null;
  const hybridRes = await db.rpc('match_articles_hybrid', {
    query_embedding: embedding,
    query_text: question,
    match_count: candidateLimit
  });

  if (!hybridRes.error && Array.isArray(hybridRes.data)) {
    rows = hybridRes.data;
  } else {
    const fallbackRes = await db.rpc('match_articles', {
      query_embedding: embedding,
      match_count: candidateLimit
    });
    if (fallbackRes.error) {
      console.error('[rag] match_articles', fallbackRes.error.message);
      return [];
    }
    rows = fallbackRes.data ?? [];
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
    const { boost, score } = computeHybridScore({
      semanticSimilarity: Number(row.similarity ?? 0),
      lexicalScore: lexScore,
      sqlLexicalRank: Number(row.lexical_rank ?? 0),
      matchingTagCount: matching.length,
      tagBonus: TAG_BONUS
    });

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

  return scored
    .filter((a) => a.score >= settings.rag_threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, settings.rag_top_k);
}

