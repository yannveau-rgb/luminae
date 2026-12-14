import assert from 'node:assert/strict';
import {
  DEFAULT_AI_BUDGET_CONFIG,
  estimateCostEur,
  estimateTokensFromText,
  evaluateAiBudget,
  normalizeAiBudgetConfig
} from './ai-budget-pure.ts';
import { assessIdentifyPayload, formatIdentifyIssue } from './identify-diagnostics-pure.ts';
import { canChainWorkflow, resolveChainedWorkflow } from './workflow-chaining-pure.ts';

console.log('--- Tests Lot 5 (Budget IA, Diagnostics identify, Enchaînement de parcours) ---');

// 1. Plafond de budget IA
{
  const def = normalizeAiBudgetConfig(null);
  assert.equal(def.enabled, false);
  assert.equal(def.monthly_token_limit, DEFAULT_AI_BUDGET_CONFIG.monthly_token_limit);

  const clamped = normalizeAiBudgetConfig({
    enabled: true,
    monthly_token_limit: 100_000,
    alert_threshold_pct: 120,
    fallback_message: '  Plafond atteint.  '
  });
  assert.equal(clamped.enabled, true);
  assert.equal(clamped.alert_threshold_pct, 99, 'Seuil borné à 99%');
  assert.equal(clamped.fallback_message, 'Plafond atteint.');

  const custom = { ...clamped, alert_threshold_pct: 80 };
  assert.equal(evaluateAiBudget(50_000, custom).status, 'ok');
  assert.equal(evaluateAiBudget(80_000, custom).status, 'warning');
  assert.equal(evaluateAiBudget(100_000, custom).status, 'exceeded');
  assert.equal(evaluateAiBudget(120_000, custom).status, 'exceeded');
  assert.equal(evaluateAiBudget(999_999, { ...custom, enabled: false }).status, 'ok');

  assert.equal(estimateTokensFromText('Bonjour'), 2);
  assert.equal(estimateTokensFromText(''), 0);
  assert.ok(estimateCostEur('mistral-small-latest', 1000, 1000) > 0);
}

// 2. Diagnostics identify()
{
  const ok = assessIdentifyPayload(
    { name: 'Alice Dupont', email: 'alice@exemple.fr', external_id: 'usr_42', metadata: { plan: 'pro' } },
    { name: 'Alice Dupont', email: 'alice@exemple.fr', externalId: 'usr_42' }
  );
  assert.equal(ok.status, 'ok');
  assert.equal(ok.issues.length, 0);

  const placeholderName = assessIdentifyPayload(
    { name: 'undefined undefined', email: 'jean@exemple.fr' },
    { name: '', email: 'jean@exemple.fr', externalId: '' }
  );
  assert.equal(placeholderName.status, 'incomplete');
  assert.ok(placeholderName.issues.includes('name_placeholder'));

  const noId = assessIdentifyPayload({ name: 'null' }, { name: '', email: '', externalId: '' });
  assert.equal(noId.status, 'incomplete');
  assert.ok(noId.issues.includes('no_identifier'));

  const badEmail = assessIdentifyPayload(
    { email: 'pas-un-email', metadata: { dossier: undefined } },
    { name: '', email: 'pas-un-email', externalId: '' }
  );
  assert.equal(badEmail.status, 'incomplete');
  assert.ok(badEmail.issues.includes('invalid_email'));
  assert.ok(badEmail.issues.includes('metadata_placeholders'));
  assert.ok(formatIdentifyIssue('name_placeholder').includes('JS non initialisée'));
}

// 3. Garde anti-boucle et résolution d'enchaînement de parcours
{
  const visited = new Set<string>(['wf_a']);
  assert.equal(canChainWorkflow(visited, 'wf_a'), false, 'Auto-boucle bloquée');
  assert.equal(canChainWorkflow(visited, 'wf_b'), true, 'Cible nouvelle autorisée');

  visited.add('wf_b');
  assert.equal(canChainWorkflow(visited, 'wf_c'), true, 'Profondeur 3 autorisée');
  visited.add('wf_c');
  assert.equal(canChainWorkflow(visited, 'wf_d'), false, 'Profondeur > 3 bloquée');

  const rows = [
    { id: 'wf_1', name: 'Onboarding Client' },
    { id: 'wf_2', name: 'Support Technique' }
  ];
  assert.equal(resolveChainedWorkflow(rows, 'wf_1')?.id, 'wf_1');
  assert.equal(resolveChainedWorkflow(rows, '  support technique ')?.id, 'wf_2');
  assert.equal(resolveChainedWorkflow(rows, 'inconnu'), null);
}

console.log('✓ Tous les tests Lot 5 passent avec succès');
