/**
 * Helpers purs pour les clés API REST externes (`lum_sk_...`).
 */
import crypto from 'node:crypto';

export const API_KEY_SCOPES = ['conversations:read', 'notes:write', 'visitors:write'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const API_KEY_SCOPE_LABELS: Record<ApiKeyScope, string> = {
  'conversations:read': 'Lire les conversations & messages',
  'notes:write': 'Ajouter des notes internes',
  'visitors:write': 'Mettre à jour les fiches visiteurs'
};

const SCOPE_SET = new Set<string>(API_KEY_SCOPES);

export function normalizeApiKeyScopes(raw: unknown): ApiKeyScope[] {
  if (!Array.isArray(raw)) return ['conversations:read'];
  const valid = Array.from(
    new Set(raw.filter((s): s is ApiKeyScope => typeof s === 'string' && SCOPE_SET.has(s.trim())))
  );
  return valid.length > 0 ? valid : ['conversations:read'];
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

export function generateRawApiKey(): { rawKey: string; prefix: string; hash: string } {
  const random = crypto.randomBytes(24).toString('hex');
  const rawKey = `lum_sk_${random}`;
  return {
    rawKey,
    prefix: rawKey.slice(0, 14),
    hash: hashApiKey(rawKey)
  };
}

export function extractBearerApiKey(authHeader: string | null): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+(lum_sk_[a-f0-9]{24,128})$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}

export function hasRequiredScope(granted: readonly string[] | null | undefined, required: ApiKeyScope): boolean {
  if (!Array.isArray(granted)) return false;
  return granted.includes(required);
}
