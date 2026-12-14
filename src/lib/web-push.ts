/**
 * Moteur Web Push natif (RFC 8291 `aes128gcm` + RFC 8292 VAPID ES256).
 *
 * Implémenté uniquement avec `node:crypto` et `safeFetch` (zéro dépendance npm),
 * ce qui évite de désynchroniser `package-lock.json` et garantit la protection SSRF
 * sur les endpoints fournis par les navigateurs.
 */

import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign
} from 'node:crypto';
import { safeFetch, validateSafeUrl } from './ssrf.ts';

export interface WebPushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebPushPayload {
  title: string;
  body?: string | null;
  url?: string;
  tag?: string;
  conversationId?: string | null;
  badgeCount?: number;
}

export interface WebPushSendResult {
  ok: boolean;
  status: number;
  gone: boolean;
  error?: string;
}

function getVapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = (process.env.VAPID_PUBLIC_KEY ?? '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY ?? '').trim();
  if (!publicKey || !privateKey) return null;
  try {
    const pubRaw = Buffer.from(publicKey, 'base64url');
    const privRaw = Buffer.from(privateKey, 'base64url');
    if (pubRaw.length !== 65 || pubRaw[0] !== 0x04 || privRaw.length !== 32) {
      return null;
    }
  } catch {
    return null;
  }
  const rawSubject = (process.env.VAPID_SUBJECT ?? '').trim();
  const subject =
    rawSubject && (/^mailto:.+@.+/.test(rawSubject) || /^https:\/\/.+/.test(rawSubject))
      ? rawSubject
      : 'mailto:support@luminae.app';
  return { publicKey, privateKey, subject };
}

export function isWebPushConfigured(): boolean {
  return getVapidConfig() !== null;
}

export function getVapidPublicKey(): string | null {
  return getVapidConfig()?.publicKey ?? null;
}

/** Génère une paire de clés VAPID P-256 encodées en base64url (65 octets / 32 octets). */
export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' }) as { x?: string; y?: string; d?: string };
  if (!jwk.x || !jwk.y || !jwk.d) {
    throw new Error('Impossible d’exporter la paire VAPID P-256.');
  }
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const pub = Buffer.concat([Buffer.from([0x04]), x, y]);
  return {
    publicKey: pub.toString('base64url'),
    privateKey: jwk.d
  };
}

/** Valide les clés d'un abonnement navigateur PushSubscription (p256dh = 65 octets non compressés, auth = 16 octets). */
export function validateSubscriptionKeys(p256dh: string, auth: string): boolean {
  try {
    const pub = Buffer.from(p256dh, 'base64url');
    const authBuf = Buffer.from(auth, 'base64url');
    return pub.length === 65 && pub[0] === 0x04 && authBuf.length === 16;
  } catch {
    return false;
  }
}

/**
 * Construit l'en-tête `Authorization: vapid t=..., k=...` (RFC 8292, ES256).
 */
export function buildVapidAuthHeader(
  endpoint: string,
  subject: string,
  publicKeyB64u: string,
  privateKeyB64u: string,
  nowSec = Math.floor(Date.now() / 1000)
): string {
  const pubRaw = Buffer.from(publicKeyB64u, 'base64url');
  if (pubRaw.length !== 65 || pubRaw[0] !== 0x04) {
    throw new Error('Clé publique VAPID invalide (65 octets non compressés attendus).');
  }
  const x = pubRaw.subarray(1, 33).toString('base64url');
  const y = pubRaw.subarray(33, 65).toString('base64url');
  const keyObj = createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', x, y, d: privateKeyB64u },
    format: 'jwk'
  });

  const aud = new URL(endpoint).origin;
  const headerB64u = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const payloadB64u = Buffer.from(
    JSON.stringify({
      aud,
      exp: nowSec + 12 * 3600,
      sub: subject
    })
  ).toString('base64url');

  const signingInput = `${headerB64u}.${payloadB64u}`;
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: keyObj,
    dsaEncoding: 'ieee-p1363'
  });

  return `vapid t=${signingInput}.${signature.toString('base64url')}, k=${publicKeyB64u}`;
}

