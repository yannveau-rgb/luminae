import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { invalidateMultiBrandCache, slugify } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';
import type { Json } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/bots?brandId=...
 * Liste tous les bots (avec leur marque et sites associés).
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const db = supabaseAdmin();
    const { searchParams } = new URL(req.url);
    const brandId = searchParams.get('brandId');
    const includeArchived = searchParams.get('archived') === '1';

    let query = db.from('bots').select('*').order('created_at', { ascending: true });
    if (!includeArchived) query = query.neq('status', 'archived');
    if (brandId && isUuid(brandId)) query = query.eq('brand_id', brandId);

    const [{ data: bots, error }, { data: brands }, { data: sites }] = await Promise.all([
      query,
      db.from('brands').select('id, name, slug, primary_color, status'),
      db.from('brand_sites').select('id, brand_id, bot_id, name, domain, allowed_origins, path_prefix, public_key, is_active, verified_at')
    ]);
    if (error) throw new Error(error.message);

    const brandMap = new Map((brands ?? []).map((b) => [b.id, b]));
    const items = (bots ?? []).map((bot) => ({
      ...bot,
      brand: brandMap.get(bot.brand_id) ?? null,
      sites: (sites ?? []).filter((s) => s.bot_id === bot.id)
    }));

    return NextResponse.json({ bots: items });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/bots GET]', err);
    return NextResponse.json({ error: 'Impossible de charger les assistants.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/bots
 * Crée un nouveau bot indépendant rattaché à une marque (avec option `cloneFromBotId`).
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const body = await req.json().catch(() => ({}));
    const brandId = typeof body?.brand_id === 'string' ? body.brand_id.trim() : '';
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 80) : '';
    if (!isUuid(brandId) || !name) {
      return NextResponse.json({ error: 'Marque et nom du bot requis.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: brand } = await db
      .from('brands')
      .select('id, organization_id, name, primary_color')
      .eq('id', brandId)
      .maybeSingle();
    if (!brand) {
      return NextResponse.json({ error: 'Marque introuvable.' }, { status: 404 });
    }

    let template: any = null;
    if (typeof body?.cloneFromBotId === 'string' && isUuid(body.cloneFromBotId)) {
      const { data: src } = await db.from('bots').select('*').eq('id', body.cloneFromBotId).maybeSingle();
      template = src;
    }

    const baseSlug = slugify(typeof body?.slug === 'string' && body.slug.trim() ? body.slug : name, 'bot');
    let candidateSlug = baseSlug;
    for (let i = 2; i < 50; i++) {
      const { data: exists } = await db
        .from('bots')
        .select('id')
        .eq('brand_id', brand.id)
        .eq('slug', candidateSlug)
        .maybeSingle();
      if (!exists) break;
      candidateSlug = `${baseSlug}-${i}`;
    }

    const displayName =
      typeof body?.display_name === 'string' && body.display_name.trim()
        ? body.display_name.trim().slice(0, 60)
        : name.slice(0, 60);

    const accentColor =
      typeof body?.accent_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.accent_color.trim())
        ? body.accent_color.trim()
        : template?.accent_color || brand.primary_color || '#0B7A6E';

    const { data: bot, error } = await db
      .from('bots')
      .insert({
        organization_id: brand.organization_id,
        brand_id: brand.id,
        slug: candidateSlug,
        name,
        display_name: displayName,
        status: body?.status === 'inactive' ? 'inactive' : 'active',
        is_default: false,
        avatar_url: template?.avatar_url ?? null,
        accent_color: accentColor,
        presentation: typeof body?.presentation === 'string' ? body.presentation.trim().slice(0, 1000) : template?.presentation ?? null,
        brand_vibe: typeof body?.brand_vibe === 'string' ? body.brand_vibe.trim().slice(0, 300) : template?.brand_vibe ?? null,
        system_instructions:
          typeof body?.system_instructions === 'string'
            ? body.system_instructions.trim().slice(0, 2000)
            : template?.system_instructions ?? null,
        operating_guidelines:
          typeof body?.operating_guidelines === 'string'
            ? body.operating_guidelines.trim().slice(0, 2000)
            : template?.operating_guidelines ?? null,
        welcome_message:
          typeof body?.welcome_message === 'string' && body.welcome_message.trim()
            ? body.welcome_message.trim().slice(0, 500)
            : template?.welcome_message ?? `Bonjour 👋 Je suis ${displayName}, l’assistant de ${brand.name}. Comment puis-je vous aider ?`,
        fallback_message:
          typeof body?.fallback_message === 'string' && body.fallback_message.trim()
            ? body.fallback_message.trim().slice(0, 500)
            : template?.fallback_message ?? 'Je transmets votre demande à un conseiller de notre équipe.',
        offline_message:
          typeof body?.offline_message === 'string' && body.offline_message.trim()
            ? body.offline_message.trim().slice(0, 500)
            : template?.offline_message ?? 'Nos conseillers ne sont pas disponibles pour le moment. Nous vous répondrons dès notre retour.',
        tone: body?.tone === 'formal' || body?.tone === 'casual' ? body.tone : template?.tone ?? 'casual',
        reply_length: ['concise', 'normal', 'detailed'].includes(body?.reply_length)
          ? body.reply_length
          : template?.reply_length ?? 'normal',
        small_talk_enabled: typeof body?.small_talk_enabled === 'boolean' ? body.small_talk_enabled : template?.small_talk_enabled ?? true,
        suggestions: Array.isArray(body?.suggestions) ? body.suggestions.slice(0, 4) : template?.suggestions ?? [],
        privacy_url: template?.privacy_url ?? null,
        rag_threshold: template?.rag_threshold ?? 0.32,
        rag_top_k: template?.rag_top_k ?? 4,
        profiles_config: (template?.profiles_config ?? {}) as Json,
        prechat_config: (template?.prechat_config ?? null) as Json | null,
        triggers_config: (template?.triggers_config ?? null) as Json | null,
        routing_config: (template?.routing_config ?? null) as Json | null
      })
      .select('*')
      .single();

    if (error || !bot) throw new Error(error?.message ?? 'Échec création bot');

    invalidateMultiBrandCache();
    return NextResponse.json({ bot }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/bots POST]', err);
    return NextResponse.json({ error: 'L’assistant n’a pas pu être créé.' }, { status: 500 });
  }
}
