/**
 * Validation et assainissement strict des URLs pour prévenir les attaques XSS
 * (notamment les schémas javascript:, data:, vbscript:) et les injections de liens.
 */

/**
 * Valide et normalise une URL HTTP ou HTTPS.
 * Rejette catégoriquement :
 * - Les schémas dangereux (javascript:, data:, vbscript:, file:, etc.)
 * - Les URLs dépassant 2048 caractères
 * - Les URLs contenant des identifiants utilisateur/mot de passe (user:pass@host)
 * - Les caractères d'échappement invisibles ou tabulations dans le schéma
 */
export function parseHttpUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;

  // Détection des tentatives d'obfuscation (ex: java\nscript: ou java\tscript:)
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto !== 'http:' && proto !== 'https:') {
      return null;
    }
    // Rejeter les identifiants embarqués pour éviter les attaques de spoofing
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Retourne une URL sécurisée pour les attributs href="" des liens HTML <a>.
 * Retourne `undefined` si l'URL est invalide ou utilise un schéma non http(s),
 * empêchant le navigateur d'exécuter du script au clic.
 */
export function safeHref(raw: unknown): string | undefined {
  const parsed = parseHttpUrl(raw);
  return parsed ? parsed.toString() : undefined;
}

/**
 * Nettoie et borne une chaîne de titre (ex. titre de page consulté).
 * Supprime les chevrons HTML et les retours à la ligne, limite la taille.
 */
export function sanitizeTitle(raw: unknown, maxLen = 120): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[<>\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}
