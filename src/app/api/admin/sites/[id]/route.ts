import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { generatePublicKey, invalidateMultiBrandCache } from '@/lib/multi-brand';
import { normalizeOrigin } from '@/lib/widget-context-pure';
import { isUuid } from '@/lib/utils';
import type { Database } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/sites/[id] — modifie un site / point d'entrée ou régénère sa clé publique. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant site invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const { data: current } = await db.from('brand_sites').select('*').eq('id', id).maybeSingle();
    if (!current) return NextResponse.json({ error: 'Site introuvable.' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const patch: Database['public']['Tables']['brand_sites']['Update'] = {};

    if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 80);
    if (typeof body.domain === 'string' && body.domain.trim()) {
      const raw = body.domain.trim().toLowerCase();
      try {
        patch.domain = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase();
      } catch {
        patch.domain = raw.split('/')[0].slice(0, 180);
      }
    }
    if (typeof body.bot_id === 'string' && isUuid(body.bot_id)) {
      const { data: bot } = await db.from('bots').select('id, brand_id').eq('id', body.bot_id).maybeSingle();
      if (!bot || bot.brand_id !== current.brand_id) {
        return NextResponse.json({ error: 'Le bot sélectionné n’appartient pas à cette marque.' }, { status: 400 });
      }
      patch.bot_id = body.bot_id;
    }
    if (body.allowed_origins !== undefined) {
      const list: string[] = Array.isArray(body.allowed_origins)
        ? body.allowed_origins.filter((v: unknown): v is string => typeof v === 'string')
        : typeof body.allowed_origins === 'string'
          ? body.allowed_origins.split(/[\n,]+/)
          : [];
      patch.allowed_origins = Array.from(
        new Set(
          list
            .map((entry) => {
              const s = entry.trim().toLowerCase().replace(/\/+$/, '');
              if (!s) return '';
              if (s.includes('*.')) return s;
              return normalizeOrigin(s) ?? '';
            })
            .filter(Boolean)
        )
      ).slice(0, 20);
    }
    if (body.path_prefix !== undefined) {
      const rawPrefix = typeof body.path_prefix === 'string' ? body.path_prefix.trim() : '';
      patch.path_prefix = rawPrefix
        ? (rawPrefix.startsWith('/') ? rawPrefix : `/${rawPrefix}`).slice(0, 100)
        : null;
    }
    if (typeof body.is_active === 'boolean') patch.is_active = body.is_active;
    if (body.regenerate_key === true) patch.public_key = generatePublicKey();
    if (typeof body.identity_secret === 'string') {
      patch.identity_secret = body.identity_secret.trim() || null;
    }

    const { data: updated, error } = await db
      .from('brand_sites')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);

    invalidateMultiBrandCache(current.bot_id, current.public_key);
    return NextResponse.json({ site: updated });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/sites/[id] PATCH]', err);
    return NextResponse.json({ error: 'La mise à jour du site a échoué.' }, { status: 500 });
  }
}

/** DELETE /api/admin/sites/[id] — supprime un point d'entrée. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant site invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const { data: current } = await db.from('brand_sites').select('id, bot_id, public_key').eq('id', id).maybeSingle();
    if (!current) return NextResponse.json({ error: 'Site introuvable.' }, { status: 404 });

    const { error } = await db.from('brand_sites').delete().eq('id', id);
    if (error) throw new Error(error.message);

    invalidateMultiBrandCache(current.bot_id, current.public_key);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/sites/[id] DELETE]', err);
    return NextResponse.json({ error: 'La suppression du site a échoué.' }, { status: 500 });
  }
}
