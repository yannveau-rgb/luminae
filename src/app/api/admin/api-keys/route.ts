import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getDefaultOrganization } from '@/lib/multi-brand';
import { generateRawApiKey, normalizeApiKeyScopes } from '@/lib/api-keys';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/api-keys
 * Liste les clés API REST de l'organisation (sans jamais exposer le hash).
 */
export async function GET() {
  try {
    await requireAdmin();
    const org = await getDefaultOrganization();
    if (!org) {
      return NextResponse.json({ keys: [] });
    }
    const { data, error } = await supabaseAdmin()
      .from('api_keys')
      .select('id, organization_id, brand_id, name, key_prefix, scopes, last_used_at, revoked_at, created_at')
      .eq('organization_id', org.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      return NextResponse.json({ keys: [], warning: 'Migration 0032 requise pour gérer les clés API.' });
    }
    return NextResponse.json({ keys: data ?? [] });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Impossible de charger les clés API.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/api-keys
 * Crée une nouvelle clé API et retourne la clé brute UNE SEULE FOIS.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const admin = await requireAdmin();
    const org = await getDefaultOrganization();
    if (!org) {
      return NextResponse.json({ error: 'Organisation introuvable.' }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const rawName = typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';
    if (!rawName) {
      return NextResponse.json({ error: 'Nom de clé requis.' }, { status: 400 });
    }

    const brandId = typeof body?.brand_id === 'string' && isUuid(body.brand_id) ? body.brand_id : null;
    const scopes = normalizeApiKeyScopes(body?.scopes);
    const { rawKey, prefix, hash } = generateRawApiKey();

    const { data, error } = await supabaseAdmin()
      .from('api_keys')
      .insert({
        organization_id: org.id,
        brand_id: brandId,
        name: rawName,
        key_prefix: prefix,
        key_hash: hash,
        scopes,
        created_by: admin.id
      })
      .select('id, organization_id, brand_id, name, key_prefix, scopes, last_used_at, revoked_at, created_at')
      .single();

    if (error || !data) {
      return NextResponse.json({ error: error?.message ?? 'Échec de création de la clé.' }, { status: 500 });
    }

    return NextResponse.json({ key: data, raw_key: rawKey }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Impossible de créer la clé API.' }, { status: 500 });
  }
}
