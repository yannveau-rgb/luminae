import assert from 'node:assert/strict';
import { isSensitiveField, maskSensitiveText, sanitizeNormalizedCoords } from './cobrowse.ts';

console.log('--- Test Sécurité & RGPD Co-browsing (cobrowse.ts) ---');

// 1. Détection des champs sensibles
assert.equal(isSensitiveField('password'), true);
assert.equal(isSensitiveField('user_password_confirmation'), true);
assert.equal(isSensitiveField('card_number'), true);
assert.equal(isSensitiveField('cvv'), true);
assert.equal(isSensitiveField('credit-card-exp'), true);
assert.equal(isSensitiveField('iban_input'), true);
assert.equal(isSensitiveField('tokenSecret'), true);
assert.equal(isSensitiveField('search_query'), false);
assert.equal(isSensitiveField('user_email'), false);
assert.equal(isSensitiveField(''), false);
console.log('✓ Détection des champs sensibles validée');

// 2. Masquage des données sensibles
const cardText = 'Voici mon numéro 4532 1234 5678 9010 pour payer';
const maskedCard = maskSensitiveText(cardText);
assert.ok(!maskedCard.includes('4532 1234 5678 9010'), 'Le numéro de CB doit être masqué');
assert.ok(maskedCard.includes('•••• •••• •••• ••••'), 'Le motif de substitution doit être présent');

const ibanText = 'Mon virement vers FR7630006000011234567890189 svp';
const maskedIban = maskSensitiveText(ibanText);
assert.ok(!maskedIban.includes('FR7630006000011234567890189'), 'Le numéro IBAN doit être masqué');

console.log('✓ Masquage des données sensibles validé');

// 3. Normalisation des coordonnées de pointage
assert.deepEqual(sanitizeNormalizedCoords(50, 50), { x: 50, y: 50 });
assert.deepEqual(sanitizeNormalizedCoords(-10, 150), { x: 0, y: 100 });
assert.deepEqual(sanitizeNormalizedCoords(12.3456, 98.7654), { x: 12.35, y: 98.77 });
// @ts-expect-error test cas invalides
assert.deepEqual(sanitizeNormalizedCoords(NaN, undefined), { x: 50, y: 50 });
console.log('✓ Normalisation des coordonnées de pointage validée');

// 4. Anonymisation du nom de famille des conseillers
import { formatAgentPublicName, sanitizeElementsSummary } from './cobrowse.ts';
assert.equal(formatAgentPublicName('Camille Martin'), 'Camille M.');
assert.equal(formatAgentPublicName('Marie-Claire Dupont'), 'Marie-Claire D.');
assert.equal(formatAgentPublicName('Camille'), 'Camille');
assert.equal(formatAgentPublicName(''), 'Votre conseiller');
assert.equal(formatAgentPublicName(null), 'Votre conseiller');
console.log('✓ Anonymisation du nom de famille validée (prénom + initiale uniquement)');

// 5. Assainissement du résumé DOM Wireframe « Zero-Iframe »
const summary = sanitizeElementsSummary([
  { tag: 'h1', kind: 'heading', text: 'Validation du panier', top: 24, left: 40, width: 320, height: 36 },
  { tag: 'input', kind: 'input', id: 'card_number_field', text: '4532 1234 5678 9010', top: 120, left: 40, width: 260, height: 40 },
  { tag: 'button', kind: 'button', text: 'Payer la commande', top: 200, left: 40, width: 180, height: 42 }
]);
assert.equal(summary.length, 3);
assert.equal(summary[0].kind, 'heading');
assert.equal(summary[1].kind, 'masked', 'Un champ dont l’ID contient card_number doit passer en kind=masked');
assert.equal(summary[1].text, '🔒 Champ masqué (RGPD)');
assert.equal(summary[2].kind, 'button');
console.log('✓ Assainissement du miroir DOM Zero-Iframe validé');

console.log('Tous les tests de co-navigation RGPD passent avec succès.');

