import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Fonctions pures de contexte widget, validation d'origine et contrôle d'accès.
 * Aucune dépendance Next.js ou Supabase : directement testable via `node --experimental-strip-types`.
 */

export interface WidgetContextPayload {
  v: 1;
  vid: string; // visitorId
  bid: string; // botId
  brid: string; // brandId
  sid: string | null; // siteId
  exp: number; // expiration unix en secondes
}

const DEFAULT_TTL_SECONDS = 12 * 3600;

function resolveSigningSecret(override?: string): string {
  const secret = (
    override ??
    process.env.WIDGET_SESSION_SECRET ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    ''
  ).trim();
  if (!secret) {
    throw new Error('Secret de signature widget manquant (WIDGET_SESSION_SECRET ou SUPABASE_SERVICE_ROLE_KEY).');
  }
  return secret;
}

/** Signe un jeton de contexte widget HMAC-SHA256 (Base64URL). */
export function signWidgetContextToken(
  data: Omit<WidgetContextPayload, 'v' | 'exp'> & { exp?: number },
  secretOverride?: string
): string {
  const payload: WidgetContextPayload = {
    v: 1,
    vid: data.vid,
    bid: data.bid,
    brid: data.brid,
    sid: data.sid ?? null,
    exp: data.exp ?? Math.floor(Date.now() / 1000) + DEFAULT_TTL_SECONDS
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', resolveSigningSecret(secretOverride))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

/** Vérifie la signature HMAC (temps constant) et l'expiration du jeton de contexte widget. */
export function verifyWidgetContextToken(
  token: string | null | undefined,
  secretOverride?: string,
  nowUnixSeconds: number = Math.floor(Date.now() / 1000)
): WidgetContextPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  let expectedSig: string;
  try {
    expectedSig = createHmac('sha256', resolveSigningSecret(secretOverride))
      .update(encoded)
      .digest('base64url');
  } catch {
    return null;
  }

  try {
    const a = Buffer.from(expectedSig, 'utf8');
    const b = Buffer.from(sig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<WidgetContextPayload>;
    if (
      parsed.v !== 1 ||
      typeof parsed.vid !== 'string' ||
      typeof parsed.bid !== 'string' ||
      typeof parsed.brid !== 'string' ||
      typeof parsed.exp !== 'number' ||
      !Number.isFinite(parsed.exp)
    ) {
      return null;
    }
    if (parsed.exp < nowUnixSeconds) return null;
    return {
      v: 1,
      vid: parsed.vid,
      bid: parsed.bid,
      brid: parsed.brid,
      sid: typeof parsed.sid === 'string' ? parsed.sid : null,
      exp: parsed.exp
    };
  } catch {
    return null;
  }
}

/** Normalise une URL ou origine vers `protocol//host` en minuscules (ex. `https://marque-a.fr`). */
export function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const u = new URL(candidate);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Vérifie si une origine entrante est autorisée par la liste blanche d'un site (`brand_sites.allowed_origins`).
 * Supporte :
 * - origine exacte (`https://marque-a.fr`, `https://www.marque-a.fr:8443`)
 * - domaine nu stocké sans schéma (`marque-a.fr` -> `https://marque-a.fr`)
 * - wildcard de sous-domaine (`https://*.marque-a.fr`)
 * - `http://localhost` / `http://127.0.0.1` si explicitement listés
 */
export function isOriginAllowed(origin: string | null | undefined, allowedOrigins: string[]): boolean {
  const norm = normalizeOrigin(origin);
  if (!norm) return false;
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) return false;

  let incomingUrl: URL;
  try {
    incomingUrl = new URL(norm);
  } catch {
    return false;
  }

  for (const rawEntry of allowedOrigins) {
    const entry = (rawEntry ?? '').trim().toLowerCase().replace(/\/+$/, '');
    if (!entry) continue;
    if (entry === '*') return true;

    // Wildcard de sous-domaine : https://*.domaine.fr ou *.domaine.fr
    if (entry.includes('*.')) {
      const hasProto = /^https?:\/\//i.test(entry);
      const proto = hasProto ? entry.split('://')[0] + ':' : incomingUrl.protocol;
      const hostPattern = (hasProto ? entry.split('://')[1] : entry).replace(/^\*\./, '');
      if (
        incomingUrl.protocol === proto &&
        hostPattern &&
        (incomingUrl.hostname === hostPattern || incomingUrl.hostname.endsWith(`.${hostPattern}`))
      ) {
        return true;
      }
      continue;
    }

    const allowedNorm = normalizeOrigin(entry);
    if (allowedNorm && allowedNorm === norm) {
      return true;
    }
  }
  return false;
}

/** Vérifie qu'une URL correspond au préfixe de chemin configuré pour un point d'entrée (`path_prefix`). */
export function doesPathMatchPrefix(urlOrPath: string | null | undefined, prefix: string | null | undefined): boolean {
  const cleanPrefix = (prefix ?? '').trim();
  if (!cleanPrefix || cleanPrefix === '/') return true;
  if (!urlOrPath) return false;
  let pathname = '';
  try {
    pathname = urlOrPath.startsWith('/') ? urlOrPath : new URL(urlOrPath).pathname;
  } catch {
    return false;
  }
  const basePrefix = (cleanPrefix.startsWith('/') ? cleanPrefix.toLowerCase() : `/${cleanPrefix.toLowerCase()}`).replace(/\/+$/, '');
  const normPath = pathname.toLowerCase();
  return normPath === basePrefix || normPath.startsWith(`${basePrefix}/`);
}

/** Règle pure de contrôle d'accès conseiller par marque (`agent_brands`). */
export function canAgentAccessBrand(
  agent: { role: string; brand_access_scope?: string | null },
  allowedBrandIds: string[],
  targetBrandId: string | null | undefined
): boolean {
  if (!targetBrandId) return false;
  if (agent.role === 'admin') return true;
  if ((agent.brand_access_scope ?? 'all') !== 'restricted') return true;
  return allowedBrandIds.includes(targetBrandId);
}

/** Règle pure d'isolation de ressource (article ou workflow) par bot. */
export function canBotUseResource(
  scope: string | null | undefined,
  linkedBotIds: string[],
  targetBotId: string | null | undefined
): boolean {
  if (!targetBotId) return false;
  if (scope === 'global') return true;
  return linkedBotIds.includes(targetBotId);
}
