import assert from 'node:assert/strict';
import { isArticleAccessibleToBot, isCollectionPublicForBots } from './collections-pure.ts';

console.log('--- Tests Collections & Étanchéité RAG / Centre d’aide ---');

const colA = '11111111-1111-1111-1111-111111111111';
const colShared = '22222222-2222-2222-2222-222222222222';
const botA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const botB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const botC = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

const botACollections = new Set([colA, colShared]);
const botBCollections = new Set([colShared]);
const botCCollections = new Set<string>();

// 1. Étanchéité : article dans Collection A (Bot A uniquement) inaccessible à Bot B même si scope hérité vaut 'global'
assert.equal(
  isArticleAccessibleToBot({
    articleCollectionId: colA,
    articleScope: 'global',
    articleLegacyBotIds: [],
    botId: botA,
    botCollectionIds: botACollections
  }),
  true
);
assert.equal(
  isArticleAccessibleToBot({
    articleCollectionId: colA,
    articleScope: 'global',
    articleLegacyBotIds: [botB],
    botId: botB,
    botCollectionIds: botBCollections
  }),
  false
);

// 2. Partage par attribution explicite : colShared attribuée à Bot A + Bot B, mais pas à un nouveau Bot C
assert.equal(
  isArticleAccessibleToBot({
    articleCollectionId: colShared,
    articleScope: 'scoped',
    articleLegacyBotIds: [],
    botId: botB,
    botCollectionIds: botBCollections
  }),
  true
);
assert.equal(
  isArticleAccessibleToBot({
    articleCollectionId: colShared,
    articleScope: 'scoped',
    articleLegacyBotIds: [],
    botId: botC,
    botCollectionIds: botCCollections
  }),
  false
);

// 3. Ciblage par overrideCollectionIds (préparation des règles du Lot 2)
assert.equal(
  isArticleAccessibleToBot({
    articleCollectionId: colShared,
    articleScope: 'scoped',
    articleLegacyBotIds: [],
    botId: botA,
    botCollectionIds: botACollections,
    overrideCollectionIds: new Set([colA])
  }),
  false
);
assert.equal(
  isArticleAccessibleToBot({
    articleCollectionId: colA,
    articleScope: 'scoped',
    articleLegacyBotIds: [],
    botId: botA,
    botCollectionIds: botACollections,
    overrideCollectionIds: new Set([colA])
  }),
  true
);

// 4. Fail-closed si botId vide
assert.equal(
  isArticleAccessibleToBot({
    articleCollectionId: colShared,
    articleScope: 'global',
    articleLegacyBotIds: [],
    botId: '',
    botCollectionIds: botACollections
  }),
  false
);

// 5. Centre d'aide public (/aide) : une collection privée est exclue même si le bot y est abonné
assert.equal(
  isCollectionPublicForBots({
    isPublicHelpCenter: true,
    collectionId: colA,
    targetBotCollectionIds: botACollections
  }),
  true
);
assert.equal(
  isCollectionPublicForBots({
    isPublicHelpCenter: false,
    collectionId: colA,
    targetBotCollectionIds: botACollections
  }),
  false
);
assert.equal(
  isCollectionPublicForBots({
    isPublicHelpCenter: true,
    collectionId: colA,
    targetBotCollectionIds: botBCollections
  }),
  false
);

console.log('✓ Tous les tests collections passent avec succès');
