import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { isPrivateOrReservedIp } from '@/lib/ssrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { invalidateMultiBrandCache, slugify } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';
import type { Database, Json } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';

function validatePublicHttpsUrl(raw: string): string | null | 'invalid' {
  const s = raw.trim();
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
  return 'invalid';
}

/** GET /api/admin/brands/[id] — fiche détaillée d'une marque (bots, sites, stats 30j). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const [{ data: brand }, { data: bots }, { data: sites }, { count: convCount }] = await Promise.all([
      db.from('brands').select('*').eq('id', id).maybeSingle(),
      db.from('bots').select('*').eq('brand_id', id).neq('status', 'archived').order('created_at', { ascending: true }),
      db.from('brand_sites').select('*').eq('brand_id', id).order('created_at', { ascending: true }),
      db.from('conversations').select('id', { count: 'exact', head: true }).eq('brand_id', id)
    ]);

    if (!brand) return NextResponse.json({ error: 'Marque introuvable.' }, { status: 404 });

    return NextResponse.json({
      brand,
      bots: bots ?? [],
      sites: sites ?? [],
      total_conversations: convCount ?? 0
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/brands/[id] GET]', err);
    return NextResponse.json({ error: 'Impossible de charger la marque.' }, { status: 500 });
  }
}

/** PATCH /api/admin/brands/[id] — mise à jour d'une marque (identité, statut, horaires, intégrations). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const { data: current } = await db.from('brands').select('*').eq('id', id).maybeSingle();
    if (!current) return NextResponse.json({ error: 'Marque introuvable.' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const patch: Database['public']['Tables']['brands']['Update'] = {};

    if (typeof body.name === 'string') {
      const clean = body.name.trim().slice(0, 80);
      if (!clean) return NextResponse.json({ error: 'Le nom de la marque ne peut pas être vide.' }, { status: 400 });
      patch.name = clean;
    }
    if (typeof body.slug === 'string' && body.slug.trim()) {
      patch.slug = slugify(body.slug, current.slug);
    }
    if (typeof body.description === 'string') patch.description = body.description.trim().slice(0, 1000) || null;
    if (typeof body.activity === 'string') patch.activity = body.activity.trim().slice(0, 150) || null;
    if (typeof body.primary_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.primary_color.trim())) {
      patch.primary_color = body.primary_color.trim();
    }
    if (typeof body.logo_url === 'string') {
      const validated = validatePublicHttpsUrl(body.logo_url);
      if (validated === 'invalid') {
        return NextResponse.json({ error: 'Le logo doit être une URL https publique.' }, { status: 400 });
      }
      patch.logo_url = validated;
    }
    if (typeof body.timezone === 'string' && body.timezone.trim()) {
      patch.timezone = body.timezone.trim().slice(0, 60);
    }
    if (typeof body.default_locale === 'string' && body.default_locale.trim()) {
      patch.default_locale = body.default_locale.trim().slice(0, 10);
    }
    if (body.business_hours !== undefined) {
      patch.business_hours = body.business_hours as Json;
    }
    if (body.integrations_config && typeof body.integrations_config === 'object') {
      patch.integrations_config = {
        ...((current.integrations_config as Record<string, unknown>) ?? {}),
        ...(body.integrations_config as Record<string, unknown>)
      } as Json;
    }
    if (body.status === 'active' || body.status === 'inactive' || body.status === 'archived') {
      patch.status = body.status;
      patch.archived_at = body.status === 'archived' ? new Date().toISOString() : null;
    }

    const { data: updated, error } = await db
      .from('brands')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);

    invalidateMultiBrandCache();
    return NextResponse.json({ brand: updated });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/brands/[id] PATCH]', err);
    return NextResponse.json({ error: 'La mise à jour de la marque a échoué.' }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/brands/[id]
 * Suppression protégée : refuse si la marque contient encore des conversations ou des bots actifs.
 * Propose la désactivation ou l'archivage (`?archive=1`).
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const archiveMode = new URL(req.url).searchParams.get('archive') === '1';

    const [{ data: brand }, { count: convCount }, { data: bots }, { count: siteCount }] = await Promise.all([
      db.from('brands').select('id, name').eq('id', id).maybeSingle(),
      db.from('conversations').select('id', { count: 'exact', head: true }).eq('brand_id', id),
      db.from('bots').select('id, is_default').eq('brand_id', id).neq('status', 'archived'),
      db.from('brand_sites').select('id', { count: 'exact', head: true }).eq('brand_id', id)
    ]);

    if (!brand) return NextResponse.json({ error: 'Marque introuvable.' }, { status: 404 });
    if ((bots ?? []).some((b) => b.is_default)) {
      return NextResponse.json(
        { error: 'La marque contenant l’assistant par défaut ne peut pas être supprimée.' },
        { status: 409 }
      );
    }

    if (archiveMode) {
      const now = new Date().toISOString();
      await Promise.all([
        db.from('brands').update({ status: 'archived', archived_at: now }).eq('id', id),
        db.from('bots').update({ status: 'archived', archived_at: now }).eq('brand_id', id),
        db.from('brand_sites').update({ is_active: false }).eq('brand_id', id)
      ]);
      invalidateMultiBrandCache();
      return NextResponse.json({ ok: true, archived: true });
    }

    if ((convCount ?? 0) > 0 || (bots ?? []).length > 0 || (siteCount ?? 0) > 0) {
      return NextResponse.json(
        {
          error:
            'Impossible de supprimer définitivement cette marque car elle possède des bots, sites ou conversations historiques. Désactivez-la ou archivez-la pour préserver l’historique.',
          hasDependencies: true,
          conversations: convCount ?? 0,
          bots: (bots ?? []).length,
          sites: siteCount ?? 0
        },
        { status: 409 }
      );
    }

    const { error } = await db.from('brands').delete().eq('id', id);
    if (error) throw new Error(error.message);

    invalidateMultiBrandCache();
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/brands/[id] DELETE]', err);
    return NextResponse.json({ error: 'La suppression a échoué.' }, { status: 500 });
  }
}
