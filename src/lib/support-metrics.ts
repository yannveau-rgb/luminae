/**
 * Définitions uniques des indicateurs de pilotage du support.
 *
 * Toutes les formules vivent ici, sans accès à la base : la route, le briefing
 * IA et les tests partagent ainsi les mêmes définitions, et deux écrans ne
 * peuvent plus afficher deux chiffres différents pour la même notion.
 *
 * Règles tenues partout :
 *  - aucune valeur par défaut flatteuse : sans donnée, on renvoie `null` et
 *    l'interface affiche « — » ;
 *  - chaque moyenne est accompagnée de son effectif `n` ;
 *  - « sans intervention humaine » ne veut pas dire « résolu » (une
 *    conversation abandonnée auprès du bot n'est pas un succès).
 */

/* ── Types de lignes (sous-ensembles des tables) ───────────────────────────── */

export interface ConvRow {
  id: string;
  created_at: string;
  escalated_at: string | null;
  resolved_at: string | null;
  assigned_agent_id: string | null;
  status: string;
}

/** Message d'un conseiller visible du visiteur (`sender = 'agent'`,
 *  `internal_note = false`, `deleted_at is null`) : filtres posés par la requête. */
export interface AgentMsgRow {
  conversation_id: string;
  agent_id: string | null;
  created_at: string;
}

export interface Window {
  from: Date;
  to: Date;
}

const inWindow = (iso: string | null, w: Window) => {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return t >= w.from.getTime() && t < w.to.getTime();
};

/* ── Satisfaction (CSAT) et votes sur les réponses du bot ─────────────────── */

/**
 * Note CSAT stockée sous la forme `csat:N` ou `csat:N:commentaire`
 * (voir `api/widget/csat`). Lecture stricte de 1 à 5 : toute autre valeur est
 * ignorée plutôt que mal interprétée. Le commentaire n'est jamais renvoyé.
 */
export function parseCsat(value: string | null | undefined): number | null {
  const m = /^csat:([1-5])(?::|$)/.exec(value ?? '');
  return m ? Number(m[1]) : null;
}

export interface CsatSummary {
  count: number;
  /** Moyenne sur 5, une décimale. */
  average: number | null;
  /** Part des notes 4 et 5, en %. */
  satisfiedRate: number | null;
}

export function summarizeCsat(values: (string | null | undefined)[]): CsatSummary {
  const notes = values.map(parseCsat).filter((n): n is number => n !== null);
  if (notes.length === 0) return { count: 0, average: null, satisfiedRate: null };
  const sum = notes.reduce((a, b) => a + b, 0);
  return {
    count: notes.length,
    average: Math.round((sum / notes.length) * 10) / 10,
    satisfiedRate: Math.round((notes.filter((n) => n >= 4).length / notes.length) * 100)
  };
}

export interface BotVotes {
  up: number;
  down: number;
  /** Part de 👍 parmi les votes, en %. */
  positiveRate: number | null;
}

/** Votes 👍 / 👎 sur les réponses du bot — distincts de la CSAT. */
export function summarizeBotVotes(values: (string | null | undefined)[]): BotVotes {
  const up = values.filter((v) => v === 'up').length;
  const down = values.filter((v) => v === 'down').length;
  return { up, down, positiveRate: up + down > 0 ? Math.round((up / (up + down)) * 100) : null };
}

/* ── Délais ────────────────────────────────────────────────────────────────── */

export interface Duration {
  conversationId: string;
  agentId: string | null;
  ms: number;
}

/**
 * Délai de première réponse humaine : de l'escalade (`escalated_at`) au premier
 * message d'un conseiller qui la suit. Mesuré seulement depuis l'escalade : partir
 * de `created_at` compterait toute la phase où le bot répondait seul.
 * Une conversation prise en main sans escalade (pas d'`escalated_at`) n'a pas de
 * point de départ fiable et n'est donc pas comptée.
 */
export function firstResponseDurations(convs: ConvRow[], agentMsgs: AgentMsgRow[], w: Window): Duration[] {
  const byConv = new Map<string, AgentMsgRow[]>();
  for (const m of agentMsgs) {
    const list = byConv.get(m.conversation_id) ?? [];
    list.push(m);
    byConv.set(m.conversation_id, list);
  }
  const out: Duration[] = [];
  for (const c of convs) {
    if (!c.escalated_at || !inWindow(c.escalated_at, w)) continue;
    const start = new Date(c.escalated_at).getTime();
    const first = (byConv.get(c.id) ?? [])
      .filter((m) => new Date(m.created_at).getTime() >= start)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    if (!first) continue;
    out.push({ conversationId: c.id, agentId: first.agent_id, ms: new Date(first.created_at).getTime() - start });
  }
  return out;
}

