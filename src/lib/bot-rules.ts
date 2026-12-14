import { chatCompletion } from './mistral';
import { isEntityVisibleInRuntime } from './revisions-pure';
import { supabaseAdmin } from './supabase/admin';
import {
  lexicalIntentMatches,
  matchDeterministicConditions,
  selectWinningRule,
  type BotRuleAction,
  type BotRuleConditions,
  type BotRuleRow,
  type RuleRuntimeContext
} from './bot-rules-pure';

export * from './bot-rules-pure';

/**
 * Charge les règles configurées pour un assistant, triées de haut en bas (`position ASC`).
 * Renvoie `hasAnyRules` pour distinguer un bot sans règle migrée d'un bot dont toutes les règles sont désactivées.
 */
export async function loadBotRules(
  botId: string,
  opts?: { includeDrafts?: boolean }
): Promise<{ hasAnyRules: boolean; activeRules: BotRuleRow[] }> {
  if (!botId) return { hasAnyRules: false, activeRules: [] };
  const db = supabaseAdmin();
  const { data, error } = await db
    .from('bot_rules')
    .select('id, bot_id, position, name, enabled, publish_status, published_at, conditions, action, instructions, created_at, updated_at')
    .eq('bot_id', botId)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });

  if (error || !data) {
    return { hasAnyRules: false, activeRules: [] };
  }

  const rows: BotRuleRow[] = data.map((r) => ({
    id: r.id,
    bot_id: r.bot_id,
    position: r.position,
    name: r.name,
    enabled: Boolean(r.enabled),
    publish_status: r.publish_status === 'draft' ? 'draft' : 'published',
    published_at: r.published_at ?? null,
    conditions: (r.conditions ?? {}) as unknown as BotRuleConditions,
    action: (r.action ?? { type: 'reply_rag' }) as unknown as BotRuleAction,
    instructions: r.instructions ?? '',
    created_at: r.created_at,
    updated_at: r.updated_at
  }));

  const includeDrafts = Boolean(opts?.includeDrafts);
  return {
    hasAnyRules: rows.length > 0,
    activeRules: rows.filter((r) => r.enabled && isEntityVisibleInRuntime(r.publish_status, includeDrafts))
  };
}

/**
 * Évalue en un seul appel IA (uniquement pour les règles dont toutes les conditions déterministes matchent déjà)
 * si le message du visiteur correspond à l'intention décrite en langage courant.
 */
export async function evaluateNaturalLanguageIntents(
  message: string,
  candidates: BotRuleRow[],
  botId?: string
): Promise<Set<string>> {
  const matched = new Set<string>();
  const needAi: BotRuleRow[] = [];

  for (const rule of candidates) {
    const intent = rule.conditions?.intent?.trim() ?? '';
    if (!intent) continue;
    if (lexicalIntentMatches(message, intent)) {
      matched.add(rule.id);
    } else {
      needAi.push(rule);
    }
  }

  if (needAi.length === 0 || !message.trim()) {
    return matched;
  }

  try {
    const listText = needAi
      .map((r) => `- id: "${r.id}" | intention: "${(r.conditions.intent ?? '').slice(0, 220)}"`)
      .join('\n');
    const raw = await chatCompletion(
      [
        {
          role: 'system',
          content:
            'Tu es un classifieur d’intentions strict. Réponds UNIQUEMENT avec un JSON valide {"matched_ids":["..."]}. ' +
            'Ne sélectionne un id que si le message du visiteur exprime clairement cette intention précise. En cas de doute, ne l’inclus pas.'
        },
        {
          role: 'user',
          content: `Message visiteur :\n"""${message.slice(0, 800)}"""\n\nIntentions candidates :\n${listText}`
        }
      ],
      { temperature: 0, maxTokens: 120, botId }
    );

    const jsonMatch = /\{[\s\S]*\}/.exec(raw);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as { matched_ids?: unknown };
      if (Array.isArray(parsed.matched_ids)) {
        const allowedIds = new Set(needAi.map((r) => r.id));
        for (const id of parsed.matched_ids) {
          if (typeof id === 'string' && allowedIds.has(id)) {
            matched.add(id);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[bot-rules] Évaluation intention IA indisponible (repli lexical conservé):', err);
  }

  return matched;
}

/**
 * Évalue la liste unique de règles d'un bot sur un message entrant.
 */
export async function evaluateBotRulesForMessage(
  botId: string,
  ctx: RuleRuntimeContext,
  opts?: { includeDrafts?: boolean }
): Promise<{ hasConfiguredRules: boolean; winner: { rule: BotRuleRow; matchedLabels: string[] } | null }> {
  const { hasAnyRules, activeRules } = await loadBotRules(botId, opts);
  if (!hasAnyRules) {
    return { hasConfiguredRules: false, winner: null };
  }
  if (activeRules.length === 0) {
    return { hasConfiguredRules: true, winner: null };
  }

  const intentCandidates: BotRuleRow[] = [];
  for (const rule of activeRules) {
    const check = matchDeterministicConditions(rule.conditions, ctx);
    if (!check.matched) continue;
    if (!check.needsIntentCheck) {
      // Règle 100 % déterministe placée plus haut : inutile d'appeler le classifieur d'intention
      break;
    }
    intentCandidates.push(rule);
  }

  const intentMatches =
    intentCandidates.length > 0
      ? await evaluateNaturalLanguageIntents(ctx.message, intentCandidates, botId)
      : new Set<string>();

  const winner = selectWinningRule(activeRules, ctx, intentMatches);
  return { hasConfiguredRules: true, winner };
}
