/**
 * Configuration du moteur IA (Multi-fournisseur / BYOK — Bring Your Own Key).
 * Permet de choisir Mistral (par défaut, UE), OpenAI, Anthropic Claude, Google Gemini,
 * n'importe quelle API compatible OpenAI (OpenRouter, Groq, DeepSeek, Scaleway, Albert, Ollama…),
 * ou de désactiver totalement l'IA (règles contextuelles + transfert conseiller uniquement).
 */

import { supabaseAdmin } from './supabase/admin';

export type AiProviderId = 'mistral' | 'openai' | 'anthropic' | 'gemini' | 'custom' | 'disabled';

export interface AiProviderConfig {
  provider: AiProviderId;
  /** Clé API personnalisée stockée côté serveur (jamais renvoyée en clair au navigateur). */
  api_key: string;
  /** Modèle utilisé pour le chat (ex. gpt-4o-mini, claude-sonnet-4-20250514, gemini-2.5-flash). */
  model: string;
  /** URL de base pour les API compatibles OpenAI (ex. https://openrouter.ai/api/v1). */
  base_url: string;
  /** Si true, aucun appel n'est envoyé à Mistral (même pas pour les embeddings RAG → repli lexical). */
  disable_mistral: boolean;
}

export interface AiProviderPreset {
  id: AiProviderId;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  keyPlaceholder: string;
  needsKey: boolean;
  needsBaseUrl: boolean;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderId, AiProviderPreset> = {
  mistral: {
    id: 'mistral',
    label: 'Mistral AI (Souverain UE)',
    shortLabel: 'Mistral AI',
    badge: 'Par défaut · UE',
    description: 'Modèles européens Mistral. Utilise la clé du serveur ou votre propre clé Mistral.',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    defaultModel: process.env.MISTRAL_CHAT_MODEL || 'mistral-small-latest',
    suggestedModels: ['mistral-small-latest', 'mistral-medium-latest', 'mistral-large-latest'],
    keyPlaceholder: 'Laisser vide pour la clé serveur ou saisir votre clé Mistral',
    needsKey: false,
    needsBaseUrl: false
  },
  openai: {
    id: 'openai',
    label: 'OpenAI (ChatGPT / GPT-4o)',
    shortLabel: 'OpenAI',
    badge: 'Clé API perso',
    description: 'Utilise votre propre clé API OpenAI (GPT-4o mini, GPT-4.1, GPT-4o…).',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o', 'gpt-4.1'],
    keyPlaceholder: 'sk-proj-...',
    needsKey: true,
    needsBaseUrl: false
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    shortLabel: 'Claude',
    badge: 'Clé API perso',
    description: 'Utilise votre propre clé API Anthropic (Claude Sonnet / Haiku).',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-haiku-latest',
    suggestedModels: ['claude-3-5-haiku-latest', 'claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest'],
    keyPlaceholder: 'sk-ant-api03-...',
    needsKey: true,
    needsBaseUrl: false
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    shortLabel: 'Gemini',
    badge: 'Clé API perso',
    description: 'Utilise votre clé Google AI Studio via l’API officielle Gemini.',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    keyPlaceholder: 'AIzaSy...',
    needsKey: true,
    needsBaseUrl: false
  },
  custom: {
    id: 'custom',
    label: 'Autre API compatible OpenAI',
    shortLabel: 'API personnalisée',
    badge: 'OpenRouter / Groq / Albert…',
    description: 'Branchez n’importe quel fournisseur compatible OpenAI (OpenRouter, Groq, DeepSeek, Scaleway, Albert…).',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    suggestedModels: ['openai/gpt-4o-mini', 'llama-3.3-70b-versatile', 'deepseek-chat'],
    keyPlaceholder: 'sk-or-... ou clé fournisseur',
    needsKey: true,
    needsBaseUrl: true
  },
  disabled: {
    id: 'disabled',
    label: 'IA désactivée (100 % Règles & Humain)',
    shortLabel: 'Sans IA',
    badge: '0 appel IA',
    description: 'Aucun appel vers Mistral ni aucun autre LLM : seules vos règles « SI… ALORS… » s’exécutent puis transfert conseiller.',
    defaultBaseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    keyPlaceholder: '',
    needsKey: false,
    needsBaseUrl: false
  }
};

export const AI_PROVIDER_IDS: readonly AiProviderId[] = [
  'mistral',
  'openai',
  'anthropic',
  'gemini',
  'custom',
  'disabled'
] as const;

export const DEFAULT_AI_PROVIDER: AiProviderConfig = {
  provider: 'mistral',
  api_key: '',
  model: AI_PROVIDER_PRESETS.mistral.defaultModel,
  base_url: AI_PROVIDER_PRESETS.mistral.defaultBaseUrl,
  disable_mistral: false
};

export function maskApiKey(key: string): string {
  const clean = (key ?? '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••••${clean.slice(-4)}`;
}

export function isValidProviderUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    // Bloque les adresses locales/métadonnées cloud (SSRF)
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.internal') ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function normalizeAiProviderConfig(raw: unknown): AiProviderConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_AI_PROVIDER };
  }
  const obj = raw as Record<string, unknown>;
  const rawProvider = typeof obj.provider === 'string' ? obj.provider.trim().toLowerCase() : 'mistral';
  const provider: AiProviderId = AI_PROVIDER_IDS.includes(rawProvider as AiProviderId)
    ? (rawProvider as AiProviderId)
    : 'mistral';
  const preset = AI_PROVIDER_PRESETS[provider];