/**
 * Escalades de la fenêtre restées SANS réponse d'un conseiller à ce jour.
 * Indispensable à côté du délai moyen : celui-ci ne porte que sur les escalades
 * répondues, et baisserait si l'équipe laissait les plus longues sans réponse.
 */
export function unansweredEscalations(convs: ConvRow[], agentMsgs: AgentMsgRow[], w: Window) {
  const answeredAt = new Map<string, number[]>();
  for (const m of agentMsgs) {
    const list = answeredAt.get(m.conversation_id) ?? [];
    list.push(new Date(m.created_at).getTime());
    answeredAt.set(m.conversation_id, list);
  }
  return convs.filter((c) => {
    if (!c.escalated_at || !inWindow(c.escalated_at, w)) return false;
    const start = new Date(c.escalated_at).getTime();
    return !(answeredAt.get(c.id) ?? []).some((t) => t >= start);
  }).length;
}

/** Délai de résolution : de l'ouverture de la conversation à sa résolution,
 *  pour les conversations résolues pendant la fenêtre. Une réouverture efface
 *  `resolved_at` : seule la dernière résolution est connue. */
export function resolutionDurations(convs: ConvRow[], w: Window): Duration[] {
  return convs
    .filter((c) => inWindow(c.resolved_at, w))
    .map((c) => ({
      conversationId: c.id,
      agentId: c.assigned_agent_id,
      ms: new Date(c.resolved_at as string).getTime() - new Date(c.created_at).getTime()
    }))
    .filter((d) => d.ms >= 0);
}

export interface AverageWithN {
  /** Moyenne en millisecondes. */
  averageMs: number | null;
  n: number;
}

export function averageDuration(list: Duration[]): AverageWithN {
  if (list.length === 0) return { averageMs: null, n: 0 };
  return { averageMs: Math.round(list.reduce((a, d) => a + d.ms, 0) / list.length), n: list.length };
}

/* ── Volumes ───────────────────────────────────────────────────────────────── */

/**
 * Conversations ouvertes pendant la fenêtre et menées sans aucun conseiller :
 * ni escalade, ni assignation, ni message d'agent visible. Ce n'est PAS un taux
 * de résolution : l'interface doit le dire.
 */
export function withoutHumanCount(convs: ConvRow[], agentMsgs: AgentMsgRow[], w: Window) {
  const touched = new Set(agentMsgs.map((m) => m.conversation_id));
  const created = convs.filter((c) => inWindow(c.created_at, w));
  const count = created.filter((c) => !c.escalated_at && !c.assigned_agent_id && !touched.has(c.id)).length;
  return { count, total: created.length, rate: created.length > 0 ? Math.round((count / created.length) * 100) : null };
}

export interface Comparison {
  current: number;
  previous: number;
  /** Écart absolu. */
  diff: number;
  /** Écart relatif en %, seulement si la base est assez large pour avoir un sens. */
  percent: number | null;
  /** Pas de comparaison possible (période précédente vide). */
  comparable: boolean;
}

/** En dessous de cette base, « +200 % » ne veut rien dire : on montre « +2 ». */
export const MIN_BASE_FOR_PERCENT = 10;

export function compare(current: number, previous: number): Comparison {
  const comparable = previous > 0;
  return {
    current,
    previous,
    diff: current - previous,
    percent: comparable && previous >= MIN_BASE_FOR_PERCENT ? Math.round(((current - previous) / previous) * 100) : null,
    comparable
  };
}

/* ── Fenêtres calendaires ──────────────────────────────────────────────────── */

const offsetFormatter = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', timeZoneName: 'shortOffset' });

