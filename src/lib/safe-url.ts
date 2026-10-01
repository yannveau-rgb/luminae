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

/**
 * Formate un message d'événement de navigation enrichi pour le fil de conversation.
 * Ex: `🧭 Page consultée : https://example.com/produits/sac-cuir · « Sac en cuir élégant »`
 */
export function formatNavigationEvent(url: string, title?: string | null): string {
  const cleanTitle = sanitizeTitle(title, 120);
  return cleanTitle
    ? `🧭 Page consultée : ${url} · « ${cleanTitle} »`
    : `🧭 Page consultée : ${url}`;
}

export interface NavigationDetails {
  url: string;
  title: string | null;
  hostname: string;
  pathname: string;
  search: string;
}

/**
 * Analyse le contenu d'un message système pour extraire les informations de navigation
 * (URL complète, titre, chemin d'accès, paramètres de recherche, domaine).
 */
export function parseNavigationDetails(content: string): NavigationDetails | null {
  if (!content) return null;
  const isNav = content.startsWith('🧭') || content.includes('Page consultée');
  if (!isNav) return null;

  // Extraction de l'URL HTTP(S)
  const urlMatch = content.match(/https?:\/\/[^\s·«"]+/);
  if (!urlMatch) return null;

  const rawUrl = urlMatch[0];
  const parsed = parseHttpUrl(rawUrl);
  if (!parsed) return null;

  // Extraction éventuelle du titre entre guillemets français « ... »
  const titleMatch = content.match(/·\s*«\s*([^»]+)\s*»/);
  const title = titleMatch ? sanitizeTitle(titleMatch[1], 120) : null;

  return {
    url: parsed.toString(),
    title,
    hostname: parsed.hostname,
    pathname: parsed.pathname,
    search: parsed.search
  };
}
