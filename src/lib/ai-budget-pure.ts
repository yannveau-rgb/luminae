/**
 * Helpers purs pour le suivi de consommation et le plafond mensuel de budget IA.
 */

export interface AiBudgetConfig {
  enabled: boolean;
  /** Limite mensuelle de tokens (0 = illimité). */
  monthly_token_limit: number;
  /** Pourcentage d'alerte avant blocage (entre 50 et 99). */
  alert_threshold_pct: number;
  /** Message envoyé au visiteur avant transfert conseiller quand le plafond est atteint. */
  fallback_message: string;
}

export const DEFAULT_AI_BUDGET_CONFIG: AiBudgetConfig = {
  enabled: false,
  monthly_token_limit: 500_000,
  alert_threshold_pct: 80,
  fallback_message:
    'Notre assistant automatique a atteint son volume mensuel. Je transmets votre demande à un conseiller.'
};

export function normalizeAiBudgetConfig(raw: unknown): AiBudgetConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_AI_BUDGET_CONFIG };
  }
  const r = raw as Record<string, unknown>;
  const enabled = Boolean(r.enabled);
  const rawLimit = Number(r.monthly_token_limit);
  const monthly_token_limit =
    Number.isFinite(rawLimit) && rawLimit >= 0 ? Math.min(500_000_000, Math.round(rawLimit)) : DEFAULT_AI_BUDGET_CONFIG.monthly_token_limit;

  const rawAlert = Number(r.alert_threshold_pct);
  const alert_threshold_pct =
    Number.isFinite(rawAlert) ? Math.max(50, Math.min(99, Math.round(rawAlert))) : DEFAULT_AI_BUDGET_CONFIG.alert_threshold_pct;

  const fallback_message =
    typeof r.fallback_message === 'string' && r.fallback_message.trim()
      ? r.fallback_message.trim().slice(0, 500)
      : DEFAULT_AI_BUDGET_CONFIG.fallback_message;

  return {
    enabled,
    monthly_token_limit,
    alert_threshold_pct,
    fallback_message
  };
}

export function estimateTokensFromText(text: string): number {
  const len = (text ?? '').length;
  if (len === 0) return 0;
  return Math.max(1, Math.ceil(len / 4));
}

/** Estimation prudente du coût en euros (indicatif, par million de tokens). */
export function estimateCostEur(model: string, promptTokens: number, completionTokens: number): number {
  const m = (model ?? '').toLowerCase();
  // Tarifs indicatifs €/1M tokens (entrée / sortie)
  let inPerM = 0.2;
  let outPerM = 0.6;
  if (m.includes('large') || m.includes('gpt-4o') || m.includes('claude-sonnet') || m.includes('claude-opus')) {
    inPerM = 2.0;
    outPerM = 6.0;
  } else if (m.includes('embed')) {
    inPerM = 0.1;
    outPerM = 0.0;
  } else if (m.includes('mini') || m.includes('haiku') || m.includes('flash') || m.includes('nano')) {
    inPerM = 0.1;
    outPerM = 0.3;
  }
  const cost = (Math.max(0, promptTokens) * inPerM + Math.max(0, completionTokens) * outPerM) / 1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export type AiBudgetStatus = 'ok' | 'warning' | 'exceeded';

export function evaluateAiBudget(
  usedTokens: number,
  cfg: AiBudgetConfig
): { status: AiBudgetStatus; usedTokens: number; limitTokens: number; percent: number } {
  const safeUsed = Math.max(0, Math.round(usedTokens));
  const limit = Math.max(0, Math.round(cfg.monthly_token_limit));
  if (!cfg.enabled || limit === 0) {
    return { status: 'ok', usedTokens: safeUsed, limitTokens: limit, percent: 0 };
  }
  const percent = Math.min(999, Math.round((safeUsed / limit) * 100));
  if (safeUsed >= limit) {
    return { status: 'exceeded', usedTokens: safeUsed, limitTokens: limit, percent };
  }
  if (percent >= cfg.alert_threshold_pct) {
    return { status: 'warning', usedTokens: safeUsed, limitTokens: limit, percent };
  }
  return { status: 'ok', usedTokens: safeUsed, limitTokens: limit, percent };
}
