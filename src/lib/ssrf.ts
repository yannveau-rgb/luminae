/**
 * Protection contre les attaques Server-Side Request Forgery (SSRF).
 * Valide les URLs externes, résout les adresses IP et bloque tout accès aux plages
 * privées, locales, de boucle locale, CGNAT, métadonnées cloud et IPv6 réservées.
 */

import dns from 'dns';
import net from 'net';

export interface SafeFetchOptions extends RequestInit {
  timeoutMs?: number;
  maxSizeBytes?: number;
  allowHttp?: boolean;
  maxRedirects?: number;
  allowedContentTypes?: string[];
}

/**
 * Détermine si une adresse IPv4 (sous forme de 4 entiers [0-255]) appartient
 * à une plage privée, réservée ou locale.
 */
function isPrivateIPv4(octets: number[]): boolean {
  const [a, b] = octets;
  // 0.0.0.0/8 (réseau courant)
  if (a === 0) return true;
  // 10.0.0.0/8 (privé RFC 1918)
  if (a === 10) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 100.64.0.0/10 (CGNAT RFC 6598)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 169.254.0.0/16 (link-local & métadonnées AWS/GCP/Azure)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (privé RFC 1918)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 (privé RFC 1918)
  if (a === 192 && b === 168) return true;
  // 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 (TEST-NET)
  if (a === 192 && b === 0 && octets[2] === 2) return true;
  if (a === 198 && b === 51 && octets[2] === 100) return true;
  if (a === 203 && b === 0 && octets[2] === 113) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (réservé)
  if (a >= 224) return true;
  return false;
}

/**
 * Décode une adresse IPv4 exprimée sous diverses formes (décimale pure, hexadécimale, octale).
 */
function parseIPv4(ipStr: string): number[] | null {
  // Format standard à 4 points
  const parts = ipStr.split('.');
  if (parts.length === 4) {
    const nums: number[] = [];
    for (const p of parts) {
      if (!/^\d+$/.test(p)) return null;
      const n = Number(p);
      if (n < 0 || n > 255) return null;
      nums.push(n);
    }
    return nums;
  }
  // Format décimal brut unique (ex: 2130706433 pour 127.0.0.1)
  if (/^\d+$/.test(ipStr)) {
    const raw = Number(ipStr);
    if (raw >= 0 && raw <= 0xffffffff) {
      return [
        (raw >>> 24) & 0xff,
        (raw >>> 16) & 0xff,
        (raw >>> 8) & 0xff,
        raw & 0xff
      ];
    }
  }
  // Format hexadécimal (ex: 0x7f000001)
  if (/^0x[0-9a-f]+$/i.test(ipStr)) {
    const raw = parseInt(ipStr, 16);
    if (!isNaN(raw) && raw >= 0 && raw <= 0xffffffff) {
      return [
        (raw >>> 24) & 0xff,
        (raw >>> 16) & 0xff,
        (raw >>> 8) & 0xff,
        raw & 0xff
      ];
    }
  }
  return null;
}

