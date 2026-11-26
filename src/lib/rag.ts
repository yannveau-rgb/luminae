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
  settings: Pick<BotSettings, 'rag_threshold' | 'rag_top_k'>,
  allowedAudiences?: string[]
): Promise<RetrievedArticle[]> {
  const db = supabaseAdmin();
  const candidateLimit = Math.max(settings.rag_top_k * 3, 12);

  let embedding: number[] | null = null;
  try {
    embedding = await embedText(question);
  } catch (err) {
    // Si Mistral est désactivé (mode BYOK pur OpenAI/Claude/Gemini sans Mistral),
    // on bascule automatiquement sur la recherche lexicale cloisonnée par audiences.
    console.warn('[rag] Embeddings Mistral indisponibles ou désactivés — repli lexical :', err instanceof Error ? err.message : err);
  }

  let rows: any[] | null = null;

  if (embedding) {
    // 1. Si des audiences sont spécifiées, appel SQL cloisonné `match_articles_scoped` (filtrage DUR avant LIMIT)
    if (allowedAudiences && allowedAudiences.length > 0) {
      const scopedRes = await (db.rpc as any)('match_articles_scoped', {
        query_embedding: embedding,
        query_text: question,
        allowed_audiences: allowedAudiences,
        match_count: candidateLimit
      });
      if (!scopedRes.error && Array.isArray(scopedRes.data)) {
        rows = scopedRes.data;
      }
    }

    // 2. Repli sur `match_articles_hybrid` puis `match_articles` (rétrocompatibilité avant migration 0020)
    if (!rows) {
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

      if (allowedAudiences && allowedAudiences.length > 0 && rows) {
        const allowedSet = new Set(allowedAudiences);
        rows = rows.filter((r) => {
          if (!Array.isArray(r.audiences) || r.audiences.length === 0) return true;
          return r.audiences.some((a: string) => allowedSet.has(a));
        });
      }
    }
  } else {
    // Mode lexical pur (0 appel Mistral) : charge les articles et filtre par audiences
    let listRes: any = await db
      .from('articles')
      .select('id, title, content, category, tags, audiences')
      .limit(200);
    if (listRes.error) {
      listRes = await db.from('articles').select('id, title, content, category, tags').limit(200);
    }
    let allRows: any[] = listRes.data ?? [];
    if (allowedAudiences && allowedAudiences.length > 0) {
      const allowedSet = new Set(allowedAudiences);
      allRows = allRows.filter((r) => {
        if (!Array.isArray(r.audiences) || r.audiences.length === 0) return true;
        return r.audiences.some((a: string) => allowedSet.has(a));
      });
    }
    rows = allRows.map((r) => ({ ...r, similarity: 0, lexical_rank: 0 }));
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

