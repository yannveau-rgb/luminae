import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { isPrivateOrReservedIp } from '@/lib/ssrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getDefaultOrganization, invalidateMultiBrandCache, slugify } from '@/lib/multi-brand';
import type { Json } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';

function validatePublicHttpsUrl(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  try {
    const parsed = new URL(s);
    const host = parsed.hostname.toLowerCase();
    const isLocal =
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      isPrivateOrReservedIp(host);
    if (parsed.protocol === 'https:' && !isLocal) return parsed.toString();
  } catch {}
  return undefined;
}

/**
 * GET /api/admin/brands
 * Liste toutes les marques (avec compteurs de sites, bots et conversations sur 30j).
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const db = supabaseAdmin();
    const includeArchived = new URL(req.url).searchParams.get('archived') === '1';

    let query = db.from('brands').select('*').order('created_at', { ascending: true });
    if (!includeArchived) query = query.neq('status', 'archived');
    const { data: brands, error } = await query;
    if (error) throw new Error(error.message);

    const since30 = new Date(Date.now() - 30 * 86400000).toISOString();
    const [{ data: bots }, { data: sites }, { data: recentConvs }] = await Promise.all([
      db.from('bots').select('id, brand_id, name, display_name, status, accent_color, is_default, tone').neq('status', 'archived'),
      db.from('brand_sites').select('id, brand_id, bot_id, name, domain, allowed_origins, path_prefix, is_active, public_key, verified_at'),
      db.from('conversations').select('id, brand_id, bot_id').gte('created_at', since30)
    ]);

    const items = (brands ?? []).map((b) => {
      const brandBots = (bots ?? []).filter((bt) => bt.brand_id === b.id);
      const brandSites = (sites ?? []).filter((st) => st.brand_id === b.id);
      const convCount = (recentConvs ?? []).filter((c) => c.brand_id === b.id).length;
      return {
        ...b,
        bots_count: brandBots.length,
        active_bots_count: brandBots.filter((bt) => bt.status === 'active').length,
        sites_count: brandSites.length,
        conversations_30d: convCount,
        bots: brandBots,
        sites: brandSites
      };
    });

    return NextResponse.json({ brands: items });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/brands GET]', err);
    return NextResponse.json({ error: 'Impossible de charger les marques.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/brands
 * Crée une nouvelle marque dans l'organisation (et un slug unique).
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const body = await req.json().catch(() => ({}));
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';
    if (!name) {
      return NextResponse.json({ error: 'Le nom de la marque est requis.' }, { status: 400 });
    }

    const org = await getDefaultOrganization();
    if (!org) {
      return NextResponse.json({ error: 'Organisation racine introuvable.' }, { status: 500 });
    }

    const db = supabaseAdmin();
    const baseSlug = slugify(typeof body?.slug === 'string' && body.slug.trim() ? body.slug : name, 'marque');
    let candidateSlug = baseSlug;
    for (let i = 2; i < 50; i++) {
      const { data: exists } = await db
        .from('brands')
        .select('id')
        .eq('organization_id', org.id)
        .eq('slug', candidateSlug)
        .maybeSingle();
      if (!exists) break;
      candidateSlug = `${baseSlug}-${i}`;
    }

    const primaryColor =
      typeof body?.primary_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.primary_color.trim())
        ? body.primary_color.trim()
        : '#0B7A6E';

    let logoUrl: string | null = null;
    if (body?.logo_url !== undefined) {
      const validated = validatePublicHttpsUrl(body.logo_url);
      if (validated === undefined) {
        return NextResponse.json({ error: 'Le logo doit être une URL https publique valide.' }, { status: 400 });
      }
      logoUrl = validated;
    }

    const { data: brand, error } = await db
      .from('brands')
      .insert({
        organization_id: org.id,
        name,
        slug: candidateSlug,
        description: typeof body?.description === 'string' ? body.description.trim().slice(0, 1000) || null : null,
        activity: typeof body?.activity === 'string' ? body.activity.trim().slice(0, 150) || null : null,
        logo_url: logoUrl,
        primary_color: primaryColor,
        status: body?.status === 'inactive' ? 'inactive' : 'active',
        default_locale: typeof body?.default_locale === 'string' ? body.default_locale.trim().slice(0, 10) || 'fr' : 'fr',
        timezone: typeof body?.timezone === 'string' ? body.timezone.trim().slice(0, 60) || 'Europe/Paris' : 'Europe/Paris',
        integrations_config: (body?.integrations_config && typeof body.integrations_config === 'object' ? body.integrations_config : {}) as Json
      })
      .select('*')
      .single();

    if (error || !brand) throw new Error(error?.message ?? 'Échec création marque');

    invalidateMultiBrandCache();
    return NextResponse.json({ brand }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/brands POST]', err);
    return NextResponse.json({ error: 'La marque n’a pas pu être créée.' }, { status: 500 });
  }
}
