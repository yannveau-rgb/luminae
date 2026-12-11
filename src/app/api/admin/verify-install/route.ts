import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { safeFetch } from '@/lib/ssrf';
import { enforce } from '@/lib/rate-limit';
import { escapeIlikePattern, isUuid } from '@/lib/utils';
import { isOriginAllowed } from '@/lib/widget-context-pure';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

/**
 * POST /api/admin/verify-install
 * Vérifie la réalité de l'installation du widget sur une URL cible (et si `siteId` est
 * fourni, vérifie la présence de sa `public_key` et l'autorisation dans `brand_sites.allowed_origins`).
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ success: false, error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    let agent;
    try {
      agent = await requireAdmin();
    } catch (err: unknown) {
      if (err instanceof AuthError) {
        return NextResponse.json({ success: false, error: err.message }, { status: err.status });
      }
      return NextResponse.json({ success: false, error: 'Accès réservé aux administrateurs.' }, { status: 403 });
    }

    const rateLimitBlocked = await enforce({ action: 'verify_install', limit: 15, windowSeconds: 300 }, req, agent.id);
    if (rateLimitBlocked) return rateLimitBlocked;

    const body = await req.json().catch(() => ({}));
    const siteUrl = (body.url ?? '').toString().trim();
    const siteId = typeof body.siteId === 'string' && isUuid(body.siteId) ? body.siteId : null;

    if (!siteUrl || !/^https?:\/\//i.test(siteUrl)) {
      return NextResponse.json({
        success: false,
        error: 'Veuillez saisir une URL de site web complète commençant par http:// ou https://'
      }, { status: 400 });
    }

    let parsedTarget: URL;
    try {
      parsedTarget = new URL(siteUrl);
    } catch {
      return NextResponse.json({
        success: false,
        error: 'URL syntaxiquement invalide.'
      }, { status: 400 });
    }

    const targetHost = parsedTarget.hostname.toLowerCase();
    const db = supabaseAdmin();

    const siteRow = siteId
      ? (await db.from('brand_sites').select('*').eq('id', siteId).maybeSingle()).data
      : null;

    const isDomainAllowed = siteRow
      ? isOriginAllowed(parsedTarget.origin, siteRow.allowed_origins ?? [])
      : true;

    const escapedHost = escapeIlikePattern(targetHost);
    let sessionQuery = db
      .from('conversations')
      .select('id, created_at, source_url')
      .ilike('source_url', `%${escapedHost}%`)
      .order('created_at', { ascending: false })
      .limit(1);
    if (siteRow) {
      sessionQuery = sessionQuery.eq('bot_id', siteRow.bot_id);
    }
    const { data: recentSessions } = await sessionQuery;
    const hasTrafficRecord = (recentSessions ?? []).length > 0;

    let htmlFoundScript = false;
    let htmlFoundKey = false;
    let fetchError: string | null = null;
    let httpStatus = 0;

    try {
      const pageRes = await safeFetch(siteUrl, {
        allowHttp: true,
        timeoutMs: 8000,
        maxSizeBytes: 1024 * 1024,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; Luminae-Bot-Verifier/1.0; +https://luminae.vercel.app)'
        }
      });

      httpStatus = pageRes.status;
      if (pageRes.ok) {
        const html = await pageRes.text();
        htmlFoundScript =
          html.includes('embed.js') ||
          html.includes('luminae-frame') ||
          html.includes('data-luminae-src') ||
          html.includes('luminae-launcher');
        htmlFoundKey = siteRow ? html.includes(siteRow.public_key) : true;
      }
    } catch (err: unknown) {
      fetchError = err instanceof Error ? err.message : 'Impossible de joindre le site en toute sécurité';
    }

    const verified = (htmlFoundScript && htmlFoundKey) || hasTrafficRecord;
    if (verified && siteRow) {
      await db.from('brand_sites').update({ verified_at: new Date().toISOString() }).eq('id', siteRow.id);
    }

    return NextResponse.json({
      success: true,
      verified,
      targetUrl: siteUrl,
      targetHost,
      httpStatus,
      htmlFoundScript,
      htmlFoundKey,
      hasTrafficRecord,
      isDomainAllowed,
      fetchError,
      message: verified
        ? '🎉 Le widget Luminae a été détecté et validé avec succès sur votre site !'
        : htmlFoundScript && !htmlFoundKey
          ? 'Le script embed.js est présent, mais la clé data-luminae-key de ce site n’a pas été détectée.'
          : 'Le script Luminae n’a pas pu être détecté sur cette page. Vérifiez son placement avant la balise </body>.'
    });
  } catch (err: unknown) {
    console.error('[verify-install]', err);
    return NextResponse.json({
      success: false,
      error: 'Erreur lors de la vérification de l’installation.'
    }, { status: 500 });
  }
}
