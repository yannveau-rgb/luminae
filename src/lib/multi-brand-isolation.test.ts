import assert from 'node:assert/strict';
import { canAgentAccessBrand, canBotUseResource } from './widget-context-pure.ts';
import {
  aggregateBreakdownByKey,
  summarizeWorkflowExecutions,
  type ScopedMetricItem,
  type WorkflowExecRow
} from './support-metrics.ts';

console.log('--- Tests d’isolation & d’agrégation multi-marques / multi-bots ---');

// 1. Isolation & mutualisation dynamique d'articles et workflows (1 bot / N bots / global)
const botA1 = 'bot-a-commercial';
const botA2 = 'bot-a-support';
const botB1 = 'bot-b-principal';
const botB2 = 'bot-b-sav';
const botCNew = 'bot-c-new';

// Cas 1 : Ressource dédiée à 1 seul bot
assert.equal(canBotUseResource('scoped', [botA1], botA1), true);
assert.equal(canBotUseResource('scoped', [botA1], botA2), false);
assert.equal(canBotUseResource('scoped', [botA1], botB1), false);
assert.equal(canBotUseResource('scoped', [botA1], ''), false);

// Cas 2 : Ressource mutualisée entre 2 bots de marques distinctes (ex. Workflow SAV Marque A + SAV Marque B)
const sharedSavBots = [botA2, botB2];
assert.equal(canBotUseResource('scoped', sharedSavBots, botA1), false);
assert.equal(canBotUseResource('scoped', sharedSavBots, botA2), true);
assert.equal(canBotUseResource('scoped', sharedSavBots, botB1), false);
assert.equal(canBotUseResource('scoped', sharedSavBots, botB2), true);

// Simulation mutualisation dynamique sans duplication :
// Un même objet en mémoire (unique ID) reflète immédiatement la mise à jour pour tous les bots associés.
const sharedArticle = {
  id: 'art-cgv',
  scope: 'scoped' as const,
  botIds: [botA1, botA2],
  content: 'Version 1'
};
const resolveForBot = (botId: string) =>
  canBotUseResource(sharedArticle.scope, sharedArticle.botIds, botId) ? sharedArticle.content : null;
assert.equal(resolveForBot(botA1), 'Version 1');
assert.equal(resolveForBot(botA2), 'Version 1');
assert.equal(resolveForBot(botB1), null);
sharedArticle.content = 'Version 2';
assert.equal(resolveForBot(botA1), 'Version 2');
assert.equal(resolveForBot(botA2), 'Version 2');
assert.equal(resolveForBot(botB1), null);

// Cas 3 : Partage global (disponible pour tous les bots, y compris un nouveau bot)
assert.equal(canBotUseResource('global', [], botA1), true);
assert.equal(canBotUseResource('global', [], botB2), true);
assert.equal(canBotUseResource('global', [], botCNew), true);
assert.equal(canBotUseResource('global', [], null), false);
console.log('✓ Portée des ressources (1 bot / multi-bots / global) & mutualisation dynamique');

// 2. Cloisonnement des conseillers par marque (`agent_brands`)
const brandA = 'brand-a';
const brandB = 'brand-b';
const brandC = 'brand-c';

assert.equal(canAgentAccessBrand({ role: 'admin', brand_access_scope: 'restricted' }, [], brandC), true);
assert.equal(canAgentAccessBrand({ role: 'agent', brand_access_scope: 'all' }, [], brandB), true);
assert.equal(canAgentAccessBrand({ role: 'agent', brand_access_scope: 'restricted' }, [brandA, brandB], brandA), true);
assert.equal(canAgentAccessBrand({ role: 'agent', brand_access_scope: 'restricted' }, [brandA, brandB], brandB), true);
assert.equal(canAgentAccessBrand({ role: 'agent', brand_access_scope: 'restricted' }, [brandA, brandB], brandC), false);
assert.equal(canAgentAccessBrand({ role: 'agent', brand_access_scope: 'restricted' }, [], brandA), false);
assert.equal(canAgentAccessBrand({ role: 'admin', brand_access_scope: 'all' }, [], null), false);
console.log('✓ Restrictions d’accès agent par marque (`agent_brands`)');

