/**
 * Moteur IA unifié de Luminae (Multi-fournisseur / BYOK) :
 * - Par défaut : Mistral AI (La Plateforme, données traitées en UE).
 * - Configurable depuis Admin → Agent IA → Moteur IA & Clé API :
 *   • OpenAI (GPT-4o / GPT-4.1)
 *   • Anthropic (Claude)
 *   • Google Gemini
 *   • Toute API compatible OpenAI (OpenRouter, Groq, DeepSeek, Scaleway, Albert…)
 *   • Mode « IA désactivée » (règles contextuelles + transfert conseiller uniquement)
 */

import {
  AI_PROVIDER_PRESETS,
  getActiveAiProviderConfig,
  isValidProviderUrl,
  type AiProviderConfig
} from './ai-provider';
import { estimateTokensFromText, recordAiUsage } from './ai-budget';
import { validateSafeUrl } from './ssrf';

const MISTRAL_API_BASE = 'https://api.mistral.ai/v1';
const EMBED_MODEL = 'mistral-embed'; // 1024 dimensions

export const CHAT_MODEL = process.env.MISTRAL_CHAT_MODEL || 'mistral-small-latest';

/** Modèle de transcription audio (Voxtral). */
export const TRANSCRIBE_MODEL = process.env.MISTRAL_TRANSCRIBE_MODEL || 'voxtral-mini-latest';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function resolveMistralServerKey(cfg?: AiProviderConfig): string {
  if (cfg?.provider === 'mistral' && cfg.api_key) return cfg.api_key;
  const key = process.env.MISTRAL_API_KEY;
  if (!key) throw new Error('MISTRAL_API_KEY manquante');
  return key;
}

function resolveChatCredentials(cfg: AiProviderConfig): {
  provider: AiProviderConfig['provider'];
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
} {
  const preset = AI_PROVIDER_PRESETS[cfg.provider];
  if (cfg.provider === 'disabled') {
    throw new Error('AI_DISABLED : le moteur IA est désactivé dans les réglages.');
  }

  if (cfg.provider === 'mistral') {
    const key = cfg.api_key || process.env.MISTRAL_API_KEY || '';
    if (!key) throw new Error('Clé API Mistral manquante');
    return {
      provider: 'mistral',
      label: preset.shortLabel,
      baseUrl: MISTRAL_API_BASE,
      apiKey: key,
      model: cfg.model || CHAT_MODEL
    };
  }

  const key = cfg.api_key;
  if (!key) {
    throw new Error(`Clé API ${preset.shortLabel} manquante (configurez-la dans Admin → Agent IA → Moteur IA).`);
  }

  const baseUrl = (cfg.base_url || preset.defaultBaseUrl).replace(/\/+$/, '');
  if (!isValidProviderUrl(baseUrl)) {
    throw new Error(`URL de base invalide pour ${preset.shortLabel} (HTTPS public requis).`);
  }

  return {
    provider: cfg.provider,
    label: preset.shortLabel,
    baseUrl,
    apiKey: key,
    model: cfg.model || preset.defaultModel
  };
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  opts: { timeoutMs: number; retries?: number }
): Promise<Response> {
  const maxAttempts = 1 + (opts.retries ?? 1);
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(opts.timeoutMs)
      });
      if (!RETRYABLE_STATUSES.has(res.status) || attempt === maxAttempts - 1) {
        return res;
      }
      await res.text().catch(() => {});
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts - 1) throw err;
    }
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
  throw lastErr ?? new Error('Service IA indisponible');
}

function splitAnthropicMessages(messages: ChatMessage[]): {
  system: string;
  turns: Array<{ role: 'user' | 'assistant'; content: string }>;
} {
  const systemParts: string[] = [];
  const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content.trim());
    } else {
      const role = m.role === 'assistant' ? 'assistant' : 'user';
      // Anthropic interdit deux tours consécutifs du même rôle : on les fusionne proprement
      const last = turns[turns.length - 1];
      if (last && last.role === role) {
        last.content = `${last.content}\n\n${m.content}`;
      } else {
        turns.push({ role, content: m.content });
      }
    }
  }
  if (turns.length === 0 || turns[0].role !== 'user') {
    turns.unshift({ role: 'user', content: 'Bonjour.' });
  }
  return { system: systemParts.join('\n\n'), turns };
}

