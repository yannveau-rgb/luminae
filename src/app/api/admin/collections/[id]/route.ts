import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { listCollectionsWithStats, syncCollectionBots } from '@/lib/collections';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/admin/collections/[id]
 * Met à jour une collection (nom, description, marque, visibilité `/aide`, bots abonnés).
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAgent('admin');
    const id = (await params).id;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Identifiant de collection invalide.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: existing } = await db.from('knowledge_collections').select('id').eq('id', id).maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Collection introuvable.' }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const patch: Record<string, unknown> = {};

    if (typeof body.name === 'string') {
      const cleanName = body.name.trim().slice(0, 80);
      if (!cleanName) {
        return NextResponse.json({ error: 'Le nom de la collection ne peut pas être vide.' }, { status: 400 });
      }
      patch.name = cleanName;
    }
    if (typeof body.description === 'string') {
      patch.description = body.description.trim().slice(0, 240);
    }
    if (typeof body.is_public_help_center === 'boolean') {
      patch.is_public_help_center = body.is_public_help_center;
    }
    if (body.brand_id !== undefined) {
      if (body.brand_id === null || body.brand_id === '') {
        patch.brand_id = null;
      } else if (typeof body.brand_id === 'string' && isUuid(body.brand_id.trim())) {
        const { data: br } = await db.from('brands').select('id').eq('id', body.brand_id.trim()).maybeSingle();
        if (!br) return NextResponse.json({ error: 'Marque introuvable.' }, { status: 404 });
        patch.brand_id = br.id;
      } else {
        return NextResponse.json({ error: 'Marque invalide.' }, { status: 400 });
      }
    }

    if (Object.keys(patch).length > 0) {
      const { error } = await db.from('knowledge_collections').update(patch as any).eq('id', id);
      if (error) throw new Error(error.message);
    }

    if (Array.isArray(body.bot_ids)) {
      await syncCollectionBots(id, body.bot_ids);
    }

    const all = await listCollectionsWithStats();
    const updated = all.find((c) => c.id === id) ?? null;
    return NextResponse.json({ collection: updated });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/collections PATCH]', err);
    return NextResponse.json({ error: 'Impossible de mettre à jour la collection.' }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/collections/[id]?reassignTo=<uuid>
 * Supprime une collection (refuse si elle contient encore des articles, sauf si `reassignTo` est fourni).
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAgent('admin');
    const id = (await params).id;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Identifiant de collection invalide.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: existing } = await db.from('knowledge_collections').select('id').eq('id', id).maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Collection introuvable.' }, { status: 404 });
    }

    const reassignTo = new URL(req.url).searchParams.get('reassignTo')?.trim() ?? '';
    const { count, error: countErr } = await db
      .from('articles')
      .select('id', { count: 'exact', head: true })
      .eq('collection_id', id);

    if (countErr) throw new Error(countErr.message);

    if ((count ?? 0) > 0) {
      if (!reassignTo || !isUuid(reassignTo) || reassignTo === id) {
        return NextResponse.json(
          {
            error: `Cette collection contient encore ${count} article(s). Déplacez-les ou choisissez une collection de destination avant de supprimer.`
          },
          { status: 400 }
        );
      }
      const { data: targetCol } = await db
        .from('knowledge_collections')
        .select('id')
        .eq('id', reassignTo)
        .maybeSingle();
      if (!targetCol) {
        return NextResponse.json({ error: 'Collection de réaffectation introuvable.' }, { status: 404 });
      }
      const { error: moveErr } = await db
        .from('articles')
        .update({ collection_id: reassignTo })
        .eq('collection_id', id);
      if (moveErr) throw new Error(moveErr.message);
    }

    const { error: delErr } = await db.from('knowledge_collections').delete().eq('id', id);
    if (delErr) throw new Error(delErr.message);

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/collections DELETE]', err);
    return NextResponse.json({ error: 'Impossible de supprimer la collection.' }, { status: 500 });
  }
}
