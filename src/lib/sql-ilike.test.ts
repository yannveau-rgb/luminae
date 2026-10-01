import assert from 'node:assert/strict';
import { escapeIlikePattern } from './utils.ts';

console.log('--- Test Échappement SQL ILIKE (escapeIlikePattern) ---');

// 1. Chaîne ordinaire sans caractères spéciaux
assert.equal(escapeIlikePattern('luminae.fr'), 'luminae.fr');
console.log('✓ Chaîne standard inchangée');

// 2. Caractères réservés SQL : % et _
assert.equal(escapeIlikePattern('%admin%'), '\\%admin\\%');
assert.equal(escapeIlikePattern('test_domain_'), 'test\\_domain\\_');
console.log('✓ Caractères % et _ correctement échappés');

// 3. Antislash \ lui-même
assert.equal(escapeIlikePattern('domaine\\path'), 'domaine\\\\path');
console.log('✓ Antislash \\ correctement doublé');

// 4. Cas combiné
assert.equal(escapeIlikePattern('100%_valide\\ok'), '100\\%\\_valide\\\\ok');
console.log('✓ Motifs combinés protégés');

console.log('✓ Tous les tests escapeIlikePattern passent avec succès.');
