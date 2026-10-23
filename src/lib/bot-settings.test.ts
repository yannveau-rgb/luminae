import assert from 'node:assert/strict';
import { normalizeBotSettings, normalizeStore } from './bot-settings.ts';

console.log('--- Test normalisation des réglages de l’agent ---');

// 1. Ligne historique : `suggestions` contient directement un tableau.
const legacy = normalizeBotSettings({
  id: 1,
  bot_name: 'Lumi',
  suggestions: ['Question A', 42, 'Question B']
});
assert.deepEqual(legacy.suggestions, ['Question A', 'Question B']);
console.log('✓ Tableau historique filtré sur les chaînes');

// 2. Ligne actuelle : objet JSONB avec initial_suggestions + company_info.
// C'est ce que renvoyait le PUT avant normalisation : l'interface recevait un
// objet et plantait sur `.join`.
const stored = normalizeBotSettings({
  id: 1,
  bot_name: 'Lumi',
  suggestions: {
    initial_suggestions: ['Comment ça marche ?'],
    company_info: {
      company_name: 'Luminae',
      company_activity: 'Support client',
      company_description: '',
      brand_vibe: 'Chaleureux',
      custom_instructions: 'Vouvoie toujours.'
    }
  }
});
assert.deepEqual(stored.suggestions, ['Comment ça marche ?']);
assert.equal(stored.company_name, 'Luminae');
assert.equal(stored.company_activity, 'Support client');
assert.equal(stored.brand_vibe, 'Chaleureux');
assert.equal(stored.custom_instructions, 'Vouvoie toujours.');
console.log('✓ Objet JSONB normalisé en tableau + informations d’entreprise');

// 3. Colonnes d'entreprise absentes ou d'un autre type : jamais undefined.
const sparse = normalizeBotSettings({ bot_name: 'Lumi', suggestions: null, company_name: 12 });
assert.deepEqual(sparse.suggestions, []);
assert.equal(sparse.company_name, '');
console.log('✓ Valeurs absentes remplacées par des valeurs sûres');

// 4. Le store conserve les clés inconnues mais écarte les index numériques.
const store = normalizeStore({ 0: 'x', 1: 'y', initial_suggestions: [], rgpd: { enabled: true } });
assert.deepEqual(store, { initial_suggestions: [], rgpd: { enabled: true } });
console.log('✓ Index numériques résiduels supprimés, clés métier conservées');

console.log('✓ Tous les tests de normalisation passent avec succès.');
