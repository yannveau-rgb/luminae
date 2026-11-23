/**
 * Client API Mistral (La Plateforme) — données traitées en Union Européenne.
 * - Chat : génération des réponses du bot, résumés, suggestions Copilot.
 * - Embeddings : indexation de la base de connaissances (RAG).
 * - Audio : transcription (Voxtral) pour la dictée vocale.
 */

const API_BASE = 'https://api.mistral.ai/v1';
const EMBED_MODEL = 'mistral-embed'; // 1024 dimensions

export const CHAT_MODEL = process.env.MISTRAL_CHAT_MODEL || 'mistral-small-latest';

/** Modèle de transcription audio (Voxtral). */
export const TRANSCRIBE_MODEL = process.env.MISTRAL_TRANSCRIBE_MODEL || 'voxtral-mini-latest';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function apiKey(): string {
  const key = process.env.MISTRAL_API_KEY;
  if (!key) throw new Error('MISTRAL_API_KEY manquante');
  return key;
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
  throw lastErr ?? new Error('Mistral indisponible');
}

async function call(endpoint: string, body: unknown, timeoutMs = 15_000): Promise<any> {
  const res = await fetchWithRetry(
    `${API_BASE}${endpoint}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey()}`
      },
      body: JSON.stringify(body)
    },
    { timeoutMs, retries: 1 }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Mistral API ${res.status} : ${text.slice(0, 300)}`);
  }
  return res.json();
}

/** Génération de texte. Retourne le contenu de la réponse. */
export async function chatCompletion(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number } = {}
): Promise<string> {
  const data = await call('/chat/completions', {
    model: CHAT_MODEL,
    messages,
    temperature: opts.temperature ?? 0.4,
    max_tokens: opts.maxTokens ?? 700
  });
  return data?.choices?.[0]?.message?.content?.trim() ?? '';
}

/**
 * Génération de texte en flux continu (Server-Sent Events Mistral `stream: true`).
 * Invoque `onProgress(partialText, delta)` au fil de la génération pour afficher
 * les tokens en temps réel côté widget ou conseiller.
 */
export async function chatCompletionStream(
  messages: ChatMessage[],
  opts: {
    temperature?: number;
    maxTokens?: number;
    onProgress?: (partialText: string, delta: string) => void | Promise<void>;
  } = {}
): Promise<string> {
  const res = await fetchWithRetry(
    `${API_BASE}/chat/completions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey()}`
      },
      body: JSON.stringify({
        model: CHAT_MODEL,
        messages,
        temperature: opts.temperature ?? 0.4,
        max_tokens: opts.maxTokens ?? 700,
        stream: true
      })
    },
    { timeoutMs: 30_000, retries: 1 }
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Mistral API ${res.status} : ${text.slice(0, 300)}`);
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
          const delta: string = parsed?.choices?.[0]?.delta?.content ?? '';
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

  return fullText.trim();
}

/**
 * Transcription audio → texte (Voxtral, batch). `audio` provient de
 * l'enregistrement navigateur (webm/opus, ou mp4/aac selon le navigateur).
 * Multipart/form-data : ce n'est pas du JSON, d'où un appel réseau dédié.
 * L'audio n'est ni journalisé ni conservé côté Luminae.
 */
export async function transcribeAudio(audio: Blob, filename = 'dictee.webm'): Promise<string> {
  const form = new FormData();
  form.append('model', TRANSCRIBE_MODEL);
  form.append('file', audio, filename);

  const res = await fetchWithRetry(
    `${API_BASE}/audio/transcriptions`,
    {
      method: 'POST',
      // Pas de Content-Type manuel : fetch pose lui-même la frontière multipart.
      headers: { Authorization: `Bearer ${apiKey()}` },
      body: form
    },
    { timeoutMs: 25_000, retries: 1 }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Mistral transcriptions ${res.status} : ${text.slice(0, 300)}`);
  }
  const data = await res.json().catch(() => null);
  return (data?.text ?? '').toString().trim();
}

/** Génération d'un embedding (1024 dimensions) pour un texte. */
export async function embedText(text: string): Promise<number[]> {
  const data = await call('/embeddings', {
    model: EMBED_MODEL,
    input: [text.slice(0, 8000)],
    encoding_format: 'float'
  });
  const vec = data?.data?.[0]?.embedding;
  if (!Array.isArray(vec)) throw new Error('Réponse embeddings Mistral invalide');
  return vec;
}

/** Génération d'embeddings par lot pour plusieurs segments de texte. */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const data = await call('/embeddings', {
    model: EMBED_MODEL,
    input: texts.map((t) => t.slice(0, 8000)),
    encoding_format: 'float'
  });
  if (!Array.isArray(data?.data)) throw new Error('Réponse embeddings Mistral invalide');
  return data.data.map((d: any) => d.embedding as number[]);
}

/**
 * Message compréhensible pour une erreur Mistral, et statut HTTP à renvoyer.
 * Sans cela, toutes les pannes de l'IA (quota épuisé, clé refusée, service
 * indisponible) ressortaient en « La suggestion n'a pas pu être générée », et
 * personne ne savait qu'il fallait regarder le compte Mistral.
 */
export function describeAiError(err: unknown): { status: number; message: string } {
  const text = err instanceof Error ? err.message : String(err ?? '');
  const code = Number(/Mistral[^0-9]*?(\d{3})/.exec(text)?.[1]);
  if (code === 429 || /rate.?limit/i.test(text)) {
    return {
      status: 503,
      message: 'Le service d’IA (Mistral) refuse les requêtes : limite ou quota atteint. Vérifiez le compte Mistral.'
    };
  }
  if (code === 401 || code === 403 || /MISTRAL_API_KEY manquante/.test(text)) {
    return { status: 503, message: 'La clé du service d’IA (Mistral) est absente ou refusée.' };
  }
  if (code >= 500) return { status: 503, message: 'Le service d’IA (Mistral) est momentanément indisponible.' };
  return { status: 500, message: 'La suggestion n’a pas pu être générée.' };
}
