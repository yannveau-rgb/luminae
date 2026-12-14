import assert from 'node:assert/strict';
import {
  canAgentAccessBrand,
  canBotUseResource,
  doesPathMatchPrefix,
  isOriginAllowed,
  normalizeOrigin,
  signWidgetContextToken,
  verifyWidgetContextToken
} from './widget-context-pure.ts';

console.log('--- Test contexte sécurisé widget & isolation (widget-context) ---');

const TEST_SECRET = 'luminae-test-secret-key-32-chars-minimum!';
const nowSec = Math.floor(Date.now() / 1000);

// 1. Signature et vérification HMAC du jeton de contexte widget
const signed = signWidgetContextToken(
  {
    vid: '11111111-1111-4111-8111-111111111111',
    bid: '22222222-2222-4222-8222-222222222222',
    brid: '33333333-3333-4333-8333-333333333333',
    sid: '44444444-4444-4444-8444-444444444444',
    exp: nowSec + 3600
  },
  TEST_SECRET
);
const decoded = verifyWidgetContextToken(signed, TEST_SECRET, nowSec);
assert.ok(decoded, 'Le jeton fraîchement signé doit être valide');
assert.equal(decoded.bid, '22222222-2222-4222-8222-222222222222');
assert.equal(decoded.brid, '33333333-3333-4333-8333-333333333333');

// 2. Rejet si altéré, mauvais secret, ou expiré
assert.equal(verifyWidgetContextToken(`${signed}a`, TEST_SECRET, nowSec), null, 'Un jeton altéré doit être rejeté');
assert.equal(verifyWidgetContextToken(signed, 'autre-secret', nowSec), null, 'Un autre secret doit être rejeté');
assert.equal(verifyWidgetContextToken(signed, TEST_SECRET, nowSec + 7200), null, 'Un jeton expiré doit être rejeté');
assert.equal(verifyWidgetContextToken('', TEST_SECRET, nowSec), null);
console.log('✓ Signature et vérification HMAC-SHA256 validées');

// 3. Normalisation et validation d'origines autorisées
assert.equal(normalizeOrigin('https://Marque-A.fr/'), 'https://marque-a.fr');
assert.equal(normalizeOrigin('javascript:alert(1)'), null);
assert.equal(isOriginAllowed('https://marque-a.fr/contact', ['https://marque-a.fr']), true);
assert.equal(isOriginAllowed('https://www.marque-a.fr', ['https://marque-a.fr']), false);
assert.equal(isOriginAllowed('https://shop.marque-a.fr', ['https://*.marque-a.fr']), true);
assert.equal(isOriginAllowed('https://evil-marque-a.fr', ['https://*.marque-a.fr']), false);
assert.equal(isOriginAllowed('https://marque-b.fr', ['https://marque-a.fr']), false);
assert.equal(isOriginAllowed('https://marque-a.fr', []), false, 'Liste vide = fail-closed');
console.log('✓ Validation stricte des origines autorisées validée');

// 4. Préfixe de chemin pour multi-points d'entrée sur un même domaine
assert.equal(doesPathMatchPrefix('https://marque-a.fr/support/ticket', '/support'), true);
assert.equal(doesPathMatchPrefix('https://marque-a.fr/support', '/support'), true);
assert.equal(doesPathMatchPrefix('https://marque-a.fr/boutique', '/support'), false);
assert.equal(doesPathMatchPrefix('https://marque-a.fr/support-fake', '/support'), false);
assert.equal(doesPathMatchPrefix('https://marque-a.fr/nimportequoi', null), true);
console.log('✓ Correspondance des préfixes de chemin validée');

// 5. Isolation agent_brands et ressources par bot
assert.equal(canAgentAccessBrand({ role: 'admin', brand_access_scope: 'restricted' }, [], 'brand-b'), true);
assert.equal(canAgentAccessBrand({ role: 'agent', brand_access_scope: 'all' }, [], 'brand-b'), true);
assert.equal(canAgentAccessBrand({ role: 'agent', brand_access_scope: 'restricted' }, ['brand-a'], 'brand-a'), true);
assert.equal(canAgentAccessBrand({ role: 'agent', brand_access_scope: 'restricted' }, ['brand-a'], 'brand-b'), false);

assert.equal(canBotUseResource('global', [], 'bot-2'), true);
assert.equal(canBotUseResource('scoped', ['bot-1', 'bot-3'], 'bot-1'), true);
assert.equal(canBotUseResource('scoped', ['bot-1', 'bot-3'], 'bot-2'), false);
console.log('✓ Règles pures d’isolation marques/bots validées');

console.log('✓ Tous les tests widget-context passent avec succès.');
