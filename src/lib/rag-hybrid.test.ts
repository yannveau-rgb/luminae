import assert from 'node:assert/strict';
import {
  normalizeFrenchText,
  extractSearchTokens,
  lexicalOverlapScore,
  computeHybridScore,
  chunkLongArticle
} from './rag-hybrid.ts';

console.log('--- Test Moteur RAG Hybride (Sémantique + Lexical BM25/RRF + Chunking) ---');

// 1. Normalisation et extraction de jetons français
assert.equal(normalizeFrenchText('Où est ma commande #CMD-8492 ?'), 'ou est ma commande cmd-8492');
const tokens = extractSearchTokens('Bonjour, comment configurer le webhook HMAC-SHA256 sur Shopify ?');
assert.ok(tokens.includes('configurer'));
assert.ok(tokens.includes('webhook'));
assert.ok(tokens.includes('hmac-sha256'));
assert.ok(tokens.includes('shopify'));
assert.ok(!tokens.includes('bonjour'));
assert.ok(!tokens.includes('sur'));

// 2. Score lexical élevé sur code exact / titre
const exactScore = lexicalOverlapScore('Erreur ERR_SSL_402 sur Safari', {
  title: 'Résoudre le code ERR_SSL_402 sur navigateur Safari',
  content: 'Vérifiez le certificat TLS et videz le cache.',
  category: 'Support Technique',
  tags: ['safari', 'macos']
});
const unrelatedScore = lexicalOverlapScore('Erreur ERR_SSL_402 sur Safari', {
  title: 'Politique de remboursement sous 14 jours',
  content: 'Les retours sont gratuits en point relais.',
  category: 'Commandes',
  tags: ['retours']
});
assert.ok(exactScore > 0.7, `Score lexical attendu > 0.7, obtenu ${exactScore}`);
assert.equal(unrelatedScore, 0);

// 3. Score hybride combinant similarité cosinus + boost lexical + tags
const hybrid = computeHybridScore({
  semanticSimilarity: 0.28, // Sous le seuil 0.32 en vectoriel pur
  lexicalScore: exactScore, // Mais correspondance lexicale exacte sur ERR_SSL_402
  matchingTagCount: 1
});
assert.ok(hybrid.score >= 0.45, `Le score hybride (${hybrid.score}) doit franchir le seuil RAG grâce au match lexical`);

// 4. Découpage intelligent des articles longs
const longBody = Array.from({ length: 40 }, (_, i) => `## Section ${i + 1}\nContenu détaillé du paragraphe numéro ${i + 1} avec des explications techniques approfondies sur l'architecture souveraine Luminae.`).join('\n\n');
const chunks = chunkLongArticle('Guide Complet Luminae', longBody, 1200, 150);
assert.ok(chunks.length >= 3, 'Un article long doit être découpé en plusieurs segments cohérents');
for (const c of chunks) {
  assert.ok(c.startsWith('[Guide Complet Luminae]'), 'Chaque segment conserve le titre de contexte');
  assert.ok(c.length <= 1300, `Segment trop long : ${c.length}`);
}

console.log('✓ Tous les tests RAG Hybride & Chunking passent avec succès.');
