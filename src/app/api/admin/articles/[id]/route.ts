import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { embedText } from '@/lib/mistral';
import { loadBotsCatalogMap, syncResourceBotLinks, type BotScopeSummary } from '@/lib/multi-brand';
import type { Database } from '@/lib/supabase/database.types';

export const maxDuration = 60;

/** GET /api/admin/articles/[id] — détail d'un article et ses bots associés. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAgent('admin');
    const id = (await params).id;
    const db = supabaseAdmin();
    const [{ data: article }, { data: indexed }, { data: links }, catalogMap] = await Promise.all([
      db.from('articles').select('id, title, content, category, tags, scope, audiences, created_at, updated_at').eq('id', id).maybeSingle(),
      db.from('articles').select('id').eq('id', id).not('embedding', 'is', null).maybeSingle(),
      db.from('article_bots').select('bot_id').eq('article_id', id),
      loadBotsCatalogMap()
    ]);

    if (!article) return NextResponse.json({ error: 'Article introuvable.' }, { status: 404 });

    const scope: 'global' | 'scoped' = article.scope === 'global' ? 'global' : 'scoped';
    const botIds = scope === 'global' ? [] : (links ?? []).map((l) => l.bot_id);
    const bots = botIds.map((bid) => catalogMap.get(bid)).filter((b): b is BotScopeSummary => Boolean(b));

    return NextResponse.json({
      article: {
        ...article,
        scope,
        bot_ids: botIds,
        bots,
        audiences: Array.isArray(article.audiences) && article.audiences.length > 0 ? article.audiences : ['all'],
        indexed: !!indexed
      }
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'Impossible de charger l’article.' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/articles/[id] — mise à jour dynamique (zéro duplication) ;
 * si le titre ou le contenu change, l'article est ré-indexé pour tous les bots liés.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const id = (await params).id;
    const db = supabaseAdmin();

    const [{ data: current }, { data: existingLinks }] = await Promise.all([
      db.from('articles').select('id, title, content, scope, embedding').eq('id', id).maybeSingle(),
      db.from('article_bots').select('bot_id').eq('article_id', id)
    ]);
    if (!current) return NextResponse.json({ error: 'Article introuvable.' }, { status: 404 });

    const patch: Database['public']['Tables']['articles']['Update'] = {};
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

    const nextScope: 'global' | 'scoped' =
      body.scope === 'global'
        ? 'global'
        : body.scope === 'scoped'
          ? 'scoped'
          : current.scope === 'global'
            ? 'global'
            : 'scoped';
    if (body.scope === 'global' || body.scope === 'scoped') {
      patch.scope = nextScope;
    }

    let indexError: string | null = null;
    const textChanged =
      (patch.title !== undefined && patch.title !== current.title) ||
      (patch.content !== undefined && patch.content !== current.content);
    if (textChanged) {
      const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
      if (limited) return limited;
      try {
        patch.embedding = await embedText(`${patch.title ?? current.title}\n\n${patch.content ?? current.content}`);
      } catch (e) {
        patch.embedding = null;
        indexError = e instanceof Error ? e.message : 'Erreur d’indexation.';
      }
    }

    let updatedRow: any = null;
    if (Object.keys(patch).length > 0) {
      const res = await db
        .from('articles')
        .update(patch)
        .eq('id', id)
        .select('id, title, category, tags, scope, audiences, created_at, updated_at')
        .single();
      if (res.error) throw new Error(res.error.message);
      updatedRow = res.data;
    } else {
      const res = await db
        .from('articles')
        .select('id, title, category, tags, scope, audiences, created_at, updated_at')
        .eq('id', id)
        .single();
      if (res.error) throw new Error(res.error.message);
      updatedRow = res.data;
    }

    let finalBotIds = (existingLinks ?? []).map((l) => l.bot_id);
    if (body.scope !== undefined || body.bot_ids !== undefined) {
      const requested = Array.isArray(body.bot_ids) ? body.bot_ids : finalBotIds;
      finalBotIds = await syncResourceBotLinks('article_bots', 'article_id', id, nextScope, requested);
    }

    const catalogMap = await loadBotsCatalogMap();
    const bots = finalBotIds.map((bid) => catalogMap.get(bid)).filter((b): b is BotScopeSummary => Boolean(b));

    return NextResponse.json({
      article: {
        ...updatedRow,
        scope: nextScope,
        bot_ids: finalBotIds,
        bots,
        indexed: patch.embedding !== undefined ? patch.embedding !== null : !!current.embedding
      },
      indexError
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/articles]', err);
    return NextResponse.json({ error: 'La mise à jour a échoué.' }, { status: 500 });
  }
}

/** DELETE /api/admin/articles/[id] — supprimer un article (cascade sur article_bots). */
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
