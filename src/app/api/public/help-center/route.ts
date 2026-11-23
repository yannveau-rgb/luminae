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
    const [{ data: rows, error }, { data: settings }] = await Promise.all([
      db
        .from('articles')
        .select('id, title, content, category, tags, updated_at')
        .order('updated_at', { ascending: false })
        .limit(200),
      db.from('bot_settings').select('bot_name, accent_color').eq('id', 1).maybeSingle()
    ]);

    if (error) throw new Error(error.message);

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
