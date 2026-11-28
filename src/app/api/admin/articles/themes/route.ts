import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * PATCH /api/admin/articles/themes
 * Renomme un thème (`category`) sur tous les articles associés, ou le retire
 * (`nextName: ''`) pour passer les articles en « Sans thème ».
 */
export async function PATCH(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const fromName = typeof body.fromName === 'string' ? body.fromName.trim().slice(0, 60) : '';
    const nextName = typeof body.nextName === 'string' ? body.nextName.trim().slice(0, 60) : '';

    if (!fromName) {
      return NextResponse.json({ error: 'Le nom du thème d’origine est requis.' }, { status: 400 });
    }
    if (fromName === nextName) {
      return NextResponse.json({ ok: true, updated: 0 });
    }

    const { data, error } = await supabaseAdmin()
      .from('articles')
      .update({ category: nextName })
      .eq('category', fromName)
      .select('id');

    if (error) throw new Error(error.message);

    return NextResponse.json({ ok: true, updated: (data ?? []).length, nextName });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/articles/themes]', err);
    return NextResponse.json({ error: 'Impossible de modifier ce thème.' }, { status: 500 });
  }
}
