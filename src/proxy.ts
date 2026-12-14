import { NextResponse, type NextRequest } from 'next/server';
import { getSiteByPublicKey } from '@/lib/multi-brand';
import { normalizeOrigin } from '@/lib/widget-context-pure';

const SUPABASE_ORIGIN = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const CSP_ENABLED = process.env.NODE_ENV === 'production';

function buildWidgetCsp(allowedFrameAncestors: string[]): string | null {
  if (!CSP_ENABLED) return null;
  const supabaseWs = SUPABASE_ORIGIN.replace(/^https:/, 'wss:');
  const ancestors = ["'self'", ...allowedFrameAncestors].join(' ');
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
    `frame-ancestors ${ancestors}`,
    'upgrade-insecure-requests'
  ].join('; ');
}

function parseEnvOrigins(): string[] {
  return (process.env.WIDGET_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => normalizeOrigin(o))
    .filter((o): o is string => Boolean(o));
}

/**
 * Proxy Next.js 16 sur `/widget` :
 * Pose dynamiquement `Content-Security-Policy` avec `frame-ancestors`
 * limité aux origines autorisées du site (`?key=lum_pk_...`).
 * Sans clé valide ou si le site/bot/marque est inactif → `'self'` uniquement (fail-closed).
 */
export async function proxy(request: NextRequest) {
  const response = NextResponse.next();
  const key = (request.nextUrl.searchParams.get('key') ?? '').trim();

  let frameOrigins: string[] = [];
  if (key) {
    try {
      const resolved = await getSiteByPublicKey(key);
      if (
        resolved &&
        resolved.site.is_active &&
        resolved.brand.status === 'active' &&
        resolved.bot.status === 'active'
      ) {
        const cleaned = (resolved.site.allowed_origins ?? [])
          .map((o) => {
            const trimmed = (o ?? '').trim().toLowerCase();
            if (trimmed.includes('*.')) return trimmed;
            return normalizeOrigin(trimmed);
          })
          .filter((o): o is string => Boolean(o));
        frameOrigins = Array.from(new Set(cleaned));
      }
    } catch {
      // Fail-closed : seul 'self' reste autorisé si la résolution échoue.
      frameOrigins = [];
    }
  } else {
    frameOrigins = parseEnvOrigins();
  }

  const csp = buildWidgetCsp(frameOrigins);
  if (csp) {
    response.headers.set('Content-Security-Policy', csp);
  }
  return response;
}

export const config = {
  matcher: '/widget'
};
