import assert from 'node:assert/strict';
import {
  agentPerformance,
  aggregateBreakdownByKey,
  averageDuration,
  calendarWindows,
  compare,
  dailySeries,
  firstResponseDurations,
  parisDay,
  parseCsat,
  resolutionDurations,
  summarizeBotVotes,
  startOfParisDay,
  summarizeCsat,
  summarizeWorkflowExecutions,
  unansweredEscalations,
  withoutHumanCount,
  type AgentMsgRow,
  type ConvRow,
  type ScopedMetricItem,
  type WorkflowExecRow
} from './support-metrics.ts';

console.log('--- Test indicateurs de pilotage (support-metrics) ---');

const H = 3600000;
// Du 1er au 7 novembre inclus, minuit à Paris (UTC+1 en novembre).
const w = { from: new Date('2026-10-31T23:00:00Z'), to: new Date('2026-11-07T23:00:00Z') };
const at = (iso: string) => new Date(iso).toISOString();

// 1. CSAT : lecture stricte, commentaire ignoré, aucune valeur par défaut.
assert.equal(parseCsat('csat:5'), 5);
assert.equal(parseCsat('csat:2:trop lent'), 2);
assert.equal(parseCsat('csat:0'), null);
assert.equal(parseCsat('csat:6'), null);
assert.equal(parseCsat('csat:45'), null);
assert.equal(parseCsat('up'), null);
assert.deepEqual(summarizeCsat([]), { count: 0, average: null, satisfiedRate: null });
assert.deepEqual(summarizeCsat(['csat:5', 'csat:4', 'csat:1', 'up', 'down']), {
  count: 3,
  average: 3.3,
  satisfiedRate: 67
});
console.log('✓ CSAT : notes 1-5 seulement, pas de 96 % par défaut');

// 2. Votes du bot distincts de la CSAT.
assert.deepEqual(summarizeBotVotes(['up', 'up', 'down', 'csat:5']), { up: 2, down: 1, positiveRate: 67 });
assert.deepEqual(summarizeBotVotes([]), { up: 0, down: 0, positiveRate: null });
console.log('✓ Votes 👍/👎 du bot séparés de la satisfaction');

const convs: ConvRow[] = [
  // Escaladée le 2 à 10 h, première réponse humaine à 10 h 30, résolue le 3.
  {
    id: 'a',
    created_at: at('2026-11-02T09:00:00Z'),
    escalated_at: at('2026-11-02T10:00:00Z'),
    resolved_at: at('2026-11-03T09:00:00Z'),
    assigned_agent_id: 'ag1',
    status: 'resolved'
  },
  // Restée avec le bot, sans aucun humain.
  { id: 'b', created_at: at('2026-11-04T12:00:00Z'), escalated_at: null, resolved_at: null, assigned_agent_id: null, status: 'bot' },
  // Prise en main directement (pas d'escalade) : pas de délai de 1re réponse.
  { id: 'c', created_at: at('2026-11-05T08:00:00Z'), escalated_at: null, resolved_at: null, assigned_agent_id: 'ag1', status: 'assigned' },
  // Hors fenêtre (période précédente).
  { id: 'd', created_at: at('2026-10-20T08:00:00Z'), escalated_at: null, resolved_at: null, assigned_agent_id: null, status: 'bot' }
];
const msgs: AgentMsgRow[] = [
  // Message AVANT l'escalade : ne compte pas comme réponse à la demande d'humain.
  { conversation_id: 'a', agent_id: 'ag1', created_at: at('2026-11-02T09:30:00Z') },
  { conversation_id: 'a', agent_id: 'ag1', created_at: at('2026-11-02T10:30:00Z') },
  { conversation_id: 'a', agent_id: 'ag1', created_at: at('2026-11-02T11:00:00Z') },
  { conversation_id: 'c', agent_id: 'ag1', created_at: at('2026-11-05T08:05:00Z') }
];

