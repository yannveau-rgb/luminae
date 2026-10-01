import assert from 'node:assert/strict';
import { constantTimeCompare } from './timing-safe.ts';

console.log('--- Test Comparaison Temps Constant (constantTimeCompare) ---');

// 1. Chaînes identiques
assert.equal(constantTimeCompare('secret123456789', 'secret123456789'), true);
console.log('✓ Chaînes identiques reconnues');

// 2. Chaînes de même longueur mais différentes
assert.equal(constantTimeCompare('secret123456789', 'secret123456788'), false);
console.log('✓ Chaînes différentes de même longueur rejetées');

// 3. Chaînes de longueurs différentes
assert.equal(constantTimeCompare('secret', 'secret123'), false);
assert.equal(constantTimeCompare('secret123', 'secret'), false);
console.log('✓ Chaînes de longueurs différentes rejetées');

// 4. Chaîne vide
assert.equal(constantTimeCompare('', ''), true);
assert.equal(constantTimeCompare('', 'a'), false);
console.log('✓ Cas limites (chaînes vides) validés');

// 5. Types invalides
// @ts-expect-error test de résilience
assert.equal(constantTimeCompare(null, 'secret'), false);
// @ts-expect-error test de résilience
assert.equal(constantTimeCompare('secret', undefined), false);
console.log('✓ Résistance aux entrées null/undefined validée');

console.log('✓ Tous les tests constantTimeCompare passent avec succès.');
