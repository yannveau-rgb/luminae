import assert from 'node:assert/strict';
import { formatRevisionAction, isEntityVisibleInRuntime, normalizePublishStatus } from './revisions-pure.ts';

console.log('--- Tests Brouillon, Publication & Historique (revisions) ---');

// 1. Isolation des brouillons en production vs banc de test
assert.equal(isEntityVisibleInRuntime('published', false), true);
assert.equal(isEntityVisibleInRuntime(null, false), true, 'Lignes historiques sans statut restent actives');
assert.equal(isEntityVisibleInRuntime('draft', false), false, 'Un brouillon est bloqué en production');
assert.equal(isEntityVisibleInRuntime('draft', true), true, 'Un brouillon est testable au banc de test');

// 2. Normalisation du statut de publication
assert.equal(normalizePublishStatus('draft'), 'draft');
assert.equal(normalizePublishStatus('published'), 'published');
assert.equal(normalizePublishStatus('autre', 'draft'), 'draft');
assert.equal(normalizePublishStatus(undefined), 'published');

// 3. Libellés d'action d'historique
assert.equal(formatRevisionAction('publish'), 'Publication');
assert.equal(formatRevisionAction('save_draft'), 'Brouillon enregistré');
assert.equal(formatRevisionAction('unpublish'), 'Dépublication (passage en brouillon)');
assert.equal(formatRevisionAction('delete'), 'Suppression');

console.log('✓ Tous les tests revisions passent avec succès');