/** Génération de texte (multi-fournisseur). Retourne le contenu de la réponse. */
export async function chatCompletion(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number; overrideConfig?: AiProviderConfig; botId?: string } = {}
): Promise<string> {
  const cfg = opts.overrideConfig ?? (await getActiveAiProviderConfig(opts.botId));
  const creds = resolveChatCredentials(cfg);
  if (creds.provider === 'custom') {
    const check = await validateSafeUrl(creds.baseUrl, { allowHttp: false });
    if (!check.safe) {
      throw new Error(`URL fournisseur personnalisée bloquée (SSRF) : ${check.reason}`);
    }
  }

  if (creds.provider === 'anthropic') {
    const { system, turns } = splitAnthropicMessages(messages);
    const res = await fetchWithRetry(
      `${creds.baseUrl}/messages`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': creds.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: creds.model,
          max_tokens: opts.maxTokens ?? 700,
          temperature: opts.temperature ?? 0.4,
          ...(system ? { system } : {}),
          messages: turns
        })
      },
      { timeoutMs: 20_000, retries: 1 }
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Claude API ${res.status} : ${text.slice(0, 300)}`);
    }
    const data = await res.json();
    const parts = Array.isArray(data?.content)
      ? data.content.filter((c: any) => c?.type === 'text' && typeof c?.text === 'string').map((c: any) => c.text)
      : [];
    const replyText = parts.join('').trim();
    const promptTokens =
      Number(data?.usage?.input_tokens) ||
      messages.reduce((sum, m) => sum + estimateTokensFromText(m.content), 0);
    const completionTokens = Number(data?.usage?.output_tokens) || estimateTokensFromText(replyText);
    void recordAiUsage({
      botId: opts.botId ?? null,
      provider: creds.provider,
      model: creds.model,
      operation: 'chat',
      promptTokens,
      completionTokens
    });
    return replyText;
  }

  // Mistral, OpenAI, Gemini (endpoint OpenAI-compatible) et API personnalisée
  const res = await fetchWithRetry(
    `${creds.baseUrl}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.apiKey}`
      },
      body: JSON.stringify({
        model: creds.model,
        messages,
        temperature: opts.temperature ?? 0.4,
        max_tokens: opts.maxTokens ?? 700
      })
    },
    { timeoutMs: 20_000, retries: 1 }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${creds.label} API ${res.status} : ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  const replyText = data?.choices?.[0]?.message?.content?.trim() ?? '';
  const promptTokens =
    Number(data?.usage?.prompt_tokens) ||
    messages.reduce((sum, m) => sum + estimateTokensFromText(m.content), 0);
  const completionTokens = Number(data?.usage?.completion_tokens) || estimateTokensFromText(replyText);
  void recordAiUsage({
    botId: opts.botId ?? null,
    provider: creds.provider,
    model: creds.model,
    operation: 'chat',
    promptTokens,
    completionTokens
  });
  return replyText;
}

/**
 * Génération de texte en flux continu (Server-Sent Events `stream: true`).
 * Compatible Mistral, OpenAI, Gemini, API personnalisée et Anthropic Claude.
 */
export async function chatCompletionStream(
  messages: ChatMessage[],
  opts: {
    temperature?: number;
    maxTokens?: number;
    overrideConfig?: AiProviderConfig;
    botId?: string;
    onProgress?: (partialText: string, delta: string) => void | Promise<void>;
  } = {}
): Promise<string> {
  const cfg = opts.overrideConfig ?? (await getActiveAiProviderConfig(opts.botId));
  const creds = resolveChatCredentials(cfg);
  if (creds.provider === 'custom') {
    const check = await validateSafeUrl(creds.baseUrl, { allowHttp: false });
    if (!check.safe) {
      throw new Error(`URL fournisseur personnalisée bloquée (SSRF) : ${check.reason}`);
    }
  }

  const isAnthropic = creds.provider === 'anthropic';
  const url = isAnthropic ? `${creds.baseUrl}/messages` : `${creds.baseUrl}/chat/completions`;
  const headers: Record<string, string> = isAnthropic
    ? {
        'Content-Type': 'application/json',
        'x-api-key': creds.apiKey,
        'anthropic-version': '2023-06-01'
      }
    : {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.apiKey}`
      };

  const payload = isAnthropic
    ? (() => {
        const { system, turns } = splitAnthropicMessages(messages);
        return {
          model: creds.model,
          max_tokens: opts.maxTokens ?? 700,
          temperature: opts.temperature ?? 0.4,
          ...(system ? { system } : {}),
          messages: turns,
          stream: true
        };
      })()
    : {
        model: creds.model,
        messages,
        temperature: opts.temperature ?? 0.4,
        max_tokens: opts.maxTokens ?? 700,
        stream: true
      };

  const res = await fetchWithRetry(
    url,
    { method: 'POST', headers, body: JSON.stringify(payload) },
    { timeoutMs: 30_000, retries: 1 }
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${creds.label} API ${res.status} : ${text.slice(0, 300)}`);
  }

  if (!res.body) {
    return chatCompletion(messages, opts);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(dataStr);
          const delta: string = isAnthropic
            ? parsed?.type === 'content_block_delta' && typeof parsed?.delta?.text === 'string'
              ? parsed.delta.text
              : ''
            : parsed?.choices?.[0]?.delta?.content ?? '';
          if (delta) {
            fullText += delta;
            if (opts.onProgress) {
              await opts.onProgress(fullText, delta);
            }
          }
        } catch {
          // Ligne SSE partielle ignorée
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }

  const trimmed = fullText.trim();
  const promptTokens = messages.reduce((sum, m) => sum + estimateTokensFromText(m.content), 0);
  const completionTokens = estimateTokensFromText(trimmed);
  void recordAiUsage({
    botId: opts.botId ?? null,
    provider: creds.provider,
    model: creds.model,
    operation: 'stream',
    promptTokens,
    completionTokens
  });
  return trimmed;
}

/**
 * Transcription audio → texte (Voxtral Mistral ou Whisper OpenAI selon le fournisseur actif).
 */
export async function transcribeAudio(audio: Blob, filename = 'dictee.webm'): Promise<string> {
  const cfg = await getActiveAiProviderConfig();
  const useOpenAi = cfg.provider === 'openai' && Boolean(cfg.api_key);
  const url = useOpenAi
    ? 'https://api.openai.com/v1/audio/transcriptions'
    : `${MISTRAL_API_BASE}/audio/transcriptions`;
  const key = useOpenAi ? cfg.api_key : resolveMistralServerKey(cfg);
  const model = useOpenAi ? 'whisper-1' : TRANSCRIBE_MODEL;

  const form = new FormData();
  form.append('model', model);
  form.append('file', audio, filename);

  const res = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form
    },
    { timeoutMs: 25_000, retries: 1 }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Transcriptions ${res.status} : ${text.slice(0, 300)}`);
  }
  const data = await res.json().catch(() => null);
  return (data?.text ?? '').toString().trim();
}

