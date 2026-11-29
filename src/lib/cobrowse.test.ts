import assert from 'node:assert/strict';
import { isPublicHttpsUrl, isSensitiveAutocomplete, isSensitiveField, maskSensitiveText, sanitizeNormalizedCoords } from './cobrowse.ts';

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
// Motifs français et attributs autocomplete
for (const label of ['Numéro de carte bancaire', 'Cryptogramme visuel', 'Code de sécurité', 'CVV', 'Date d’expiration', 'Mot de passe', 'mdp', 'IBAN', 'RIB', 'Code PIN', 'Numéro de sécurité sociale', 'cc-number', 'current-password', 'new-password', 'one-time-code', 'Téléphone', 'Tel']) {
  assert.equal(isSensitiveField(label), true, label);
}
// Sur-masquage corrigé : les sigles courts ne comptent que comme mots entiers
for (const label of ['Exporter', 'Hôtel', 'Pinterest', 'Exposition', 'Telecharger']) {
  assert.equal(isSensitiveField(label), false, label);
}
assert.equal(isSensitiveAutocomplete('cc-exp'), true);
assert.equal(isSensitiveAutocomplete('one-time-code'), true);
assert.equal(isSensitiveAutocomplete('email'), false);
for (const ok of ['https://www.exemple.fr/page?x=1']) assert.equal(isPublicHttpsUrl(ok), true, ok);
for (const ko of ['http://exemple.fr', 'https://localhost/a', 'https://127.0.0.1/', 'https://192.168.1.5/', 'https://[::1]/', 'https://monnas/', 'https://app.local/', 'javascript:alert(1)', 'https://u:p@exemple.fr/']) {
  assert.equal(isPublicHttpsUrl(ko), false, ko);
}
console.log('✓ Détection des champs sensibles validée');

// 2. Masquage des données sensibles
const cardText = 'Voici mon numéro 4532 1234 5678 9010 pour payer';
const maskedCard = maskSensitiveText(cardText);
assert.ok(!maskedCard.includes('4532 1234 5678 9010'), 'Le numéro de CB doit être masqué');
assert.ok(maskedCard.includes('•••• •••• •••• ••••'), 'Le motif de substitution doit être présent');

const ibanText = 'Mon virement vers FR7630006000011234567890189 svp';
const maskedIban = maskSensitiveText(ibanText);
assert.ok(!maskedIban.includes('FR7630006000011234567890189'), 'Le numéro IBAN doit être masqué');

const spacedIban = maskSensitiveText('IBAN : FR76 3000 6000 0112 3456 7890 189 merci');
assert.ok(!/3000|7890/.test(spacedIban), 'IBAN avec espaces masqué');
assert.equal(maskSensitiveText('Livraison en 3 jours'), 'Livraison en 3 jours');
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

