import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { safeFetch } from '@/lib/ssrf';
import { enforce } from '@/lib/rate-limit';
import { escapeIlikePattern } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

/**
 * POST /api/admin/verify-install
 * Vérifie de façon rigoureuse et non factice la réalité de l'installation du widget :
 * 1. Authentification stricte requise (administrateur uniquement, SEC-1)
 * 2. Limitation de débit pour éviter les abus de sonde
 * 3. Tente de contacter l'URL fournie par le client avec protection anti-SSRF stricte (safeFetch)
 * 4. Vérifie la présence de la balise <script ... embed.js ...>
 * 5. Vérifie si le domaine hôte est couvert par WIDGET_ALLOWED_ORIGINS ou les réglages
 * 6. Contrôle si des sessions récentes ont été enregistrées pour cette URL (avec motif ILIKE échappé)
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

    // Quota : 15 vérifications / 5 min par administrateur
    const rateLimitBlocked = await enforce({ action: 'verify_install', limit: 15, windowSeconds: 300 }, req, agent.id);
    if (rateLimitBlocked) return rateLimitBlocked;

    const body = await req.json().catch(() => ({}));
    const siteUrl = (body.url ?? '').toString().trim();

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

    // 1. Contrôle des domaines autorisés
    const envOrigins = (process.env.WIDGET_ALLOWED_ORIGINS || '')
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);

    const { data: sRow } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
    const store = (sRow?.suggestions && typeof sRow.suggestions === 'object' && !Array.isArray(sRow.suggestions))
      ? (sRow.suggestions as Record<string, unknown>)
      : {};
    const securitySettings = (store.security ?? {}) as Record<string, unknown>;
    const customAllowed = (typeof securitySettings.allowed_domains === 'string' ? securitySettings.allowed_domains : '')
      .split(',')
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);

    const isWildcard = envOrigins.includes('*') || customAllowed.includes('*') || (envOrigins.length === 0 && customAllowed.length === 0);
    const isDomainAllowed = isWildcard || envOrigins.includes(targetHost) || customAllowed.includes(targetHost);

    // 2. Recherche si des visites récentes portent cette URL (motif ILIKE échappé contre injection SQL)
    const escapedHost = escapeIlikePattern(targetHost);
    const { data: recentSessions } = await db
      .from('conversations')
      .select('id, created_at, source_url')
      .ilike('source_url', `%${escapedHost}%`)
      .order('created_at', { ascending: false })
      .limit(1);

    const hasTrafficRecord = (recentSessions ?? []).length > 0;

    // 3. Scan HTTP en direct du site web client avec protection anti-SSRF (safeFetch)
    let htmlFoundScript = false;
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
      }
    } catch (err: unknown) {
      fetchError = err instanceof Error ? err.message : 'Impossible de joindre le site en toute sécurité';
    }

    // Diagnostic final
    const verified = htmlFoundScript || hasTrafficRecord;

    return NextResponse.json({
      success: true,
      verified,
      targetUrl: siteUrl,
      targetHost,
      httpStatus,
      htmlFoundScript,
      hasTrafficRecord,
      isDomainAllowed,
      fetchError,
      message: verified
        ? '🎉 Le widget Luminae a été détecté et validé avec succès sur votre site !'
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
