import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { embedText } from '@/lib/mistral';

export const maxDuration = 60;

/** GET /api/admin/articles — liste des articles + statut d'indexation. */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();
    // `?full=1` inclut le contenu (export) ; par défaut la liste reste légère.
    const full = new URL(req.url).searchParams.get('full') === '1';
    const base = full ? 'id, title, content, category, tags' : 'id, title, category, tags';
    const withAud = await db
      .from('articles')
      .select(`${base}, audiences, created_at, updated_at`)
      .order('updated_at', { ascending: false });
    const articles = withAud.error
      ? (
          await db
            .from('articles')
            .select(`${base}, created_at, updated_at`)
            .order('updated_at', { ascending: false })
        ).data
      : withAud.data;
    const { data: indexed } = await db.from('articles').select('id').not('embedding', 'is', null);
    const indexedIds = new Set((indexed ?? []).map((r) => r.id));
    const items = (articles ?? []).map((a: any) => ({
      ...a,
      audiences: Array.isArray(a.audiences) && a.audiences.length > 0 ? a.audiences : ['all'],
      indexed: indexedIds.has(a.id)
    }));
    return NextResponse.json({ articles: items });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'Impossible de charger les articles.' }, { status: 500 });
  }
}

/** POST /api/admin/articles — créer un article et l'indexer (embedding Mistral). */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
    if (limited) return limited;
    const body = await req.json().catch(() => ({}));
    const { title, content, category, tags, audiences } = body as {
      title?: string;
      content?: string;
      category?: string;
      tags?: unknown;
      audiences?: unknown;
    };
    const audienceList = Array.isArray(audiences)
      ? audiences
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().toLowerCase())
          .filter((x) => ['all', 'visiteur', 'candidat', 'intervenant', 'gestionnaire'].includes(x))
      : ['all'];
    const cleanAudiences = audienceList.length > 0 ? Array.from(new Set(audienceList)) : ['all'];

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
      : [];

    // Embedding best-effort : l'article est créé même si Mistral échoue,
    // mais il reste non indexé tant qu'il n'est pas ré-enregistré.
    let embedding: number[] | null = null;
    let indexError: string | null = null;
    try {
      embedding = await embedText(`${t}\n\n${c}`);
    } catch (e) {
      indexError = e instanceof Error ? e.message : 'Erreur d’indexation.';
    }

    const basePayload = {
      title: t,
      content: c,
      category: (category ?? '').toString().trim().slice(0, 60),
      tags: tagList,
      embedding,
      created_by: admin.id
    };
    let res = await supabaseAdmin()
      .from('articles')
      .insert({ ...basePayload, audiences: cleanAudiences } as any)
      .select('id, title, category, tags, audiences, created_at, updated_at')
      .single();
    if (res.error && /column|audiences|schema cache/i.test(res.error.message)) {
      res = await supabaseAdmin()
        .from('articles')
        .insert(basePayload)
        .select('id, title, category, tags, created_at, updated_at')
        .single();
    }
    if (res.error) throw new Error(res.error.message);

    return NextResponse.json({ article: { ...(res.data as any), indexed: !!embedding }, indexError });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/articles]', err);
    return NextResponse.json({ error: 'L’article n’a pas pu être créé.' }, { status: 500 });
  }
}