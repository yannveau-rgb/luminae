/**
 * Configuration Next.js — en-têtes de sécurité.
 *
 * Deux surfaces aux besoins opposés :
 *  - /widget est chargé en iframe sur les sites clients : sa CSP dynamique
 *    (`frame-ancestors` fail-closed sur `'self'` par défaut) est posée par `src/proxy.ts`.
 *  - tout le reste (back-office agent, administration) ne doit jamais être cadré.
 */

const SUPABASE_ORIGIN = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';

/**
 * La CSP n'est posée qu'en production : en développement, le rechargement à
 * chaud de Next ouvre un WebSocket vers localhost que `connect-src 'self'` ne
 * couvre pas de façon fiable selon les navigateurs, ce qui casserait le HMR.
 * Les autres en-têtes, eux, s'appliquent partout.
 */
const CSP_ENABLED = process.env.NODE_ENV === 'production';

/**
 * Politique de sécurité du contenu.
 *
 * `script-src` conserve 'unsafe-inline' : l'App Router injecte des scripts
 * inline pour l'hydratation, et les bloquer casserait le rendu. La CSP
 * verrouille donc surtout l'exfiltration (connect-src), les injections de
 * balise (object-src, base-uri) et le détournement de formulaire — c'est une
 * défense en profondeur, pas une barrière anti-XSS à elle seule. Pour un vrai
 * verrou, l'étape suivante est un nonce par requête posé dans un middleware.
 */
function contentSecurityPolicy() {
  if (!CSP_ENABLED) return null;
  const supabaseWs = SUPABASE_ORIGIN.replace(/^https:/, 'wss:');
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `img-src 'self' data: blob: https: ${SUPABASE_ORIGIN}`.trim(),
    `media-src 'self' blob: ${SUPABASE_ORIGIN}`.trim(),
    `connect-src 'self' https://speed.cloudflare.com ${SUPABASE_ORIGIN} ${supabaseWs}`.trim(),
    "frame-src 'self' https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests'
  ].join('; ');
}

/** En-têtes appliqués partout. */
const BASE_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=*, microphone=*, display-capture=*, geolocation=(), payment=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }
];

/** Écarte les en-têtes dont la valeur est nulle (CSP désactivée en dev). */
function headerSet(...entries) {
  return entries.flat().filter((h) => h && h.value);
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        // La CSP dynamique (`frame-ancestors` par site via `?key=`) est posée par `src/proxy.ts`.
        source: '/widget',
        headers: headerSet(BASE_HEADERS)
      },
      {
        source: '/embed.js',
        headers: headerSet(BASE_HEADERS, { key: 'Cache-Control', value: 'public, max-age=300' })
      },
      {
        // Back-office et pages publiques : jamais cadrables.
        source: '/((?!widget$|embed\\.js$).*)',
        headers: headerSet(
          BASE_HEADERS,
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: contentSecurityPolicy() }
        )
      }
    ];
  }
};

export default nextConfig;