// 3. Première réponse mesurée depuis l'escalade uniquement.
const fr = firstResponseDurations(convs, msgs, w);
assert.equal(fr.length, 1);
assert.equal(fr[0].ms, 0.5 * H);
assert.deepEqual(averageDuration(fr), { averageMs: 0.5 * H, n: 1 });
assert.deepEqual(averageDuration([]), { averageMs: null, n: 0 });
console.log('✓ 1re réponse : depuis l’escalade, conversation prise sans escalade exclue');

// 4. Résolution : de l'ouverture à la résolution, dans la fenêtre.
const rd = resolutionDurations(convs, w);
assert.equal(rd.length, 1);
assert.equal(rd[0].ms, 24 * H);
console.log('✓ Délai de résolution');

// 5. « Sans intervention humaine » : ni escalade, ni assigné, ni message d'agent.
assert.deepEqual(withoutHumanCount(convs, msgs, w), { count: 1, total: 3, rate: 33 });
assert.deepEqual(withoutHumanCount([], [], w), { count: 0, total: 0, rate: null });
console.log('✓ Sans intervention humaine ≠ résolue, aucun 100 % sans volume');

// 6. Comparaisons : pas de pourcentage sur une petite base.
assert.deepEqual(compare(3, 1), { current: 3, previous: 1, diff: 2, percent: null, comparable: true });
assert.deepEqual(compare(5, 0), { current: 5, previous: 0, diff: 5, percent: null, comparable: false });
assert.equal(compare(30, 20).percent, 50);
console.log('✓ Écarts : « +2 » sur petite base, rien sans période précédente');

// 7. Série quotidienne : un point par jour à Paris, jours vides inclus.
const days = dailySeries(convs, w);
assert.equal(days.length, 7);
assert.equal(days[0].date, '2026-11-01');
assert.equal(days.at(-1)?.date, '2026-11-07');
assert.equal(days.find((d) => d.date === '2026-11-02')?.incoming, 1);
assert.equal(days.find((d) => d.date === '2026-11-03')?.resolved, 1);
assert.equal(days.reduce((a, d) => a + d.incoming, 0), 3);
// 23 h 30 UTC le 31 mars = 1er avril à Paris (heure d'été).
assert.equal(parisDay('2026-03-31T23:30:00Z'), '2026-04-01');
// Passage à l'heure d'été (29 mars 2026, jour de 23 h) : aucun jour sauté.
const spring = dailySeries([], { from: new Date('2026-03-27T23:30:00Z'), to: new Date('2026-04-01T23:30:00Z') });
assert.deepEqual(
  spring.map((d) => d.date),
  ['2026-03-28', '2026-03-29', '2026-03-30', '2026-03-31', '2026-04-01', '2026-04-02']
);
console.log('✓ Série quotidienne en heure de Paris, changement d’heure compris');

// 8. Conseillers : une seule ligne quand l'équipe compte une personne.
const perf = agentPerformance([{ id: 'ag1', full_name: 'Yann', email: 'y@x.fr' }], msgs, convs, fr, w);
assert.equal(perf.length, 1);
assert.deepEqual(
  { replies: perf[0].replies, conversations: perf[0].conversations, resolved: perf[0].resolved, n: perf[0].firstResponse.n },
  { replies: 4, conversations: 2, resolved: 1, n: 1 }
);
console.log('✓ Performance par conseiller');

// 9. Escalades sans réponse : le délai moyen ne peut plus masquer l'abandon.
const unanswered: ConvRow[] = [
  ...convs,
  { id: 'e', created_at: at('2026-11-06T08:00:00Z'), escalated_at: at('2026-11-06T08:10:00Z'), resolved_at: null, assigned_agent_id: null, status: 'waiting' },
  // Répondue AVANT l'escalade seulement : toujours sans réponse à la demande.
  { id: 'f', created_at: at('2026-11-06T09:00:00Z'), escalated_at: at('2026-11-06T10:00:00Z'), resolved_at: null, assigned_agent_id: 'ag1', status: 'assigned' }
];
const msgsF = [...msgs, { conversation_id: 'f', agent_id: 'ag1', created_at: at('2026-11-06T09:30:00Z') }];
assert.equal(unansweredEscalations(unanswered, msgsF, w), 2);
assert.equal(firstResponseDurations(unanswered, msgsF, w).length, 1);
console.log('✓ Escalades restées sans réponse comptées à part');

