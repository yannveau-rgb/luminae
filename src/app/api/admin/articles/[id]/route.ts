import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { embedText } from '@/lib/mistral';

export const maxDuration = 60;

/** GET /api/admin/articles/[id] — détail d'un article (sans le vecteur). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAgent('admin');
    const id = (await params).id;
    const withAud = await supabaseAdmin()
      .from('articles')
      .select('id, title, content, category, tags, audiences, created_at, updated_at')
      .eq('id', id)
      .maybeSingle();
    const article = withAud.error
      ? (
          await supabaseAdmin()
            .from('articles')
            .select('id, title, content, category, tags, created_at, updated_at')
            .eq('id', id)
            .maybeSingle()
        ).data
      : withAud.data;
    if (!article) return NextResponse.json({ error: 'Article introuvable.' }, { status: 404 });
    const { data: indexed } = await supabaseAdmin()
      .from('articles')
      .select('id')
      .eq('id', id)
      .not('embedding', 'is', null)
      .maybeSingle();
    return NextResponse.json({
      article: {
        ...(article as any),
        audiences: Array.isArray((article as any).audiences) && (article as any).audiences.length > 0 ? (article as any).audiences : ['all'],
        indexed: !!indexed
      }
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'Impossible de charger l’article.' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/articles/[id] — mise à jour ; si le titre ou le contenu
 * change, l'article est ré-indexé. En cas d'échec de l'embedding, l'ancien
 * vecteur est retiré pour éviter des réponses RAG obsolètes.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const db = supabaseAdmin();

    const { data: current } = await db.from('articles').select('id, title, content, embedding').eq('id', (await params).id).maybeSingle();
    if (!current) return NextResponse.json({ error: 'Article introuvable.' }, { status: 404 });

    const patch: {
      title?: string;
      content?: string;
      category?: string;
      tags?: string[];
      audiences?: string[];
      embedding?: number[] | null;
    } = {};
    if (typeof body.title === 'string') patch.title = body.title.trim().slice(0, 160);
    if (typeof body.content === 'string') patch.content = body.content.trim().slice(0, 12000);
    if (typeof body.category === 'string') patch.category = body.category.trim().slice(0, 60);
    if (Array.isArray(body.tags)) {
      patch.tags = body.tags
        .filter((x: unknown): x is string => typeof x === 'string')
        .map((x: string) => x.trim().toLowerCase().slice(0, 40))
        .filter(Boolean)
        .slice(0, 12);
    }
    if (Array.isArray(body.audiences)) {
      const cleanAud = body.audiences
        .filter((x: unknown): x is string => typeof x === 'string')
        .map((x: string) => x.trim().toLowerCase())
        .filter((x: string) => ['all', 'visiteur', 'candidat', 'intervenant', 'gestionnaire'].includes(x));
      patch.audiences = cleanAud.length > 0 ? Array.from(new Set(cleanAud)) : ['all'];
    }

    let indexError: string | null = null;
    const textChanged =
      (patch.title !== undefined && patch.title !== current.title) ||
      (patch.content !== undefined && patch.content !== current.content);
    if (textChanged) {
      // Un ré-embedding est un appel IA payant : même quota que la création.
      const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
      if (limited) return limited;
      try {
        patch.embedding = await embedText(`${patch.title ?? current.title}\n\n${patch.content ?? current.content}`);
      } catch (e) {
        patch.embedding = null; // plus obsolète du tout plutôt que trompeur
        indexError = e instanceof Error ? e.message : 'Erreur d’indexation.';
      }
    }

    let res = await db
      .from('articles')
      .update(patch as any)
      .eq('id', (await params).id)
      .select('id, title, category, tags, audiences, created_at, updated_at')
      .single();
    if (res.error && /column|audiences|schema cache/i.test(res.error.message)) {
      const { audiences: _ignored, ...fallbackPatch } = patch;
      void _ignored;
      res = await db
        .from('articles')
        .update(fallbackPatch)
        .eq('id', (await params).id)
        .select('id, title, category, tags, created_at, updated_at')
        .single();
    }
    if (res.error) throw new Error(res.error.message);
    return NextResponse.json({ article: { ...(res.data as any), indexed: patch.embedding !== undefined ? patch.embedding !== null : !!(current as any).embedding }, indexError });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/articles]', err);
    return NextResponse.json({ error: 'La mise à jour a échoué.' }, { status: 500 });
  }
}

/** DELETE /api/admin/articles/[id] — supprimer un article. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAgent('admin');
    const { error } = await supabaseAdmin().from('articles').delete().eq('id', (await params).id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'La suppression a échoué.' }, { status: 500 });
  }
}