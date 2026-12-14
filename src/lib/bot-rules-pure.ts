/**
 * Moteur pur d'évaluation de la liste unique de règles « Quand -> Alors ».
 * Sans dépendance Supabase pour rester testable directement sous Node.
 */

export type RuleMetadataOperator = 'eq' | 'neq' | 'contains' | 'exists';

export interface RuleMetadataCondition {
  key: string;
  op: RuleMetadataOperator;
  value?: string;
}

export interface BotRuleConditions {
  profiles?: string[];
  metadata?: RuleMetadataCondition[];
  browsers?: string[];
  os?: string[];
  devices?: string[];
  url_contains?: string;
  hours?: 'any' | 'open' | 'offline';
  intent?: string;
  keywords?: string[];
}

export type BotRuleActionType =
  | 'transfer_human'
  | 'launch_workflow'
  | 'reply_rag'
  | 'reply_fixed'
  | 'trigger_diagnostic';

export interface BotRuleAction {
  type: BotRuleActionType;
  message?: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  auto_tag?: string;
  workflow_id?: string;
  collection_ids?: string[];
  diagnostic_kind?: 'speed_test' | 'media_test' | 'technical_diagnostic';
}

export interface BotRuleRow {
  id: string;
  bot_id: string;
  position: number;
  name: string;
  enabled: boolean;
  publish_status?: 'draft' | 'published';
  published_at?: string | null;
  conditions: BotRuleConditions;
  action: BotRuleAction;
  instructions: string;
  created_at?: string;
  updated_at?: string;
}

export interface RuleRuntimeContext {
  message: string;
  profile?: string | null;
  metadata?: Record<string, unknown> | null;
  browser?: string | null;
  os?: string | null;
  device?: string | null;
  pageUrl?: string | null;
  isOffline?: boolean;
}