// 3. Cohérence d'agrégation des statistiques à 3 niveaux (Global === sum(Marques), Marque === sum(Bots))
const sampleMetrics: ScopedMetricItem[] = [
  { id: 'c1', brandId: brandA, botId: botA1, escalatedAt: null, resolvedAt: '2026-11-02T10:00:00Z', messagesCount: 6, workflowTriggers: 2 },
  { id: 'c2', brandId: brandA, botId: botA1, escalatedAt: '2026-11-02T11:00:00Z', resolvedAt: null, messagesCount: 8, workflowTriggers: 1 },
  { id: 'c3', brandId: brandA, botId: botA2, escalatedAt: null, resolvedAt: '2026-11-03T09:00:00Z', messagesCount: 4, workflowTriggers: 3 },
  { id: 'c4', brandId: brandB, botId: botB1, escalatedAt: '2026-11-04T14:00:00Z', resolvedAt: '2026-11-04T15:00:00Z', messagesCount: 10, workflowTriggers: 1 }
];

const globalRows = aggregateBreakdownByKey(sampleMetrics, () => 'global');
assert.equal(globalRows.length, 1);
const g = globalRows[0];

const brandRows = aggregateBreakdownByKey(sampleMetrics, (x) => x.brandId);
assert.equal(brandRows.length, 2);
assert.equal(
  brandRows.reduce((s, r) => s + r.conversations, 0),
  g.conversations
);
assert.equal(
  brandRows.reduce((s, r) => s + r.messages, 0),
  g.messages
);
assert.equal(
  brandRows.reduce((s, r) => s + r.resolved, 0),
  g.resolved
);
assert.equal(
  brandRows.reduce((s, r) => s + r.unresolved, 0),
  g.unresolved
);
assert.equal(
  brandRows.reduce((s, r) => s + r.workflowTriggers, 0),
  g.workflowTriggers
);

const brandARow = brandRows.find((r) => r.key === brandA)!;
const botsInBrandA = aggregateBreakdownByKey(
  sampleMetrics.filter((x) => x.brandId === brandA),
  (x) => x.botId
);
assert.equal(botsInBrandA.length, 2);
assert.equal(
  botsInBrandA.reduce((s, r) => s + r.conversations, 0),
  brandARow.conversations
);
assert.equal(
  botsInBrandA.reduce((s, r) => s + r.messages, 0),
  brandARow.messages
);
assert.equal(brandARow.resolved + brandARow.unresolved, brandARow.conversations);

// 4. Résumé d'exécutions de workflows (sans fuite de marque)
const execs: WorkflowExecRow[] = [
  { workflow_id: 'wf-remb', workflow_name: 'Remboursement', workflow_kind: 'linear', bot_id: botA2, brand_id: brandA, outcome: 'resolved', actions_count: 2, executed_at: '2026-11-02T10:00:00Z' },
  { workflow_id: 'wf-remb', workflow_name: 'Remboursement', workflow_kind: 'linear', bot_id: botB2, brand_id: brandB, outcome: 'error', actions_count: 1, executed_at: '2026-11-03T10:00:00Z' },
  { workflow_id: 'wf-remb', workflow_name: 'Remboursement', workflow_kind: 'linear', bot_id: botB2, brand_id: brandB, outcome: 'replied', actions_count: 1, executed_at: '2026-11-04T10:00:00Z' }
];
const brandAOnly = summarizeWorkflowExecutions(execs.filter((e) => e.brand_id === brandA));
assert.equal(brandAOnly.total, 1);
assert.equal(brandAOnly.byWorkflow[0].successRate, 100);

const brandBOnly = summarizeWorkflowExecutions(execs.filter((e) => e.brand_id === brandB));
assert.equal(brandBOnly.total, 2);
assert.equal(brandBOnly.failed, 1);
assert.equal(brandBOnly.byWorkflow[0].successRate, 50);

console.log('✓ Agrégation statistiques 3 niveaux et exécutions workflows');
console.log('Tous les tests multi-marques & isolation passent avec succès.');