  const apiKey = typeof obj.api_key === 'string' ? obj.api_key.trim().slice(0, 300) : '';
  const model =
    typeof obj.model === 'string' && obj.model.trim()
      ? obj.model.trim().slice(0, 120)
      : preset.defaultModel;
  const rawBaseUrl = typeof obj.base_url === 'string' ? obj.base_url.trim().replace(/\/+$/, '') : '';
  const baseUrl =
    provider === 'custom'
      ? rawBaseUrl || preset.defaultBaseUrl
      : preset.defaultBaseUrl;
  const disableMistral =
    provider === 'disabled'
      ? true
      : typeof obj.disable_mistral === 'boolean'
        ? obj.disable_mistral
        : provider !== 'mistral';

  return {
    provider,
    api_key: apiKey,
    model,
    base_url: baseUrl,
    disable_mistral: disableMistral
  };
}

const cachedByKey = new Map<string, { value: AiProviderConfig; expiresAt: number }>();

export function invalidateAiProviderCache(botId?: string): void {
  if (botId) {
    cachedByKey.delete(botId);
  } else {
    cachedByKey.clear();
  }
}

/**
 * Charge la configuration IA active :
 *  - si `botId` est fourni et possède une surcharge (`bots.ai_provider_override`), utilise celle-ci ;
 *  - sinon utilise le moteur par défaut de l'organisation (`organizations.settings.ai_provider`),
 *    avec repli sur `bot_settings` si l'organisation n'est pas encore initialisée.
 */
export async function getActiveAiProviderConfig(botId?: string): Promise<AiProviderConfig> {
  const cacheKey = botId || '__org__';
  const now = Date.now();
  const hit = cachedByKey.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }
  try {
    const db = supabaseAdmin();
    if (botId) {
      const { data: botRow } = await db
        .from('bots')
        .select('ai_provider_override, organization_id')
        .eq('id', botId)
        .maybeSingle();
      if (botRow?.ai_provider_override && typeof botRow.ai_provider_override === 'object') {
        const cfg = normalizeAiProviderConfig(botRow.ai_provider_override);
        cachedByKey.set(cacheKey, { value: cfg, expiresAt: now + 15_000 });
        return cfg;
      }
      if (botRow?.organization_id) {
        const { data: orgRow } = await db
          .from('organizations')
          .select('settings')
          .eq('id', botRow.organization_id)
          .maybeSingle();
        const orgStore =
          orgRow?.settings && typeof orgRow.settings === 'object' && !Array.isArray(orgRow.settings)
            ? (orgRow.settings as Record<string, unknown>)
            : {};
        if (orgStore.ai_provider) {
          const cfg = normalizeAiProviderConfig(orgStore.ai_provider);
          cachedByKey.set(cacheKey, { value: cfg, expiresAt: now + 15_000 });
          return cfg;
        }
      }
    }

    const { data: org } = await db
      .from('organizations')
      .select('settings')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    const orgSettings =
      org?.settings && typeof org.settings === 'object' && !Array.isArray(org.settings)
        ? (org.settings as Record<string, unknown>)
        : null;
    if (orgSettings?.ai_provider) {
      const cfg = normalizeAiProviderConfig(orgSettings.ai_provider);
      cachedByKey.set(cacheKey, { value: cfg, expiresAt: now + 15_000 });
      return cfg;
    }

    const { data } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
    const store =
      data?.suggestions && typeof data.suggestions === 'object' && !Array.isArray(data.suggestions)
        ? (data.suggestions as Record<string, unknown>)
        : {};
    const cfg = normalizeAiProviderConfig(store.ai_provider);
    cachedByKey.set(cacheKey, { value: cfg, expiresAt: now + 15_000 });
    return cfg;
  } catch {
    return { ...DEFAULT_AI_PROVIDER };
  }
}