/**
 * Chiffre une charge utile Web Push selon RFC 8291 (`aes128gcm`).
 */
export function encryptWebPushPayload(
  plaintext: Buffer,
  uaPublicKeyB64u: string,
  authSecretB64u: string
): Buffer {
  const uaPublic = Buffer.from(uaPublicKeyB64u, 'base64url');
  const authSecret = Buffer.from(authSecretB64u, 'base64url');
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Clé publique client p256dh invalide.');
  }
  if (authSecret.length !== 16) {
    throw new Error('Secret client auth invalide.');
  }

  const asEcdh = createECDH('prime256v1');
  asEcdh.generateKeys();
  const asPublic = asEcdh.getPublicKey();
  const sharedSecret = asEcdh.computeSecret(uaPublic);

  const salt = randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'ascii'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));

  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12));

  // Délimiteur final d'enregistrement RFC 8188 (0x02)
  const padded = Buffer.concat([plaintext, Buffer.from([0x02])]);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(4096, 0);
  const header = Buffer.concat([salt, rsBuf, Buffer.from([asPublic.length]), asPublic]);
  return Buffer.concat([header, ciphertext]);
}

function encodeBoundedPayload(payload: WebPushPayload): Buffer {
  const build = (bodyText: string | undefined) =>
    Buffer.from(
      JSON.stringify({
        title: payload.title.slice(0, 120),
        body: bodyText ?? '',
        url: payload.url || '/inbox',
        tag: payload.tag || (payload.conversationId ? `luminae-conv-${payload.conversationId}` : 'luminae-push'),
        conversationId: payload.conversationId ?? null,
        badgeCount: typeof payload.badgeCount === 'number' ? payload.badgeCount : undefined
      }),
      'utf8'
    );

  let bodyText = (payload.body ?? '').trim().slice(0, 260);
  let buf = build(bodyText);
  // Plafond strict sous 4 Ko pour rester accepté par tous les serveurs Push (Apple/Mozilla/FCM).
  while (buf.byteLength > 3400 && bodyText.length > 20) {
    bodyText = bodyText.slice(0, Math.floor(bodyText.length * 0.7)) + '…';
    buf = build(bodyText);
  }
  return buf;
}

/**
 * Envoie une notification Web Push chiffrée vers un appareil abonné.
 * Signale `gone: true` sur HTTP 404/410 afin que l'appelant purge l'abonnement expiré.
 */
export async function sendWebPush(
  sub: WebPushSubscriptionInput,
  payload: WebPushPayload
): Promise<WebPushSendResult> {
  const cfg = getVapidConfig();
  if (!cfg) {
    return { ok: false, status: 503, gone: false, error: 'Clés VAPID non configurées.' };
  }

  const check = await validateSafeUrl(sub.endpoint, { allowHttp: false });
  if (!check.safe) {
    return { ok: false, status: 400, gone: false, error: check.reason };
  }

  try {
    const plaintext = encodeBoundedPayload(payload);
    const encrypted = encryptWebPushPayload(plaintext, sub.p256dh, sub.auth);
    const authHeader = buildVapidAuthHeader(
      sub.endpoint,
      cfg.subject,
      cfg.publicKey,
      cfg.privateKey
    );

    const res = await safeFetch(sub.endpoint, {
      method: 'POST',
      timeoutMs: 8000,
      maxSizeBytes: 64 * 1024,
      headers: {
        Authorization: authHeader,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high'
      },
      body: new Uint8Array(encrypted)
    });

    if (res.status === 404 || res.status === 410) {
      return { ok: false, status: res.status, gone: true, error: 'Abonnement expiré.' };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, gone: false, error: `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, gone: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur Web Push';
    return { ok: false, status: 500, gone: false, error: msg };
  }
}
