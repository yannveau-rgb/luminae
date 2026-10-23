import type { BotSettings } from './types';

/**
 * Normalisation des réglages de l'agent.
 *
 * La colonne `suggestions` est un JSONB qui contient en réalité deux choses :
 * le tableau `initial_suggestions` et les informations d'entreprise
 * (`company_info`). Les lignes historiques peuvent aussi contenir directement
 * un tableau. Sans cette normalisation, une réponse d'API renvoie l'objet JSONB
 * tel quel et l'interface reçoit un objet là où elle attend un `string[]`.
 *
 * Une seule implémentation, partagée par GET, PUT et le banc de test : c'est
 * exactement l'oubli qui faisait planter l'écran juste après un enregistrement.
 */

export type NormalizedBotSettings = BotSettings & { updated_at?: string };

export function normalizeStore(raw: unknown): Record<string, unknown> {
  if (Array.isArray(raw)) {
    return { initial_suggestions: raw };
  }
  if (raw && typeof raw === 'object') {
    const copy = { ...(raw as Record<string, unknown>) };
    // Nettoyer d'éventuelles clés numériques résiduelles ("0", "1", …)
    for (const k of Object.keys(copy)) {
      if (/^\d+$/.test(k)) delete copy[k];
    }
    return copy;
  }
  return {};
}

export function normalizeBotSettings(row: Record<string, unknown>): NormalizedBotSettings {
  const store = normalizeStore(row.suggestions);
  const companyInfo = (store.company_info ?? {}) as Record<string, string>;

  const suggestions = Array.isArray(row.suggestions)
    ? (row.suggestions as unknown[]).filter((s): s is string => typeof s === 'string')
    : Array.isArray(store.initial_suggestions)
      ? (store.initial_suggestions as unknown[]).filter((s): s is string => typeof s === 'string')
      : [];

  const fallback = (key: string) => (typeof row[key] === 'string' ? (row[key] as string) : '');

  return {
    ...(row as unknown as NormalizedBotSettings),
    suggestions,
    company_name: companyInfo.company_name ?? fallback('company_name'),
    company_activity: companyInfo.company_activity ?? fallback('company_activity'),
    company_description: companyInfo.company_description ?? fallback('company_description'),
    brand_vibe: companyInfo.brand_vibe ?? fallback('brand_vibe'),
    custom_instructions: companyInfo.custom_instructions ?? fallback('custom_instructions')
  };
}