/** Décalage de Paris par rapport à UTC à cet instant, en minutes (+60 ou +120). */
function parisOffsetMinutes(d: Date) {
  const name = offsetFormatter.formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+1';
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** Minuit (heure de Paris) du jour calendaire contenant `d`. */
export function startOfParisDay(d: Date) {
  const [y, mo, da] = parisDay(d).split('-').map(Number);
  const utcMidnight = Date.UTC(y, mo - 1, da);
  // Deux passes : le décalage à minuit peut différer de celui du milieu de
  // journée les jours de changement d'heure.
  let t = utcMidnight - parisOffsetMinutes(new Date(utcMidnight)) * 60000;
  t = utcMidnight - parisOffsetMinutes(new Date(t)) * 60000;
  return new Date(t);
}

/**
 * « N derniers jours » = les N jours calendaires à Paris, aujourd'hui compris.
 * Une fenêtre glissante (maintenant − N × 24 h) commençait en milieu de journée :
 * le premier point du graphique, partiel, paraissait anormalement bas et la
 * série comptait N + 1 points. La période précédente couvre les N jours d'avant.
 */
export function calendarWindows(days: number, now: Date): { current: Window; previous: Window } {
  const shift = (d: Date, n: number) => startOfParisDay(new Date(d.getTime() + n * 86400000 + 12 * 3600000));
  const from = shift(startOfParisDay(now), -(days - 1));
  const prevFrom = shift(from, -days);
  return { current: { from, to: now }, previous: { from: prevFrom, to: from } };
}

/* ── Série quotidienne ─────────────────────────────────────────────────────── */

const dayFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/** Jour calendaire à Paris (AAAA-MM-JJ) : une conversation de 23 h 30 compte
 *  pour le bon jour, ce que la date UTC ne garantit pas. */
export function parisDay(d: Date | string) {
  return dayFormatter.format(typeof d === 'string' ? new Date(d) : d);
}

export interface DayPoint {
  date: string;
  incoming: number;
  resolved: number;
  escalated: number;
}

export function dailySeries(convs: ConvRow[], w: Window): DayPoint[] {
  const days: DayPoint[] = [];
  const index = new Map<string, DayPoint>();
  // Un point par jour calendaire, du premier au dernier jour de la fenêtre.
  // Pas de 12 h (et non 24 h) : un jour de 23 h au passage à l'heure d'été
  // serait sinon sauté ; les doublons sont écartés par la clé.
  for (let t = w.from.getTime(); t < w.to.getTime(); t += 43200000) {
    const key = parisDay(new Date(t));
    if (index.has(key)) continue;
    const p = { date: key, incoming: 0, resolved: 0, escalated: 0 };
    index.set(key, p);
    days.push(p);
  }
  const last = parisDay(new Date(w.to.getTime() - 1));
  if (!index.has(last)) {
    const p = { date: last, incoming: 0, resolved: 0, escalated: 0 };
    index.set(last, p);
    days.push(p);
  }
  const bump = (iso: string, field: 'incoming' | 'resolved' | 'escalated') => {
    const p = index.get(parisDay(iso));
    if (p) p[field]++;
  };
  for (const c of convs) {
    if (inWindow(c.created_at, w)) bump(c.created_at, 'incoming');
    if (inWindow(c.resolved_at, w)) bump(c.resolved_at as string, 'resolved');
    if (inWindow(c.escalated_at, w)) bump(c.escalated_at as string, 'escalated');
  }
  return days;
}

/* ── Performance par conseiller ────────────────────────────────────────────── */

export interface AgentRef {
  id: string;
  full_name: string | null;
  email: string;
}

export interface AgentPerformance {
  agentId: string;
  name: string;
  /** Messages envoyés au visiteur pendant la fenêtre. */
  replies: number;
  /** Conversations distinctes auxquelles il a répondu. */
  conversations: number;
  /** Conversations résolues pendant la fenêtre dont il est l'assigné actuel. */
  resolved: number;
  firstResponse: AverageWithN;
}

export function agentPerformance(
  agents: AgentRef[],
  agentMsgs: AgentMsgRow[],
  convs: ConvRow[],
  firstResponses: Duration[],
  w: Window
): AgentPerformance[] {
  return agents
    .map((a) => {
      const mine = agentMsgs.filter((m) => m.agent_id === a.id && inWindow(m.created_at, w));
      return {
        agentId: a.id,
        name: a.full_name?.trim() || a.email,
        replies: mine.length,
        conversations: new Set(mine.map((m) => m.conversation_id)).size,
        resolved: convs.filter((c) => c.assigned_agent_id === a.id && inWindow(c.resolved_at, w)).length,
        firstResponse: averageDuration(firstResponses.filter((d) => d.agentId === a.id))
      };
    })
    .sort((x, y) => y.replies - x.replies || y.resolved - x.resolved);
}

/* ── Performance des workflows & ventilation multi-marques / multi-bots ───── */

export interface WorkflowExecRow {
  id?: string;
  workflow_id: string | null;
  workflow_name: string;
  workflow_kind: string;
  bot_id: string;
  brand_id: string;
  outcome: string;
  actions_count: number;
  executed_at: string;
}

export interface WorkflowSummaryItem {
  workflowId: string | null;
  name: string;
  kind: string;
  count: number;
  errors: number;
  successRate: number | null;
  resolvedCount: number;
  escalatedCount: number;
  lastExecutedAt: string | null;
}

export interface WorkflowExecutionSummary {
  total: number;
  succeeded: number;
  failed: number;
  byWorkflow: WorkflowSummaryItem[];
  daily: Array<{ date: string; count: number; errors: number }>;
}

/** Agrège les déclenchements de workflows sur une fenêtre (aucun taux fictif si 0 exécution). */
export function summarizeWorkflowExecutions(
  rows: WorkflowExecRow[],
  w?: Window
): WorkflowExecutionSummary {
  const scoped = w ? rows.filter((r) => inWindow(r.executed_at, w)) : rows;
  const total = scoped.length;
  let failed = 0;
  const wfMap = new Map<
    string,
    {
      workflowId: string | null;
      name: string;
      kind: string;
      count: number;
      errors: number;
      resolvedCount: number;
      escalatedCount: number;
      lastExecutedAt: string | null;
    }
  >();
  const dayMap = new Map<string, { count: number; errors: number }>();

  if (w) {
    for (let t = w.from.getTime(); t < w.to.getTime(); t += 43200000) {
      const k = parisDay(new Date(t));
      if (!dayMap.has(k)) dayMap.set(k, { count: 0, errors: 0 });
    }
    const last = parisDay(new Date(w.to.getTime() - 1));
    if (!dayMap.has(last)) dayMap.set(last, { count: 0, errors: 0 });
  }

  for (const r of scoped) {
    const isErr = r.outcome === 'error';
    if (isErr) failed++;

    const key = r.workflow_id ?? `name:${r.workflow_name}`;
    const cur = wfMap.get(key) ?? {
      workflowId: r.workflow_id,
      name: r.workflow_name,
      kind: r.workflow_kind,
      count: 0,
      errors: 0,
      resolvedCount: 0,
      escalatedCount: 0,
      lastExecutedAt: null
    };
    cur.count += 1;
    if (isErr) cur.errors += 1;
    if (r.outcome === 'resolved') cur.resolvedCount += 1;
    if (r.outcome === 'escalated') cur.escalatedCount += 1;
    if (!cur.lastExecutedAt || r.executed_at > cur.lastExecutedAt) {
      cur.lastExecutedAt = r.executed_at;
    }
    wfMap.set(key, cur);

    const day = parisDay(r.executed_at);
    const d = dayMap.get(day) ?? { count: 0, errors: 0 };
    d.count += 1;
    if (isErr) d.errors += 1;
    dayMap.set(day, d);
  }

  return {
    total,
    succeeded: total - failed,
    failed,
    byWorkflow: Array.from(wfMap.values())
      .map((v) => ({
        ...v,
        successRate: v.count > 0 ? Math.round(((v.count - v.errors) / v.count) * 100) : null
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr')),
    daily: Array.from(dayMap.entries())
      .map(([date, v]) => ({ date, ...v }))
      .sort((a, b) => a.date.localeCompare(b.date))
  };
}

export interface ScopedMetricItem {
  id: string;
  brandId: string;
  botId: string;
  escalatedAt: string | null;
  resolvedAt: string | null;
  messagesCount: number;
  workflowTriggers: number;
}

export interface AggregatedBreakdownRow {
  key: string;
  conversations: number;
  messages: number;
  resolved: number;
  unresolved: number;
  escalated: number;
  botOnly: number;
  resolutionRate: number | null;
  botAutonomyRate: number | null;
  workflowTriggers: number;
}

/**
 * Agrégation strictement additive par marque ou par bot (`global === sum(brands)` et `brand === sum(bots)`).
 */
export function aggregateBreakdownByKey(
  items: ScopedMetricItem[],
  keyFn: (item: ScopedMetricItem) => string
): AggregatedBreakdownRow[] {
  const map = new Map<
    string,
    { conversations: number; messages: number; resolved: number; escalated: number; workflowTriggers: number }
  >();

  for (const it of items) {
    const k = keyFn(it);
    const cur = map.get(k) ?? { conversations: 0, messages: 0, resolved: 0, escalated: 0, workflowTriggers: 0 };
    cur.conversations += 1;
    cur.messages += it.messagesCount;
    if (it.resolvedAt) cur.resolved += 1;
    if (it.escalatedAt) cur.escalated += 1;
    cur.workflowTriggers += it.workflowTriggers;
    map.set(k, cur);
  }

  return Array.from(map.entries())
    .map(([key, v]) => {
      const unresolved = Math.max(0, v.conversations - v.resolved);
      const botOnly = Math.max(0, v.conversations - v.escalated);
      return {
        key,
        conversations: v.conversations,
        messages: v.messages,
        resolved: v.resolved,
        unresolved,
        escalated: v.escalated,
        botOnly,
        resolutionRate: v.conversations > 0 ? Math.round((v.resolved / v.conversations) * 100) : null,
        botAutonomyRate: v.conversations > 0 ? Math.round((botOnly / v.conversations) * 100) : null,
        workflowTriggers: v.workflowTriggers
      };
    })
    .sort((a, b) => b.conversations - a.conversations || b.messages - a.messages);
}
