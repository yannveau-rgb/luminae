import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { listCollectionsWithStats, syncCollectionBots } from '@/lib/collections';
import { getDefaultOrganization } from '@/lib/multi-brand';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/collections
 * Liste les collections de connaissances avec leurs statistiques et les marques/bots disponibles pour la grille.
 */
export async function GET() {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();
    const [collections, { data: brands }, { data: bots }] = await Promise.all([
      listCollectionsWithStats(),
      db.from('brands').select('id, name, primary_color, status').neq('status', 'archived').order('created_at', { ascending: true }),
      db
        .from('bots')
        .select('id, brand_id, name, display_name, status, accent_color')
        .neq('status', 'archived')
        .order('created_at', { ascending: true })
    ]);

    const brandOptions = (brands ?? []).map((br) => ({
      id: br.id,
      name: br.name,
      primary_color: br.primary_color || '#0B7A6E',
      bots: (bots ?? [])
        .filter((bt) => bt.brand_id === br.id)
        .map((bt) => ({
          id: bt.id,
          name: bt.name,
          display_name: bt.display_name || bt.name,
          accent_color: bt.accent_color || br.primary_color || '#0B7A6E'
        }))
    }));

    return NextResponse.json({ collections, brands: brandOptions });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/collections GET]', err);
    return NextResponse.json({ error: 'Impossible de charger les collections.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/collections
 * Crée une collection de connaissances (liée à une marque ou partagée entre plusieurs marques par attribution).
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const rawName = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    if (!rawName) {
      return NextResponse.json({ error: 'Le nom de la collection est requis.' }, { status: 400 });
    }
    const description = typeof body.description === 'string' ? body.description.trim().slice(0, 240) : '';
    const isPublicHelpCenter = body.is_public_help_center === undefined ? true : Boolean(body.is_public_help_center);

    const db = supabaseAdmin();
    let brandId: string | null = null;
    if (typeof body.brand_id === 'string' && body.brand_id.trim()) {
      if (!isUuid(body.brand_id.trim())) {
        return NextResponse.json({ error: 'Marque invalide.' }, { status: 400 });
      }
      const { data: brandRow } = await db.from('brands').select('id').eq('id', body.brand_id.trim()).maybeSingle();
      if (!brandRow) {
        return NextResponse.json({ error: 'Marque introuvable.' }, { status: 404 });
      }
      brandId = brandRow.id;
    }

    const org = await getDefaultOrganization();
    if (!org) {
      return NextResponse.json({ error: 'Organisation introuvable.' }, { status: 500 });
    }

    const { data: inserted, error } = await db
      .from('knowledge_collections')
      .insert({
        organization_id: org.id,
        brand_id: brandId,
        name: rawName,
        description,
        is_public_help_center: isPublicHelpCenter
      })
      .select('id')
      .single();

    if (error || !inserted) {
      throw new Error(error?.message ?? 'Création impossible');
    }

    if (Array.isArray(body.bot_ids)) {
      await syncCollectionBots(inserted.id, body.bot_ids);
    }

    const all = await listCollectionsWithStats();
    const created = all.find((c) => c.id === inserted.id) ?? null;
    return NextResponse.json({ collection: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/collections POST]', err);
    return NextResponse.json({ error: 'Impossible de créer la collection.' }, { status: 500 });
  }
}
