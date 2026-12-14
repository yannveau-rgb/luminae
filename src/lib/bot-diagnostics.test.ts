import assert from 'node:assert';
import {
  BOT_ACTION_DIAGNOSTIC,
  BOT_ACTION_MEDIA_TEST,
  BOT_ACTION_SPEED_TEST,
  BOT_ESCALATE,
  detectDiagnosticOpportunity,
  extractBotActions,
  sanitizeStreamingBotText
} from './ai-prompts.ts';
import { extractDiagnosticReceipts } from './diagnostic-receipts.ts';

function testExtractBotActions() {
  const res = extractBotActions(
    `Je lance un test rapide de votre connexion. ${BOT_ACTION_SPEED_TEST}`
  );
  assert.strictEqual(res.cleanText, 'Je lance un test rapide de votre connexion.');
  assert.deepStrictEqual(res.diagnostics, ['speed_test']);
  assert.strictEqual(res.escalate, false);

  const multi = extractBotActions(
    `Votre micro semble bloqué.\n${BOT_ACTION_MEDIA_TEST} ${BOT_ESCALATE}`
  );
  assert.strictEqual(multi.cleanText, 'Votre micro semble bloqué.');
  assert.deepStrictEqual(multi.diagnostics, ['media_test']);
  assert.strictEqual(multi.escalate, true);

  const tech = extractBotActions(`Acceptez le diagnostic ci-dessous. ${BOT_ACTION_DIAGNOSTIC}`);
  assert.deepStrictEqual(tech.diagnostics, ['technical_diagnostic']);
  assert.strictEqual(tech.cleanText, 'Acceptez le diagnostic ci-dessous.');
  console.log('ok     extractBotActions');
}

function testSanitizeStreamingBotText() {
  assert.strictEqual(
    sanitizeStreamingBotText('Je lance le test [[ACT'),
    'Je lance le test'
  );
  assert.strictEqual(
    sanitizeStreamingBotText(`Je lance le test ${BOT_ACTION_SPEED_TEST}`),
    'Je lance le test'
  );
  assert.strictEqual(sanitizeStreamingBotText('[['), '');
  assert.strictEqual(sanitizeStreamingBotText('['), '');
  console.log('ok     sanitizeStreamingBotText');
}

function testDetectDiagnosticOpportunity() {
  assert.strictEqual(
    detectDiagnosticOpportunity('Ma connexion internet est très lente et la visio coupe', []),
    'speed_test'
  );
  assert.strictEqual(
    detectDiagnosticOpportunity('Le conseiller ne m’entend pas, mon microphone est muet', []),
    'media_test'
  );
  assert.strictEqual(
    detectDiagnosticOpportunity('J’ai une page blanche avec une erreur console sur votre site', []),
    'technical_diagnostic'
  );
  // Ne relance pas un diagnostic déjà effectué dans la conversation
  assert.strictEqual(
    detectDiagnosticOpportunity('Ma connexion internet est lente', [
      'Rapport Test de débit internet :\n• Qualité audio/visio : Fibre · Excellente'
    ]),
    null
  );
  assert.strictEqual(
    detectDiagnosticOpportunity('Quels sont vos horaires d’ouverture ?', []),
    null
  );
  console.log('ok     detectDiagnosticOpportunity');
}

function testExtractDiagnosticReceipts() {
  const onlyReceipts = extractDiagnosticReceipts({
    _receipts: { delivered_at: '2026-12-11T16:00:00Z', read_at: '2026-12-11T16:01:00Z' }
  });
  assert.strictEqual(onlyReceipts.diagnostic, null);
  assert.strictEqual(onlyReceipts.receipts.delivered_at, '2026-12-11T16:00:00Z');
  assert.strictEqual(onlyReceipts.receipts.read_at, '2026-12-11T16:01:00Z');

  const mixed = extractDiagnosticReceipts({
    screen: '1920x1080',
    console_errors: [],
    _receipts: { delivered_at: '2026-12-11T16:00:00Z' }
  });
  assert.deepStrictEqual(mixed.diagnostic, { screen: '1920x1080', console_errors: [] });
  assert.strictEqual(mixed.receipts.delivered_at, '2026-12-11T16:00:00Z');
  assert.strictEqual(mixed.receipts.read_at, null);
  console.log('ok     extractDiagnosticReceipts');
}

testExtractBotActions();
testSanitizeStreamingBotText();
testDetectDiagnosticOpportunity();
testExtractDiagnosticReceipts();
