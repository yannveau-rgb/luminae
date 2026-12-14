import { supabaseAdmin } from './supabase/admin';
import { getDefaultOrganization, invalidateMultiBrandCache } from './multi-brand';
import type { Json } from './supabase/database.types';
import {
  DEFAULT_AI_BUDGET_CONFIG,
  estimateCostEur,
  evaluateAiBudget,
  normalizeAiBudgetConfig,
  type AiBudgetConfig,
  type AiBudgetStatus
} from './ai-budget-pure';

export {
  DEFAULT_AI_BUDGET_CONFIG,
  estimateCostEur,
  estimateTokensFromText,
  evaluateAiBudget,
  normalizeAiBudgetConfig,
  type AiBudgetConfig,
  type AiBudgetStatus
} from './ai-budget-pure';

const BUDGET_TTL_MS = 30_000;
let cachedConfig: { value: AiBudgetConfig; expiresAt: number } | null = null;

export function invalidateAiBudgetCache(): void {
  cachedConfig = null;
}

export async function getAiBudgetConfig(): Promise<AiBudgetConfig> {
  if (cachedConfig && cachedConfig.expiresAt > Date.now()) {
    return cachedConfig.value;
  }
  try {
    const org = await getDefaultOrganization();
    const rawSettings = (org?.settings ?? {}) as Record<string, unknown>;
    const cfg = normalizeAiBudgetConfig(rawSettings.ai_budget);
    cachedConfig = { value: cfg, expiresAt: Date.now() + BUDGET_TTL_MS };
    return cfg;
  } catch {
    return { ...DEFAULT_AI_BUDGET_CONFIG };
  }
}

export async function saveAiBudgetConfig(next: AiBudgetConfig): Promise<AiBudgetConfig> {
  const normalized = normalizeAiBudgetConfig(next);
  const org = await getDefaultOrganization();
  if (!org) throw new Error('Organisation introuvable.');
  const rawStore = (org.settings ?? {}) as Record<string, unknown>;
  const { error } = await supabaseAdmin()
    .from('organizations')
    .update({
      settings: { ...rawStore, ai_budget: normalized } as unknown as Json
    })
    .eq('id', org.id);
  if (error) throw new Error(error.message);
  invalidateAiBudgetCache();
  invalidateMultiBrandCache();
  return normalized;
}

export async function recordAiUsage(entry: {
  organizationId?: string | null;
  botId?: string | null;
  provider: string;
  model: string;
  operation: 'chat' | 'stream' | 'embed';
  promptTokens: number;
  completionTokens: number;
}): Promise<void> {
  try {
    const orgId = entry.organizationId ?? (await getDefaultOrganization())?.id ?? null;
    const prompt = Math.max(0, Math.round(entry.promptTokens));
    const completion = Math.max(0, Math.round(entry.completionTokens));
    const total = prompt + completion;
    const cost = estimateCostEur(entry.model, prompt, completion);
    await supabaseAdmin()
      .from('ai_usage_logs')
      .insert({
        organization_id: orgId,
        bot_id: entry.botId ?? null,
        provider: entry.provider,
        model: entry.model,
        operation: entry.operation,
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: total,
        estimated_cost_eur: cost
      });
  } catch {
    // Suivi best-effort : ne doit jamais bloquer l'inférence ni échouer si migration 0031 absente
  }
}

function monthStartUtcIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)).toISOString();
}

export interface MonthlyAiUsageSummary {
  usedTokens: number;
  estimatedCostEur: number;
  callsCount: number;
  monthStart: string;
  status: AiBudgetStatus;
  limitTokens: number;
  percent: number;
  config: AiBudgetConfig;
}

export async function getMonthlyAiUsageSummary(): Promise<MonthlyAiUsageSummary> {
  const cfg = await getAiBudgetConfig();
  const monthStart = monthStartUtcIso();
  try {
    const org = await getDefaultOrganization();
    let q = supabaseAdmin()
      .from('ai_usage_logs')
      .select('total_tokens, estimated_cost_eur')
      .gte('created_at', monthStart);
    if (org?.id) {
      q = q.eq('organization_id', org.id);
    }
    const { data, error } = await q.limit(10_000);
    if (error || !data) {
      const ev = evaluateAiBudget(0, cfg);
      return {
        usedTokens: 0,
        estimatedCostEur: 0,
        callsCount: 0,
        monthStart,
        status: ev.status,
        limitTokens: ev.limitTokens,
        percent: ev.percent,
        config: cfg
      };
    }
    let usedTokens = 0;
    let estimatedCostEur = 0;
    for (const row of data) {
      usedTokens += Number(row.total_tokens ?? 0);
      estimatedCostEur += Number(row.estimated_cost_eur ?? 0);
    }
    const ev = evaluateAiBudget(usedTokens, cfg);
    return {
      usedTokens: ev.usedTokens,
      estimatedCostEur: Math.round(estimatedCostEur * 10_000) / 10_000,
      callsCount: data.length,
      monthStart,
      status: ev.status,
      limitTokens: ev.limitTokens,
      percent: ev.percent,
      config: cfg
    };
  } catch {
    const ev = evaluateAiBudget(0, cfg);
    return {
      usedTokens: 0,
      estimatedCostEur: 0,
      callsCount: 0,
      monthStart,
      status: ev.status,
      limitTokens: ev.limitTokens,
      percent: ev.percent,
      config: cfg
    };
  }
}

export async function checkAiBudgetAllowed(): Promise<{
  allowed: boolean;
  status: AiBudgetStatus;
  fallbackMessage: string;
  usedTokens: number;
  limitTokens: number;
}> {
  const summary = await getMonthlyAiUsageSummary();
  return {
    allowed: summary.status !== 'exceeded',
    status: summary.status,
    fallbackMessage: summary.config.fallback_message,
    usedTokens: summary.usedTokens,
    limitTokens: summary.limitTokens
  };
}