/** Normalise une chaîne (minuscules + suppression des accents + trim) pour des conditions insensibles à la casse. */
export function normRuleText(raw: string): string {
  return (raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const STOP_WORDS = new Set([
  'les',
  'des',
  'une',
  'est',
  'que',
  'qui',
  'pour',
  'dans',
  'avec',
  'sur',
  'par',
  'mon',
  'mes',
  'ton',
  'tes',
  'vos',
  'nos',
  'pas',
  'plus',
  'tout',
  'mais',
  'donc',
  'cest',
  'jai',
  'quand',
  'comment'
]);

/** Correspondance lexicale rapide pour une intention décrite en langage courant. */
export function lexicalIntentMatches(message: string, intentDescription: string): boolean {
  const normMsg = normRuleText(message);
  const normIntent = normRuleText(intentDescription);
  if (!normMsg || !normIntent) return false;
  if (normMsg.includes(normIntent)) return true;

  const tokens = normIntent
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  if (tokens.length === 0) return false;

  let hits = 0;
  for (const tok of tokens) {
    if (normMsg.includes(tok)) hits++;
  }
  return hits / tokens.length >= 0.7;
}

function findMetadataValue(metadata: Record<string, unknown> | null | undefined, targetKey: string): unknown {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const normTarget = normRuleText(targetKey);
  if (!normTarget) return undefined;
  for (const [k, v] of Object.entries(metadata)) {
    if (normRuleText(k) === normTarget) return v;
  }
  return undefined;
}

/** Évalue toutes les conditions déterministes d'une règle (ET logique). */
export function matchDeterministicConditions(
  conditions: BotRuleConditions,
  ctx: RuleRuntimeContext
): { matched: boolean; matchedLabels: string[]; needsIntentCheck: boolean } {
  const matchedLabels: string[] = [];

  const profiles = (conditions.profiles ?? []).map((p) => normRuleText(p)).filter(Boolean);
  if (profiles.length > 0) {
    const actualProfile = normRuleText(ctx.profile ?? '');
    if (!actualProfile || !profiles.includes(actualProfile)) {
      return { matched: false, matchedLabels: [], needsIntentCheck: false };
    }
    matchedLabels.push(`Profil = ${ctx.profile}`);
  }

  const metaConds = (conditions.metadata ?? []).filter((m) => m && m.key?.trim());
  for (const cond of metaConds) {
    const rawVal = findMetadataValue(ctx.metadata, cond.key);
    const hasVal = rawVal !== undefined && rawVal !== null && String(rawVal).trim() !== '';
    const normActual = hasVal ? normRuleText(String(rawVal)) : '';
    const normExpected = normRuleText(cond.value ?? '');

    if (cond.op === 'exists') {
      if (!hasVal) return { matched: false, matchedLabels: [], needsIntentCheck: false };
      matchedLabels.push(`${cond.key} existe`);
    } else if (cond.op === 'eq') {
      if (!hasVal || normActual !== normExpected) return { matched: false, matchedLabels: [], needsIntentCheck: false };
      matchedLabels.push(`${cond.key} = ${String(rawVal)}`);
    } else if (cond.op === 'neq') {
      if (hasVal && normActual === normExpected) return { matched: false, matchedLabels: [], needsIntentCheck: false };
      matchedLabels.push(`${cond.key} ≠ ${cond.value ?? ''}`);
    } else if (cond.op === 'contains') {
      if (!hasVal || !normExpected || !normActual.includes(normExpected)) {
        return { matched: false, matchedLabels: [], needsIntentCheck: false };
      }
      matchedLabels.push(`${cond.key} contient ${cond.value}`);
    }
  }

  const browsers = (conditions.browsers ?? []).map((b) => normRuleText(b)).filter(Boolean);
  if (browsers.length > 0) {
    const actual = normRuleText(ctx.browser ?? '');
    if (!actual || !browsers.some((b) => actual.includes(b))) {
      return { matched: false, matchedLabels: [], needsIntentCheck: false };
    }
    matchedLabels.push(`Navigateur = ${ctx.browser}`);
  }

  const osList = (conditions.os ?? []).map((o) => normRuleText(o)).filter(Boolean);
  if (osList.length > 0) {
    const actual = normRuleText(ctx.os ?? '');
    if (!actual || !osList.some((o) => actual.includes(o))) {
      return { matched: false, matchedLabels: [], needsIntentCheck: false };
    }
    matchedLabels.push(`Système = ${ctx.os}`);
  }

  const devices = (conditions.devices ?? []).map((d) => normRuleText(d)).filter(Boolean);
  if (devices.length > 0) {
    const actual = normRuleText(ctx.device ?? '');
    if (!actual || !devices.some((d) => actual.includes(d))) {
      return { matched: false, matchedLabels: [], needsIntentCheck: false };
    }
    matchedLabels.push(`Appareil = ${ctx.device}`);
  }

  const urlNeedle = normRuleText(conditions.url_contains ?? '');
  if (urlNeedle) {
    const actualUrl = normRuleText(ctx.pageUrl ?? '');
    if (!actualUrl || !actualUrl.includes(urlNeedle)) {
      return { matched: false, matchedLabels: [], needsIntentCheck: false };
    }
    matchedLabels.push(`URL contient « ${conditions.url_contains} »`);
  }

  if (conditions.hours === 'open') {
    if (ctx.isOffline) return { matched: false, matchedLabels: [], needsIntentCheck: false };
    matchedLabels.push('Horaires ouverts');
  } else if (conditions.hours === 'offline') {
    if (!ctx.isOffline) return { matched: false, matchedLabels: [], needsIntentCheck: false };
    matchedLabels.push('Hors horaires');
  }

  const keywords = (conditions.keywords ?? []).map((k) => normRuleText(k)).filter(Boolean);
  if (keywords.length > 0) {
    const normMsg = normRuleText(ctx.message);
    const hit = keywords.find((k) => normMsg.includes(k));
    if (!hit) return { matched: false, matchedLabels: [], needsIntentCheck: false };
    matchedLabels.push(`Mot-clé « ${hit} »`);
  }

  const needsIntentCheck = Boolean(conditions.intent?.trim());
  if (needsIntentCheck) {
    matchedLabels.push(`Intention « ${conditions.intent!.trim()} »`);
  }

  return { matched: true, matchedLabels, needsIntentCheck };
}

/** Sélectionne la première règle gagnante dans l'ordre `position ASC`. */
export function selectWinningRule(
  rules: BotRuleRow[],
  ctx: RuleRuntimeContext,
  intentMatchIds?: ReadonlySet<string>
): { rule: BotRuleRow; matchedLabels: string[] } | null {
  const ordered = [...rules].sort((a, b) => a.position - b.position);
  for (const rule of ordered) {
    if (!rule.enabled) continue;
    const check = matchDeterministicConditions(rule.conditions ?? {}, ctx);
    if (!check.matched) continue;
    if (check.needsIntentCheck && !intentMatchIds?.has(rule.id)) continue;
    return { rule, matchedLabels: check.matchedLabels };
  }
  return null;
}

export function sanitizeRuleConditions(raw: unknown): BotRuleConditions {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const strList = (v: unknown, max = 12) =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, max)
      : undefined;

  const metadata = Array.isArray(obj.metadata)
    ? obj.metadata
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m) => {
          const key = typeof m.key === 'string' ? m.key.trim().slice(0, 40) : '';
          const op: RuleMetadataOperator =
            m.op === 'neq' || m.op === 'contains' || m.op === 'exists' ? m.op : 'eq';
          const value = typeof m.value === 'string' ? m.value.trim().slice(0, 120) : '';
          return { key, op, ...(op !== 'exists' ? { value } : {}) };
        })
        .filter((m) => Boolean(m.key))
        .slice(0, 8)
    : undefined;

  const hours = obj.hours === 'open' || obj.hours === 'offline' ? obj.hours : 'any';
  const urlContains = typeof obj.url_contains === 'string' ? obj.url_contains.trim().slice(0, 140) : '';
  const intent = typeof obj.intent === 'string' ? obj.intent.trim().slice(0, 240) : '';

  const profiles = strList(obj.profiles, 12);
  const browsers = strList(obj.browsers, 8);
  const os = strList(obj.os, 8);
  const devices = strList(obj.devices, 4);
  const keywords = strList(obj.keywords, 20);

  return {
    ...(profiles && profiles.length > 0 ? { profiles } : {}),
    ...(metadata && metadata.length > 0 ? { metadata } : {}),
    ...(browsers && browsers.length > 0 ? { browsers } : {}),
    ...(os && os.length > 0 ? { os } : {}),
    ...(devices && devices.length > 0 ? { devices } : {}),
    ...(urlContains ? { url_contains: urlContains } : {}),
    ...(hours !== 'any' ? { hours } : {}),
    ...(intent ? { intent } : {}),
    ...(keywords && keywords.length > 0 ? { keywords } : {})
  };
}

