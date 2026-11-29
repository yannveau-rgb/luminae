import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * GET /api/public/help-center?q=...&category=...
 * Expose les articles publics de la base de connaissances RAG pour le Centre d'aide (/aide)
 * et pour l'insertion rapide d'articles (/kb) dans le composeur conseiller.
 */
export async function GET(req: Request) {
  try {
    const limited = await enforce(WIDGET_RULES.session, req, 'help-center');
    if (limited) return limited;

    const { searchParams } = new URL(req.url);
    const q = (searchParams.get('q') ?? '').trim().toLowerCase();
    const category = (searchParams.get('category') ?? '').trim();

    const db = supabaseAdmin();
    const [scopedArticlesRes, { data: settings }] = await Promise.all([
      db
        .from('articles')
        .select('id, title, content, category, tags, updated_at')
        .overlaps('audiences', ['all', 'visiteur'])
        .order('updated_at', { ascending: false })
        .limit(200),
      db.from('bot_settings').select('bot_name, accent_color').eq('id', 1).maybeSingle()
    ]);

    let rows = scopedArticlesRes.data;
    if (scopedArticlesRes.error) {
      // Repli sécurisé : on conserve impérativement le filtre d'audience pour ne jamais exposer d'articles internes
      console.error('[public/help-center] Erreur chargement articles publics :', scopedArticlesRes.error.message);
      const fb = await db
        .from('articles')
        .select('id, title, content, category, tags, updated_at')
        .overlaps('audiences', ['all', 'visiteur'])
        .order('updated_at', { ascending: false })
        .limit(200);
      if (fb.error) throw new Error(fb.error.message);
      rows = fb.data;
    }

    const all = rows ?? [];
    const categories = Array.from(
      new Set(all.map((a) => (a.category ?? '').trim()).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, 'fr'));

    let filtered = all;
    if (category) {
      filtered = filtered.filter((a) => (a.category ?? '').trim() === category);
    }
    if (q) {
      const terms = q.split(/\s+/).filter(Boolean);
      filtered = filtered.filter((a) => {
        const hay = `${a.title} ${a.content} ${a.category ?? ''} ${(a.tags ?? []).join(' ')}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    }

    return NextResponse.json({
      brand: {
        name: settings?.bot_name || 'Luminae',
        accent_color: settings?.accent_color || '#0B7A6E'
      },
      categories,
      articles: filtered
    });
  } catch (err) {
    console.error('[public/help-center]', err);
    return NextResponse.json({ error: 'Impossible de charger le centre d’aide.' }, { status: 500 });
  }
}
