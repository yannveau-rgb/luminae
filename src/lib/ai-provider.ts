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

export interface AiModelOption {
  id: string;
  label: string;
  tier: 'eco' | 'balanced' | 'pro';
  note: string;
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
  modelCatalog: AiModelOption[];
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
    description: 'Modèles européens Mistral (Small 4, Medium 3.5, Large 4, Ministral 3). Utilise la clé serveur ou votre clé.',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    defaultModel: process.env.MISTRAL_CHAT_MODEL || 'mistral-small-latest',
    suggestedModels: [
      'mistral-small-latest',
      'mistral-medium-latest',
      'mistral-large-latest',
      'ministral-8b-latest',
      'ministral-3b-latest'
    ],
    modelCatalog: [
      { id: 'mistral-small-latest', label: 'Mistral Small 4', tier: 'eco', note: 'Rapide & économique · conseillé support' },
      { id: 'mistral-medium-latest', label: 'Mistral Medium 3.5', tier: 'balanced', note: 'Équilibre raisonnement & coût' },
      { id: 'mistral-large-latest', label: 'Mistral Large 4', tier: 'pro', note: 'Flagship multimodal · dossiers complexes' },
      { id: 'ministral-8b-latest', label: 'Ministral 8B', tier: 'eco', note: 'Ultra-rapide · très faible coût' },
      { id: 'ministral-3b-latest', label: 'Ministral 3B', tier: 'eco', note: 'Coût minimal · tri et tâches simples' }
    ],
    keyPlaceholder: 'Laisser vide pour la clé serveur ou saisir votre clé Mistral',
    needsKey: false,
    needsBaseUrl: false
  },
  openai: {
    id: 'openai',
    label: 'OpenAI (GPT-6)',
    shortLabel: 'OpenAI',
    badge: 'Clé API perso',
    description: 'Utilise votre propre clé API OpenAI (GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol & Astra).',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    suggestedModels: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra'],
    modelCatalog: [
      { id: 'gpt-6-luna', label: 'GPT-6 Luna', tier: 'eco', note: 'Rapide & très économique · conseillé support' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', tier: 'balanced', note: 'Polyvalent & rapide' },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', tier: 'balanced', note: 'Équilibre quotidien & raisonnement' },
      { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', tier: 'pro', note: 'Flagship raisonnement avancé' }
    ],
    keyPlaceholder: 'sk-proj-...',
    needsKey: true,
    needsBaseUrl: false
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic (Claude 5.5)',
    shortLabel: 'Claude',
    badge: 'Clé API perso',
    description: 'Utilise votre propre clé API Anthropic (Claude Haiku 5.5, Sonnet 5.5, Opus 5.5, Fable 5.2).',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-5-5',
    suggestedModels: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2'],
    modelCatalog: [
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', tier: 'eco', note: 'Ultra-rapide & très économique · conseillé support' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', tier: 'balanced', note: 'Meilleur équilibre qualité / vitesse' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', tier: 'pro', note: 'Raisonnement complexe & synthèse longue' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', tier: 'pro', note: 'Modèle phare haute précision' }
    ],
    keyPlaceholder: 'sk-ant-api03-...',
    needsKey: true,
    needsBaseUrl: false
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini (3.8 / 4)',
    shortLabel: 'Gemini',
    badge: 'Clé API perso',
    description: 'Utilise votre clé Google AI Studio (Gemini 3.8 Flash, 3.5 Flash-Lite, Gemini 4 Hydrogen, Neon & Carbon).',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.8-flash',
    suggestedModels: [
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-4-carbon'
    ],
    modelCatalog: [
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', tier: 'eco', note: 'Ultra-économique · très fort volume' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', tier: 'eco', note: 'Rapide & polyvalent · conseillé support' },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', tier: 'balanced', note: 'Nouvelle génération équilibrée' },
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon', tier: 'pro', note: 'Raisonnement & technique avancé' },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', tier: 'pro', note: 'Flagship raisonnement complexe' }
    ],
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
    defaultModel: 'anthropic/claude-haiku-5-5',
    suggestedModels: [
      'anthropic/claude-haiku-5-5',
      'openai/gpt-6-luna',
      'google/gemini-3.8-flash',
      'deepseek-chat',
      'llama-3.3-70b-versatile'
    ],
    modelCatalog: [
      { id: 'anthropic/claude-haiku-5-5', label: 'Claude Haiku 5.5 (OpenRouter)', tier: 'eco', note: 'Support rapide & économique' },
      { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna (OpenRouter)', tier: 'eco', note: 'Volume élevé & faible coût' },
      { id: 'google/gemini-3.8-flash', label: 'Gemini 3.8 Flash (OpenRouter)', tier: 'eco', note: 'Rapide & polyvalent' },
      { id: 'deepseek-chat', label: 'DeepSeek Chat', tier: 'eco', note: 'Très faible coût' },
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B (Groq)', tier: 'balanced', note: 'Très faible latence' }
    ],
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
    modelCatalog: [],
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
