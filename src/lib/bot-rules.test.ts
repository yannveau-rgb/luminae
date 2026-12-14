import assert from 'node:assert/strict';
import {
  lexicalIntentMatches,
  matchDeterministicConditions,
  selectWinningRule,
  type BotRuleRow
} from './bot-rules-pure.ts';

console.log('--- Tests Liste Unique de Règles « Quand -> Alors » (bot-rules) ---');

const rules: BotRuleRow[] = [
  {
    id: 'r-disabled',
    bot_id: 'bot-1',
    position: 5,
    name: 'Désactivée',
    enabled: false,
    conditions: { profiles: ['gestionnaire'] },
    action: { type: 'reply_fixed', message: 'Ignorée' },
    instructions: ''
  },
  {
    id: 'r-manager',
    bot_id: 'bot-1',
    position: 10,
    name: 'Gestionnaires en direct',
    enabled: true,
    conditions: { profiles: ['gestionnaire', 'tuteur_externe'] },
    action: { type: 'transfer_human', priority: 'urgent' },
    instructions: ''
  },
  {
    id: 'r-lille-mail',
    bot_id: 'bot-1',
    position: 20,
    name: 'Mail non reçu Lille',
    enabled: true,
    conditions: {
      metadata: [{ key: 'Plateforme', op: 'eq', value: 'Lille' }],
      intent: "Je n'ai pas reçu le mail"
    },
    action: { type: 'launch_workflow', workflow_id: 'wf-lille' },
    instructions: ''
  },
  {
    id: 'r-offline-chrome',
    bot_id: 'bot-1',
    position: 30,
    name: 'Hors horaires Chrome',
    enabled: true,
    conditions: {
      browsers: ['Chrome'],
      hours: 'offline',
      url_contains: '/examen'
    },
    action: { type: 'reply_rag', collection_ids: ['col-tech'] },
    instructions: 'Rester très bref.'
  }
];

// 1. Ordre de priorité de haut en bas (règle désactivée ignorée, règle 1 Gestionnaire gagne)
const winMgr = selectWinningRule(rules, {
  message: "Je n'ai pas reçu le mail",
  profile: 'GESTIONNAIRE',
  metadata: { plateforme: 'LILLE' }
});
assert.equal(winMgr?.rule.id, 'r-manager');

// 2. Liste libre de profils (ex. tuteur_externe) insensible à la casse
const winFreeProf = selectWinningRule(rules, {
  message: 'Bonjour',
  profile: 'Tuteur_Externe'
});
assert.equal(winFreeProf?.rule.id, 'r-manager');

// 3. Conditions métadonnées insensibles à la casse et aux accents + intention
assert.equal(lexicalIntentMatches("Bonjour, je n'ai pas recu mon mail d'activation", "Je n'ai pas reçu le mail"), true);

const winLilleNoIntent = selectWinningRule(
  rules,
  {
    message: "Je n'ai pas reçu le mail",
    profile: 'candidat',
    metadata: { PLATEFORME: 'lillé' }
  },
  new Set()
);
assert.equal(winLilleNoIntent, null, 'Règle avec intention ignorée si son ID n’est pas dans intentMatchIds');

const winLilleMatched = selectWinningRule(
  rules,
  {
    message: "Je n'ai pas reçu le mail",
    profile: 'candidat',
    metadata: { plateforme: 'LILLE' }
  },
  new Set(['r-lille-mail'])
);
assert.equal(winLilleMatched?.rule.id, 'r-lille-mail');

// 4. Opérateurs metadata neq, contains, exists
assert.equal(
  matchDeterministicConditions(
    {
      metadata: [
        { key: 'etablissement', op: 'contains', value: 'Université' },
        { key: 'session', op: 'exists' },
        { key: 'statut', op: 'neq', value: 'archive' }
      ]
    },
    {
      message: 'test',
      metadata: { Etablissement: 'Universite de Lille', Session: '2026', Statut: 'actif' }
    }
  ).matched,
  true
);

// 5. Horaires + navigateur + URL
const winOffline = selectWinningRule(rules, {
  message: 'Mon micro bug',
  profile: 'candidat',
  browser: 'Google Chrome 130',
  pageUrl: 'https://app.exemple.fr/Examen/salle',
  isOffline: true
});
assert.equal(winOffline?.rule.id, 'r-offline-chrome');

console.log('✓ Tous les tests bot-rules passent avec succès');