/**
 * Vérifie si une adresse IP (IPv4 ou IPv6) est privée, réservée ou non routable sur Internet.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const cleanIp = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');

  // 1. Détection IPv4 directe ou alternative
  const v4 = parseIPv4(cleanIp);
  if (v4) {
    return isPrivateIPv4(v4);
  }

  // 2. Détection IPv6
  if (net.isIPv6(cleanIp)) {
    // Loopback ::1 ou non spécifié ::
    if (cleanIp === '::1' || cleanIp === '::' || /^0*:0*:0*:0*:0*:0*:0*:0*1?$/i.test(cleanIp)) return true;

    // IPv4-mapped IPv6 format décimal pointé (ex: ::ffff:127.0.0.1) ou IPv4-compatible (::127.0.0.1)
    const v4MappedDotted = cleanIp.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/i);
    if (v4MappedDotted) {
      return isPrivateOrReservedIp(v4MappedDotted[1]);
    }

    // IPv4-mapped IPv6 ou IPv4-compatible normalisé en hexadécimal par WHATWG URL (ex: ::ffff:7f00:1 ou ::ffff:a9fe:a9fe)
    const v4MappedHex = cleanIp.match(/^(?:0*:){0,5}(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (v4MappedHex) {
      const hi = parseInt(v4MappedHex[1], 16);
      const lo = parseInt(v4MappedHex[2], 16);
      return isPrivateIPv4([(hi >>> 8) & 0xff, hi & 0xff, (lo >>> 8) & 0xff, lo & 0xff]);
    }

    // Link-local fe80::/10
    if (/^fe[89ab][0-9a-f]:/i.test(cleanIp)) return true;

    // Unique Local Address fc00::/7 (fc00:: - fdff::)
    if (/^f[cd][0-9a-f]{2}:/i.test(cleanIp)) return true;

    // Multicast ff00::/8
    if (/^ff[0-9a-f]{2}:/i.test(cleanIp)) return true;

    // Discard prefix 100::/64
    if (/^100::/i.test(cleanIp)) return true;

    // Mécanismes de transition IPv6 pouvant encapsuler des IPv4 internes :
    // NAT64 (64:ff9b::/96), 6to4 (2002::/16), Teredo (2001:0000::/32), Documentation (2001:db8::/32)
    if (/^64:ff9b:/i.test(cleanIp)) return true;
    if (/^2002:/i.test(cleanIp)) return true;
    if (/^2001:(?:0{1,4}|db8):/i.test(cleanIp)) return true;

    return false;
  }

  return false;
}

/**
 * Valide si une URL cible peut être contactée de manière sécurisée (pas de SSRF).
 */
export async function validateSafeUrl(
  urlStr: string,
  options: { allowHttp?: boolean } = {}
): Promise<{ safe: boolean; reason?: string; url?: URL; resolvedIps?: string[] }> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { safe: false, reason: 'URL syntaxiquement invalide' };
  }

  // Vérification de la longueur maximale
  if (urlStr.length > 2048) {
    return { safe: false, reason: 'URL trop longue (maximum 2048 caractères)' };
  }

  // Vérification du protocole
  const allowedProtocols = options.allowHttp ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    return {
      safe: false,
      reason: `Protocole non autorisé (${parsed.protocol}). Seul ${allowedProtocols.join(' ou ')} est accepté.`
    };
  }

  // Refus des identifiants (user:pass@host)
  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'Les identifiants dans l’URL sont interdits' };
  }

  // Ports autorisés uniquement
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  if (port !== 80 && port !== 443) {
    return { safe: false, reason: `Port non standard interdit (${port})` };
  }

  const hostname = parsed.hostname.toLowerCase();

  // Rejet immédiat des alias locaux
  if (
    hostname === 'localhost' ||
    hostname === 'localhost.localdomain' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return { safe: false, reason: 'Hôte local interdit' };
  }

  // Si le nom d'hôte est directement une IP
  if (isPrivateOrReservedIp(hostname)) {
    return { safe: false, reason: 'Adresse IP privée ou réservée interdite' };
  }

  // Résolution DNS pour valider toutes les adresses IP associées
  try {
    const lookupResults = await dns.promises.lookup(hostname, { all: true });
    if (!lookupResults || lookupResults.length === 0) {
      return { safe: false, reason: 'Résolution DNS impossible (domaine introuvable)' };
    }

    const resolvedIps = lookupResults.map((r) => r.address);
    for (const res of lookupResults) {
      if (isPrivateOrReservedIp(res.address)) {
        return {
          safe: false,
          reason: `L’hôte résout vers une adresse IP interne interdite (${res.address})`,
          resolvedIps
        };
      }
    }

    return { safe: true, url: parsed, resolvedIps };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Échec DNS';
    return { safe: false, reason: `Erreur lors de la résolution DNS : ${msg}` };
  }
}

