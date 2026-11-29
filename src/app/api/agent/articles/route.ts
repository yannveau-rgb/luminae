import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { embedText } from '@/lib/mistral';

export const maxDuration = 60;

/**
 * GET /api/agent/articles
 * Retourne l'ensemble des articles de la base de connaissances (publics ET procédures internes)
 * pour la recherche rapide `/kb` dans le composeur conseiller.
 */
export async function GET() {
  try {
    await requireAgent();
    const db = supabaseAdmin();
    const res = await db
      .from('articles')
      .select('id, title, content, category, tags, audiences, updated_at')
      .order('updated_at', { ascending: false })
      .limit(300);

    if (!res.error) {
      return NextResponse.json({
        articles: (res.data ?? []).map((a: any) => ({
          id: a.id,
          title: a.title,
          content: (a.content ?? '').slice(0, 600),
          category: a.category ?? null,
          tags: Array.isArray(a.tags) ? a.tags : [],
          audiences: Array.isArray(a.audiences) && a.audiences.length > 0 ? a.audiences : ['all']
        }))
      });
    }

    const fb = await db
      .from('articles')
      .select('id, title, content, category, tags, updated_at')
      .order('updated_at', { ascending: false })
      .limit(300);
    if (fb.error) throw new Error(fb.error.message);

    return NextResponse.json({
      articles: (fb.data ?? []).map((a: any) => ({
        id: a.id,
        title: a.title,
        content: (a.content ?? '').slice(0, 600),
        category: a.category ?? null,
        tags: Array.isArray(a.tags) ? a.tags : [],
        audiences: ['all']
      }))
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[agent/articles GET]', err);
    return NextResponse.json({ error: 'Impossible de charger la base de connaissances.' }, { status: 500 });
  }
}

/**
 * POST /api/agent/articles
 * Permet à tout agent authentifié de transformer une bonne réponse de conversation
 * en article de la base de connaissances (« + En faire un article » depuis l'Inbox).
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const agent = await requireAgent();
    const limited = await enforce(AGENT_RULES.adminAi, req, agent.id);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const { title, content, category, tags } = body as {
      title?: string;
      content?: string;
      category?: string;
      tags?: unknown;
    };

    const t = (title ?? '').toString().trim().slice(0, 160);
    const c = (content ?? '').toString().trim().slice(0, 12000);
    if (!t || !c) {
      return NextResponse.json({ error: 'Le titre et le contenu sont requis.' }, { status: 400 });
    }
    const tagList = Array.isArray(tags)
      ? tags
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().toLowerCase().slice(0, 40))
          .filter(Boolean)
          .slice(0, 12)
      : ['inbox'];

    let embedding: number[] | null = null;
    let indexError: string | null = null;
    try {
      embedding = await embedText(`${t}\n\n${c}`);
    } catch (e) {
      indexError = e instanceof Error ? e.message : 'Erreur d’indexation.';
    }

    const { data: article, error } = await supabaseAdmin()
      .from('articles')
      .insert({
        title: t,
        content: c,
        category: (category ?? 'Support Client').toString().trim().slice(0, 60),
        tags: tagList,
        embedding,
        created_by: agent.id
      })
      .select('id, title, category, tags, created_at, updated_at')
      .single();
    if (error) throw new Error(error.message);

    return NextResponse.json({ article: { ...article, indexed: !!embedding }, indexError });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[agent/articles]', err);
    return NextResponse.json({ error: 'L’article n’a pas pu être créé.' }, { status: 500 });
  }
}
