import { NextResponse } from 'next/server';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { loadPublicHelpCenter } from '@/lib/help-center';

export const dynamic = 'force-dynamic';

/**
 * GET /api/public/help-center?brand=<slug>&key=<public_key>&q=...&category=...
 * Expose les articles publics de la marque/site demandé pour le Centre d'aide (/aide).
 */
export async function GET(req: Request) {
  try {
    const limited = await enforce(WIDGET_RULES.session, req, 'help-center');
    if (limited) return limited;

    const { searchParams } = new URL(req.url);
    const payload = await loadPublicHelpCenter({
      brandSlug: searchParams.get('brand'),
      siteKey: searchParams.get('key'),
      query: searchParams.get('q'),
      category: searchParams.get('category')
    });

    return NextResponse.json(payload);
  } catch (err) {
    console.error('[public/help-center]', err);
    return NextResponse.json({ error: 'Impossible de charger le centre d’aide.' }, { status: 500 });
  }
}
