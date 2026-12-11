import assert from 'node:assert/strict';
import {
  buildCannedCsvTemplate,
  convertCompetitorVariables,
  exportCannedToCsv,
  normalizeShortcode,
  parseCannedFile
} from './canned-import.ts';

console.log('--- Tests d’import/export des réponses rapides (canned-import) ---');

// 1. Normalisation de raccourcis
assert.equal(normalizeShortcode('/Bonjour Équipe !', 'Fallback'), 'bonjour_equipe');
assert.equal(normalizeShortcode('', 'Remboursement CB (14j)'), 'remboursement_cb_14j');

// 2. Conversion des variables concurrentes (Crisp, Zendesk, Intercom, Freshdesk)
assert.equal(
  convertCompetitorVariables('Bonjour {{first_name}}, je suis {{agent.name}}.'),
  'Bonjour {{contact}}, je suis {{agent}}.'
);
assert.equal(
  convertCompetitorVariables('Bonjour {{ticket.requester.first_name | fallback:"Client"}}, {{current_user.first_name}}'),
  'Bonjour {{contact}}, {{agent}}'
);

// 3. CSV point-virgule avec BOM UTF-8, cellules multi-lignes et déduplication
const csvInput =
  '\uFEFFtitre;raccourci;dossier;contenu\r\n' +
  '"Accueil";bonjour;Général;"Bonjour {{customer.first_name}},\r\nBienvenue !"\r\n' +
  '"Accueil 2";bonjour;Général;"Autre message"\r\n';
const csvParsed = parseCannedFile(csvInput, 'export-crisp.csv');
assert.equal(csvParsed.detectedFormat, 'csv');
assert.equal(csvParsed.items.length, 2);
assert.equal(csvParsed.items[0].shortcode, 'bonjour');
assert.equal(csvParsed.items[1].shortcode, 'bonjour_2');
assert.match(csvParsed.items[0].content, /\{\{contact\}\}/);
assert.match(csvParsed.items[0].content, /<br>/);

// 4. JSON Zendesk Macros
const zendeskJson = JSON.stringify({
  macros: [
    {
      title: 'Réinitialiser le mot de passe',
      actions: [{ field: 'comment_value_html', value: '<p>Bonjour {{visitor_name}}, cliquez sur Mot de passe oublié.</p>' }],
      segments: ['Compte']
    }
  ]
});
const jsonParsed = parseCannedFile(zendeskJson, 'zendesk-macros.json');
assert.equal(jsonParsed.detectedFormat, 'json');
assert.equal(jsonParsed.items.length, 1);
assert.equal(jsonParsed.items[0].folder, 'Compte');
assert.equal(jsonParsed.items[0].shortcode, 'reinitialiser_le_mot_de_passe');
assert.match(jsonParsed.items[0].content, /\{\{contact\}\}/);

// 5. Markdown
const mdInput = `## Retard livraison\n/retard\nDossier: Logistique\n\nBonjour {{first_name}}, votre colis arrive demain.`;
const mdParsed = parseCannedFile(mdInput, 'reponses.md');
assert.equal(mdParsed.detectedFormat, 'markdown');
assert.equal(mdParsed.items.length, 1);
assert.equal(mdParsed.items[0].shortcode, 'retard');
assert.equal(mdParsed.items[0].folder, 'Logistique');

// 6. Export CSV + modèle round-trip
const tpl = buildCannedCsvTemplate();
const tplParsed = parseCannedFile(tpl, 'modele.csv', { convertVars: false });
assert.equal(tplParsed.items.length, 3);

const exported = exportCannedToCsv([
  { title: 'Test', shortcode: 'test', folder: 'Général', content: '<p>Salut {{contact}}</p>', visibility: 'shared' }
]);
assert.match(exported, /Test;test;Général;partagee/);

console.log('✓ Tous les tests canned-import passent avec succès.');