/**
 * Lit un flux ReadableStream en imposant une limite stricte en octets (anti-OOM sur chunked).
 */
async function readBoundedStream(response: Response, maxSizeBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxSizeBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Réponse trop volumineuse (> ${maxSizeBytes} octets)`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Effectue un appel fetch() sécurisé contre les attaques SSRF :
 * - Schéma et ports stricts (HTTPS de préférence, HTTP si activé, 80/443 uniquement)
 * - Résolution DNS préalable avec interdiction formelle des IPs privées et métadonnées
 * - Suivi manuel des redirections avec validation SSRF à chaque saut (max 3 sauts)
 * - Timeout strict avec AbortController couvrant l'en-tête ET la lecture du flux
 * - Limitation de la taille réelle du flux (anti-OOM même sans en-tête Content-Length)
 */
export async function safeFetch(
  urlStr: string,
  options: SafeFetchOptions = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxSizeBytes = options.maxSizeBytes ?? 2 * 1024 * 1024; // 2 Mo
  const maxRedirects = options.maxRedirects ?? 3;
  let currentUrl = urlStr;
  let currentOptions: RequestInit = { ...options };
  let redirectsCount = 0;

  while (redirectsCount <= maxRedirects) {
    const validation = await validateSafeUrl(currentUrl, { allowHttp: options.allowHttp });
    if (!validation.safe) {
      throw new Error(`Accès refusé pour des raisons de sécurité : ${validation.reason}`);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(currentUrl, {
        ...currentOptions,
        redirect: 'manual',
        signal: controller.signal
      });

      // Gestion sécurisée des redirections HTTP (301, 302, 303, 307, 308)
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        clearTimeout(timeoutId);
        const location = response.headers.get('location');
        if (!location) {
          throw new Error('Redirection sans en-tête Location valide');
        }
        const prevOrigin = new URL(currentUrl).origin;
        const nextUrlObj = new URL(location, currentUrl);
        currentUrl = nextUrlObj.toString();

        // En cas de 301/302/303, basculer sur GET sans corps ; en cas de changement d'origine, retirer les en-têtes sensibles
        if ([301, 302, 303].includes(response.status)) {
          currentOptions = { ...currentOptions, method: 'GET', body: undefined };
        }
        if (nextUrlObj.origin !== prevOrigin) {
          currentOptions = { ...currentOptions, headers: undefined };
        }
        redirectsCount++;
        continue;
      }

      // Vérification du Content-Type si exigé
      if (options.allowedContentTypes && options.allowedContentTypes.length > 0) {
        const contentType = response.headers.get('content-type') || '';
        const isAllowed = options.allowedContentTypes.some((t) => contentType.toLowerCase().includes(t.toLowerCase()));
        if (!isAllowed) {
          clearTimeout(timeoutId);
          throw new Error(`Type de contenu inattendu (${contentType})`);
        }
      }

      // Vérification de la taille annoncée
      const contentLengthHeader = response.headers.get('content-length');
      if (contentLengthHeader && Number(contentLengthHeader) > maxSizeBytes) {
        clearTimeout(timeoutId);
        throw new Error(`Réponse trop volumineuse (${contentLengthHeader} octets, max ${maxSizeBytes} octets)`);
      }

      // Lecture bornée du flux sous protection du timeout (évite les OOM sur Transfer-Encoding: chunked)
      const boundedBytes = await readBoundedStream(response, maxSizeBytes);
      clearTimeout(timeoutId);

      return new Response(Buffer.from(boundedBytes), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
      });
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      if (err instanceof Error) {
        if (err.name === 'AbortError') {
          throw new Error(`Délai d’attente dépassé (timeout ${timeoutMs}ms)`);
        }
        throw err;
      }
      throw new Error('Échec de la requête réseau sécurisée');
    }
  }

  throw new Error(`Nombre maximal de redirections dépassé (${maxRedirects})`);
}
