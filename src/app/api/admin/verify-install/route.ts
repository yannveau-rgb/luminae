import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 15;

/**
 * POST /api/admin/verify-install
 * Vérifie de façon rigoureuse et non factice la réalité de l'installation du widget :
 * 1. Tente de contacter l'URL fournie par le client (HTTP GET avec timeout)
 * 2. Vérifie la présence de la balise <script ... embed.js ...>
 * 3. Vérifie si le domaine hôte est couvert par WIDGET_ALLOWED_ORIGINS ou les réglages
 * 4. Contrôle si des sessions récentes ont été enregistrées pour cette URL
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const siteUrl = (body.url ?? '').toString().trim();

    if (!siteUrl || !/^https?:\/\//i.test(siteUrl)) {
      return NextResponse.json({
        success: false,
        error: 'Veuillez saisir une URL de site web complète commençant par http:// ou https://'
      }, { status: 400 });
    }

    const parsedTarget = new URL(siteUrl);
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

    // 2. Recherche si des visites récentes portent cette URL
    const { data: recentSessions } = await db
      .from('conversations')
      .select('id, created_at, source_url')
      .ilike('source_url', `%${targetHost}%`)
      .order('created_at', { ascending: false })
      .limit(1);

    const hasTrafficRecord = (recentSessions ?? []).length > 0;

    // 3. Scan HTTP en direct du site web client
    let htmlFoundScript = false;
    let fetchError: string | null = null;
    let httpStatus = 0;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000); // 8s max

      const pageRes = await fetch(siteUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; Luminae-Bot-Verifier/1.0; +https://luminae.vercel.app)'
        },
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      httpStatus = pageRes.status;
      if (pageRes.ok) {
        const html = await pageRes.text();
        htmlFoundScript =
          html.includes('embed.js') ||
          html.includes('luminae-frame') ||
          html.includes('data-luminae-src') ||
          html.includes('luminae-launcher');
      }
    } catch (err: any) {
      fetchError = err.name === 'AbortError' ? 'Délai d’attente dépassé (timeout 8s)' : (err.message || 'Impossible de joindre le site');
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
  } catch (err: any) {
    console.error('[verify-install]', err);
    return NextResponse.json({
      success: false,
      error: 'Erreur lors de la vérification : ' + (err.message || '')
    }, { status: 500 });
  }
}
