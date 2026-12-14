import assert from 'node:assert/strict';
import { cleanIdentityString, interpolateProfileText, sanitizeCustomMetadata } from './profiles.ts';

console.log('--- Test Identité & Interpolation (profiles) ---');

// 1. Placeholders JS rejetés par cleanIdentityString
assert.equal(cleanIdentityString('undefined', 60), '');
assert.equal(cleanIdentityString('null', 60), '');
assert.equal(cleanIdentityString('undefined undefined', 60, { stripUndefinedTokens: true }), '');
assert.equal(cleanIdentityString('null - undefined', 60), '');
assert.equal(cleanIdentityString('NaN', 60), '');
assert.equal(cleanIdentityString('[object Object]', 60), '');

// 2. Nettoyage partiel sur le nom affiché & conservation des noms valides
assert.equal(cleanIdentityString('Marie undefined', 60, { stripUndefinedTokens: true }), 'Marie');
assert.equal(cleanIdentityString('Jean Dupont', 60, { stripUndefinedTokens: true }), 'Jean Dupont');
assert.equal(cleanIdentityString('  Alice\x00 Martin  ', 60, { stripUndefinedTokens: true }), 'Alice Martin');

// 3. sanitizeCustomMetadata filtre les placeholders
const meta = sanitizeCustomMetadata({
  plateforme: 'Lille',
  code: 'undefined',
  nom_complet: 'undefined undefined',
  vide: 'null',
  tentatives: 2,
  verifie: true
});
assert.deepEqual(meta, {
  plateforme: 'Lille',
  tentatives: 2,
  verifie: true
});

// 4. interpolateProfileText remplace les variables et préserve les sauts de ligne
const workflowText = interpolateProfileText(
  'Bonjour {{nom}},\n\nPlateforme : {{plateforme}} (OS : {{os}}).\n• Continuer\n• Contacter un conseiller',
  {
    name: 'Camille',
    metadata: { plateforme: 'Lille' },
    deviceContext: { os: 'Windows' }
  }
);
assert.equal(
  workflowText,
  'Bonjour Camille,\n\nPlateforme : Lille (OS : Windows).\n• Continuer\n• Contacter un conseiller'
);

// 5. Variable absente sans casser les sauts de ligne
const missingVar = interpolateProfileText('Bonjour {{nom}},\nBienvenue sur {{os}}.', {
  name: null,
  deviceContext: { os: 'macOS' }
});
assert.equal(missingVar, 'Bonjour,\nBienvenue sur macOS.');

console.log('✓ Tous les tests identity-and-interpolation passent avec succès');
