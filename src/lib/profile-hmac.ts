import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Vérification HMAC-SHA256 anti-usurpation de profil pour `window.Luminae.identify(...)`.
 *
 * Si `LUMINAE_IDENTITY_SECRET` est configuré dans Vercel :
 *   signature = HMAC-SHA256(secret, `${external_id}:${profile}:${issued_at}`)
 *   et `issued_at` doit dater de moins de 12 heures.
 * Si `LUMINAE_IDENTITY_SECRET` n'est pas défini (phase pilote / dev), la fonction
 * retourne `{ verified: false, strictEnforced: false }` afin de rester souple.
 */
export function verifyIdentitySignature(params: {
  externalId?: string | null;
  profile: string;
  issuedAt?: number | null;
  signature?: string | null;
  secretOverride?: string | null;
}): { verified: boolean; strictEnforced: boolean } {
  const secret = (params.secretOverride ?? process.env.LUMINAE_IDENTITY_SECRET ?? '').trim();
  if (!secret) {
    return { verified: false, strictEnforced: false };
  }

  const { externalId, profile, issuedAt, signature } = params;
  if (!externalId || !signature || typeof issuedAt !== 'number' || !Number.isFinite(issuedAt)) {
    return { verified: false, strictEnforced: true };
  }

  // Fenêtre de validité de 12 h (accepte secondes Unix ou millisecondes)
  const tsMs = issuedAt > 1e12 ? issuedAt : issuedAt * 1000;
  if (Math.abs(Date.now() - tsMs) > 12 * 3600 * 1000) {
    return { verified: false, strictEnforced: true };
  }

  const payload = `${externalId}:${profile}:${issuedAt}`;
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  try {
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature.trim().toLowerCase(), 'utf8');
    const ok = a.length === b.length && timingSafeEqual(a, b);
    return { verified: ok, strictEnforced: true };
  } catch {
    return { verified: false, strictEnforced: true };
  }
}