// 10. Fenêtres calendaires : N jours pile, aujourd'hui compris, minuit à Paris.
assert.equal(startOfParisDay(new Date('2026-11-15T10:00:00Z')).toISOString(), '2026-11-14T23:00:00.000Z');
assert.equal(startOfParisDay(new Date('2026-07-01T10:00:00Z')).toISOString(), '2026-06-30T22:00:00.000Z');
// Jour du passage à l'heure d'été : minuit était encore en UTC+1.
assert.equal(startOfParisDay(new Date('2026-03-29T12:00:00Z')).toISOString(), '2026-03-28T23:00:00.000Z');
for (const n of [7, 30, 90]) {
  const now = new Date('2026-11-15T14:37:00Z');
  const { current, previous } = calendarWindows(n, now);
  assert.equal(dailySeries([], current).length, n, `${n} jours → ${n} points`);
  assert.equal(dailySeries([], { from: previous.from, to: new Date(previous.to.getTime()) }).length, n);
  assert.equal(previous.to.getTime(), current.from.getTime());
}
// Une fenêtre qui enjambe le changement d'heure d'octobre garde 7 points.
assert.equal(dailySeries([], calendarWindows(7, new Date('2026-10-28T09:00:00Z')).current).length, 7);
console.log('✓ « N derniers jours » = N jours calendaires, changement d’heure compris');

// 11. Performance des workflows & agrégation additive multi-marques / multi-bots.
const execs: WorkflowExecRow[] = [
  { workflow_id: 'wf1', workflow_name: 'Remboursement', workflow_kind: 'linear', bot_id: 'b1', brand_id: 'm1', outcome: 'resolved', actions_count: 2, executed_at: at('2026-11-02T10:00:00Z') },
  { workflow_id: 'wf1', workflow_name: 'Remboursement', workflow_kind: 'linear', bot_id: 'b2', brand_id: 'm2', outcome: 'error', actions_count: 1, executed_at: at('2026-11-03T11:00:00Z') },
  { workflow_id: 'wf2', workflow_name: 'Triage SAV', workflow_kind: 'visual', bot_id: 'b1', brand_id: 'm1', outcome: 'escalated', actions_count: 3, executed_at: at('2026-11-04T12:00:00Z') }
];
const wfSummary = summarizeWorkflowExecutions(execs, w);
assert.equal(wfSummary.total, 3);
assert.equal(wfSummary.succeeded, 2);
assert.equal(wfSummary.failed, 1);
assert.equal(wfSummary.byWorkflow.length, 2);
assert.equal(wfSummary.byWorkflow[0].successRate, 50);

const items: ScopedMetricItem[] = [
  { id: 'c1', brandId: 'm1', botId: 'b1', escalatedAt: null, resolvedAt: at('2026-11-02T12:00:00Z'), messagesCount: 6, workflowTriggers: 2 },
  { id: 'c2', brandId: 'm1', botId: 'b1b', escalatedAt: at('2026-11-03T10:00:00Z'), resolvedAt: null, messagesCount: 4, workflowTriggers: 0 },
  { id: 'c3', brandId: 'm2', botId: 'b2', escalatedAt: null, resolvedAt: at('2026-11-04T10:00:00Z'), messagesCount: 5, workflowTriggers: 1 }
];
const byBrand = aggregateBreakdownByKey(items, (x) => x.brandId);
const totalFromBrands = byBrand.reduce((s, r) => s + r.conversations, 0);
assert.equal(totalFromBrands, 3);
const m1Bots = aggregateBreakdownByKey(items.filter((x) => x.brandId === 'm1'), (x) => x.botId);
assert.equal(m1Bots.reduce((s, r) => s + r.messages, 0), byBrand.find((r) => r.key === 'm1')?.messages);
console.log('✓ Workflows et agrégation additive 3 niveaux');

console.log('Tous les tests d’indicateurs passent avec succès.');