export function sanitizeRuleAction(raw: unknown): BotRuleAction {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const validTypes: BotRuleActionType[] = [
    'transfer_human',
    'launch_workflow',
    'reply_rag',
    'reply_fixed',
    'trigger_diagnostic'
  ];
  const type: BotRuleActionType = validTypes.includes(obj.type as BotRuleActionType)
    ? (obj.type as BotRuleActionType)
    : 'reply_rag';

  const message = typeof obj.message === 'string' ? obj.message.trim().slice(0, 1500) : undefined;
  const priority =
    obj.priority === 'low' || obj.priority === 'normal' || obj.priority === 'high' || obj.priority === 'urgent'
      ? obj.priority
      : undefined;
  const autoTag = typeof obj.auto_tag === 'string' ? obj.auto_tag.trim().slice(0, 40) : undefined;
  const workflowId = typeof obj.workflow_id === 'string' && obj.workflow_id.trim() ? obj.workflow_id.trim() : undefined;
  const collectionIds = Array.isArray(obj.collection_ids)
    ? obj.collection_ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 20)
    : undefined;
  const diagnosticKind =
    obj.diagnostic_kind === 'speed_test' ||
    obj.diagnostic_kind === 'media_test' ||
    obj.diagnostic_kind === 'technical_diagnostic'
      ? obj.diagnostic_kind
      : undefined;

  return {
    type,
    ...(message ? { message } : {}),
    ...(priority ? { priority } : {}),
    ...(autoTag ? { auto_tag: autoTag } : {}),
    ...(workflowId ? { workflow_id: workflowId } : {}),
    ...(collectionIds && collectionIds.length > 0 ? { collection_ids: collectionIds } : {}),
    ...(diagnosticKind ? { diagnostic_kind: diagnosticKind } : {})
  };
}
