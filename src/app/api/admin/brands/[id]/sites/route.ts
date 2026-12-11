import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { generatePublicKey, invalidateMultiBrandCache } from '@/lib/multi-brand';
import { normalizeOrigin } from '@/lib/widget-context-pure';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function parseAllowedOrigins(raw: unknown, fallbackDomain?: string): string[] {
  const list = Array.isArray(raw)
    ? raw.filter((v): v is string => typeof v === 'string')
    : typeof raw === 'string'
      ? raw.split(/[\n,]+/)
      : [];

  const cleaned = list
    .map((entry) => {
      const s = entry.trim().toLowerCase().replace(/\/+$/, '');
      if (!s) return '';
      if (s.includes('*.')) return s;
      return normalizeOrigin(s) ?? '';
    })
    .filter(Boolean);

  if (cleaned.length === 0 && fallbackDomain) {
    const norm = normalizeOrigin(fallbackDomain);
    if (norm) cleaned.push(norm);
  }
  return Array.from(new Set(cleaned)).slice(0, 20);
}

/** GET /api/admin/brands/[id]/sites — liste les sites et points d'entrée d'une marque. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant marque invalide.' }, { status: 400 });

    const { data, error } = await supabaseAdmin()
      .from('brand_sites')
      .select('*')
      .eq('brand_id', id)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);

    return NextResponse.json({ sites: data ?? [] });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'Impossible de charger les sites.' }, { status: 500 });
  }
}

/** POST /api/admin/brands/[id]/sites — associe un site ou point d'entrée à un bot de la marque. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const { id: brandId } = await params;
    if (!isUuid(brandId)) return NextResponse.json({ error: 'Identifiant marque invalide.' }, { status: 400 });

    const body = await req.json().catch(() => ({}));
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const domainRaw = typeof body?.domain === 'string' ? body.domain.trim().toLowerCase().slice(0, 180) : '';
    const botId = typeof body?.bot_id === 'string' ? body.bot_id.trim() : '';

    if (!name || !domainRaw || !isUuid(botId)) {
      return NextResponse.json({ error: 'Nom, domaine et bot associé sont requis.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: bot } = await db.from('bots').select('id, brand_id').eq('id', botId).maybeSingle();
    if (!bot || bot.brand_id !== brandId) {
      return NextResponse.json({ error: 'Le bot sélectionné n’appartient pas à cette marque.' }, { status: 400 });
    }

    const domainHost = (() => {
      try {
        const u = new URL(/^https?:\/\//i.test(domainRaw) ? domainRaw : `https://${domainRaw}`);
        return u.hostname.toLowerCase();
      } catch {
        return domainRaw.replace(/^https?:\/\//i, '').split('/')[0];
      }
    })();

    const allowedOrigins = parseAllowedOrigins(body?.allowed_origins, domainRaw);
    const pathPrefix =
      typeof body?.path_prefix === 'string' && body.path_prefix.trim()
        ? (body.path_prefix.trim().startsWith('/') ? body.path_prefix.trim() : `/${body.path_prefix.trim()}`).slice(0, 100)
        : null;

    const { data: site, error } = await db
      .from('brand_sites')
      .insert({
        brand_id: brandId,
        bot_id: botId,
        name,
        domain: domainHost,
        allowed_origins: allowedOrigins,
        path_prefix: pathPrefix,
        public_key: generatePublicKey(),
        identity_secret: typeof body?.identity_secret === 'string' && body.identity_secret.trim() ? body.identity_secret.trim() : null,
        is_active: body?.is_active !== false
      })
      .select('*')
      .single();

    if (error || !site) throw new Error(error?.message ?? 'Création impossible');

    invalidateMultiBrandCache(botId, site.public_key);
    return NextResponse.json({ site }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/brands/[id]/sites POST]', err);
    return NextResponse.json({ error: 'Le site n’a pas pu être créé.' }, { status: 500 });
  }
}