/** Génération d'un embedding (1024 dimensions) via Mistral (désactivable si Mistral est coupé). */
export async function embedText(text: string): Promise<number[]> {
  const cfg = await getActiveAiProviderConfig();
  if (cfg.disable_mistral) {
    throw new Error('MISTRAL_EMBEDDINGS_DISABLED');
  }
  const key = resolveMistralServerKey(cfg);
  const res = await fetchWithRetry(
    `${MISTRAL_API_BASE}/embeddings`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: EMBED_MODEL, input: [text.slice(0, 8000)], encoding_format: 'float' })
    },
    { timeoutMs: 15_000, retries: 1 }
  );
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Mistral Embeddings ${res.status} : ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  const vec = data?.data?.[0]?.embedding;
  if (!Array.isArray(vec)) throw new Error('Réponse embeddings Mistral invalide');
  const promptTokens = Number(data?.usage?.prompt_tokens) || estimateTokensFromText(text.slice(0, 8000));
  void recordAiUsage({
    provider: 'mistral',
    model: EMBED_MODEL,
    operation: 'embed',
    promptTokens,
    completionTokens: 0
  });
  return vec;
}

/** Génération d'embeddings par lot pour plusieurs segments de texte. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const cfg = await getActiveAiProviderConfig();
  if (cfg.disable_mistral) {
    throw new Error('MISTRAL_EMBEDDINGS_DISABLED');
  }
  const key = resolveMistralServerKey(cfg);
  const res = await fetchWithRetry(
    `${MISTRAL_API_BASE}/embeddings`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: EMBED_MODEL,
        input: texts.map((t) => t.slice(0, 8000)),
        encoding_format: 'float'
      })
    },
    { timeoutMs: 20_000, retries: 1 }
  );
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Mistral Embeddings ${res.status} : ${t.slice(0, 300)}`);
  }
  const data = await res.json();
  if (!Array.isArray(data?.data)) throw new Error('Réponse embeddings Mistral invalide');
  const promptTokens =
    Number(data?.usage?.prompt_tokens) ||
    texts.reduce((sum, t) => sum + estimateTokensFromText(t.slice(0, 8000)), 0);
  void recordAiUsage({
    provider: 'mistral',
    model: EMBED_MODEL,
    operation: 'embed',
    promptTokens,
    completionTokens: 0
  });
  return data.data.map((d: any) => d.embedding as number[]);
}

/** Message compréhensible pour une erreur IA (tous fournisseurs confondus). */
export function describeAiError(err: unknown): { status: number; message: string } {
  const text = err instanceof Error ? err.message : String(err ?? '');
  if (/AI_DISABLED/.test(text)) {
    return {
      status: 503,
      message: 'Le moteur IA est actuellement désactivé dans Admin → Agent IA → Moteur IA & Clé API.'
    };
  }
  const code = Number(/(?:API|Mistral|OpenAI|Claude|Gemini)[^0-9]*?(\d{3})/i.exec(text)?.[1]);
  if (code === 429 || /rate.?limit|quota/i.test(text)) {
    return {
      status: 503,
      message: 'Le fournisseur IA refuse les requêtes : limite ou quota atteint. Vérifiez votre compte API.'
    };
  }
  if (code === 401 || code === 403 || /manquante/i.test(text)) {
    return {
      status: 503,
      message: 'La clé API du fournisseur IA est absente ou refusée. Vérifiez Admin → Agent IA → Moteur IA & Clé API.'
    };
  }
  if (code >= 500) return { status: 503, message: 'Le fournisseur IA est momentanément indisponible.' };
  return { status: 500, message: text ? `Erreur IA : ${text.slice(0, 180)}` : 'La réponse IA n’a pas pu être générée.' };
}
