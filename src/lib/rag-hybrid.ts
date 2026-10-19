/**
 * Moteur de scoring RAG Hybride (Sémantique pgvector + Lexicale BM25/FTS Français + RRF)
 * et découpage intelligent (chunking) des articles longs.
 */

const FRENCH_STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'au', 'aux', 'et', 'ou',
  'mais', 'donc', 'or', 'ni', 'car', 'je', 'tu', 'il', 'elle', 'on', 'nous',
  'vous', 'ils', 'elles', 'ce', 'cet', 'cette', 'ces', 'mon', 'ton', 'son',
  'ma', 'ta', 'sa', 'mes', 'tes', 'ses', 'notre', 'votre', 'leur', 'nos', 'vos',
  'leurs', 'qui', 'que', 'quoi', 'dont', 'ou', 'comment', 'pourquoi', 'quand',
  'quel', 'quelle', 'quels', 'quelles', 'est', 'sont', 'etre', 'avoir', 'ai',
  'as', 'a', 'avons', 'avez', 'ont', 'pour', 'par', 'sur', 'dans', 'avec',
  'sans', 'sous', 'vers', 'chez', 'plus', 'moins', 'tres', 'bien', 'pas', 'ne',
  'oui', 'non', 'bonjour', 'salut', 'merci', 'svp', 'plait', 'faire', 'peut',
  'puis', 'comment', 'ca', 'cela', 'estce'
]);

/**
 * Normalise un texte (minuscules, suppression des accents, conservation des alphanumériques et tirets).
 */
export function normalizeFrenchText(input: string): string {
  if (!input) return '';
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, ' ')
    .trim();
}

/**
 * Extrait les jetons significatifs d'une requête (mots-clés métiers, références, codes d'erreur, SKU).
 */
export function extractSearchTokens(query: string): string[] {
  const norm = normalizeFrenchText(query);
  if (!norm) return [];
  const rawTokens = norm.split(/\s+/).filter(Boolean);
  const tokens: string[] = [];
  for (const tok of rawTokens) {
    if (tok.length < 2) continue;
    if (FRENCH_STOPWORDS.has(tok)) continue;
    if (!tokens.includes(tok)) tokens.push(tok);
  }
  return tokens;
}

/**
 * Calcule un score de correspondance lexicale normalisé [0..1] entre une question
 * et un article (titre pondéré 3x, tags 2.5x, catégorie 1.5x, contenu 1x + bonus code exact).
 */
export function lexicalOverlapScore(
  question: string,
  article: { title: string; content: string; category?: string; tags?: string[] }
): number {
  const tokens = extractSearchTokens(question);
  if (tokens.length === 0) return 0;

  const normTitle = normalizeFrenchText(article.title || '');
  const normCategory = normalizeFrenchText(article.category || '');
  const normContent = normalizeFrenchText(article.content || '');
  const normTags = (article.tags || []).map((t) => normalizeFrenchText(t));

  let weightedHits = 0;
  const maxPossible = tokens.length * 3;

  for (const tok of tokens) {
    const isCodeOrNumber = /\d/.test(tok) || tok.length >= 6;
    let tokenBest = 0;

    if (normTitle.includes(tok)) {
      tokenBest = Math.max(tokenBest, isCodeOrNumber ? 3.2 : 2.8);
    }
    if (normTags.some((t) => t.includes(tok))) {
      tokenBest = Math.max(tokenBest, 2.5);
    }
    if (normCategory.includes(tok)) {
      tokenBest = Math.max(tokenBest, 1.5);
    }
    if (normContent.includes(tok)) {
      tokenBest = Math.max(tokenBest, isCodeOrNumber ? 2.0 : 1.2);
    }

    weightedHits += tokenBest;
  }

  return Math.min(1, Number((weightedHits / maxPossible).toFixed(4)));
}

/**
 * Fusionne le score sémantique (pgvector), le score lexical (FTS / BM25) et le bonus de tags contextuels.
 * Garantit qu'une correspondance lexicale forte (ex: SKU exact, terme technique précis) remonte
 * même si la similarité cosinus pure est proche du seuil.
 */
export function computeHybridScore(params: {
  semanticSimilarity: number;
  lexicalScore: number;
  sqlLexicalRank?: number;
  matchingTagCount?: number;
  tagBonus?: number;
}): { boost: number; score: number } {
  const tagBonus = params.tagBonus ?? 0.08;
  const sem = Math.max(0, Math.min(1, params.semanticSimilarity || 0));
  const lexClient = Math.max(0, Math.min(1, params.lexicalScore || 0));
  const lexSql = Math.max(0, Math.min(1, (params.sqlLexicalRank || 0) * 1.5));
  const effectiveLexical = Math.max(lexClient, lexSql);

  // Bonus lexical progressif (jusqu'à +0.22 quand tous les termes clés matchent dans le titre/contenu)
  const lexicalBoost = effectiveLexical * 0.22;
  const contextBoost = (params.matchingTagCount || 0) * tagBonus;
  const totalBoost = Number((lexicalBoost + contextBoost).toFixed(4));

  // Si l'article n'avait pas encore d'embedding (sem === 0) mais a une correspondance lexicale très forte (>= 0.65),
  // on lui attribue une base sémantique équivalente pour éviter un faux négatif.
  const baseScore = sem > 0 ? sem : effectiveLexical >= 0.65 ? effectiveLexical * 0.55 : 0;

  return {
    boost: totalBoost,
    score: Number((baseScore + totalBoost).toFixed(4))
  };
}

/**
 * Découpe intelligemment un article long en segments cohérents (par titres Markdown ou paragraphes)
 * avec chevauchement contextuel pour la vectorisation RAG.
 */
export function chunkLongArticle(
  title: string,
  content: string,
  maxChars: number = 4500,
  overlapChars: number = 350
): string[] {
  const cleanTitle = (title || '').trim();
  const cleanContent = (content || '').trim();
  const fullText = cleanTitle ? `${cleanTitle}\n\n${cleanContent}` : cleanContent;

  if (fullText.length <= maxChars) {
    return [fullText];
  }

  const paragraphs = cleanContent.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  for (const para of paragraphs) {
    const candidate = current ? `${current}\n\n${para}` : para;
    const prefixLen = cleanTitle ? cleanTitle.length + 4 : 0;

    if (candidate.length + prefixLen <= maxChars) {
      current = candidate;
    } else {
      if (current) {
        chunks.push(cleanTitle ? `[${cleanTitle}]\n${current}` : current);
        const tail = current.slice(-overlapChars);
        current = `${tail}\n\n${para}`.slice(0, maxChars - prefixLen);
      } else {
        // Paragraphe unitaire très long : découpe franche
        chunks.push(
          (cleanTitle ? `[${cleanTitle}]\n` : '') + para.slice(0, maxChars - prefixLen)
        );
        current = para.slice(maxChars - prefixLen - overlapChars, maxChars * 2 - prefixLen);
      }
    }
  }

  if (current.trim()) {
    chunks.push(cleanTitle ? `[${cleanTitle}]\n${current}` : current);
  }

  return chunks;
}
