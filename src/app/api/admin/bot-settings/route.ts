import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { isPrivateOrReservedIp } from '@/lib/ssrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getBotWithBrand, getDefaultBot, invalidateMultiBrandCache } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';
import type { Database } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';

/** GET /api/admin/bot-settings?botId=... — réglages d'un bot (ou du bot par défaut). */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const botId = new URL(req.url).searchParams.get('botId');
    const bundle = botId && isUuid(botId) ? await getBotWithBrand(botId) : await getDefaultBot();
    if (!bundle) {
      return NextResponse.json({ error: 'Réglages de l’assistant introuvables.' }, { status: 404 });
    }

    return NextResponse.json({
      settings: {
        ...bundle.normalizedSettings,
        updated_at: bundle.bot.updated_at
      },
      bot: bundle.bot,
      brand: bundle.brand
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'Impossible de charger les réglages.' }, { status: 500 });
  }
}

/** PUT /api/admin/bot-settings — mise à jour validée des réglages d'un bot (sans toucher aux autres bots). */
export async function PUT(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const reqBotId = typeof body?.botId === 'string' && isUuid(body.botId) ? body.botId : null;
    const bundle = reqBotId ? await getBotWithBrand(reqBotId) : await getDefaultBot();
    if (!bundle) {
      return NextResponse.json({ error: 'Assistant introuvable.' }, { status: 404 });
    }

    const db = supabaseAdmin();
    const patch: Database['public']['Tables']['bots']['Update'] = {};

    if (typeof body.bot_name === 'string') {
      patch.display_name = body.bot_name.trim().slice(0, 60) || 'Assistant';
    }
    for (const key of ['welcome_message', 'fallback_message', 'offline_message'] as const) {
      if (typeof body[key] === 'string') patch[key] = body[key].trim().slice(0, 500);
    }
    if (body.tone === 'formal' || body.tone === 'casual') patch.tone = body.tone;
    if (['concise', 'normal', 'detailed'].includes(body.reply_length)) patch.reply_length = body.reply_length;
    if (typeof body.small_talk_enabled === 'boolean') patch.small_talk_enabled = body.small_talk_enabled;
    if (typeof body.accent_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.accent_color.trim())) {
      patch.accent_color = body.accent_color.trim();
    }

    if (Array.isArray(body.suggestions)) {
      patch.suggestions = body.suggestions
        .filter((s: unknown): s is string => typeof s === 'string')
        .map((s: string) => s.trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 4);
    }

    if (typeof body.company_description === 'string') {
      patch.presentation = body.company_description.trim().slice(0, 1000) || null;
    }
    if (typeof body.brand_vibe === 'string') {
      patch.brand_vibe = body.brand_vibe.trim().slice(0, 300) || null;
    }
    if (typeof body.custom_instructions === 'string') {
      patch.system_instructions = body.custom_instructions.trim().slice(0, 2000) || null;
    }
    if (typeof body.operating_guidelines === 'string') {
      patch.operating_guidelines = body.operating_guidelines.trim().slice(0, 2000) || null;
    }

    if (typeof body.rag_threshold === 'number' && body.rag_threshold >= 0 && body.rag_threshold <= 1) {
      patch.rag_threshold = body.rag_threshold;
    }
    if (Number.isInteger(body.rag_top_k) && body.rag_top_k >= 1 && body.rag_top_k <= 10) {
      patch.rag_top_k = body.rag_top_k;
    }

    if (typeof body.privacy_url === 'string') {
      const raw = body.privacy_url.trim();
      if (!raw) {
        patch.privacy_url = null;
      } else {
        let ok = false;
        try {
          ok = new URL(raw).protocol === 'https:';
        } catch {
          ok = false;
        }
        if (!ok) {
          return NextResponse.json(
            { error: 'Le lien de confidentialité doit être une adresse https.' },
            { status: 400 }
          );
        }
        patch.privacy_url = raw;
      }
    }

    if (typeof body.avatar_url === 'string') {
      const raw = body.avatar_url.trim();
      if (!raw) {
        patch.avatar_url = null;
      } else {
        let accepted: string | null = null;
        try {
          const parsed = new URL(raw);
          const host = parsed.hostname.toLowerCase();
          const isLocal =
            host === 'localhost' ||
            host.endsWith('.localhost') ||
            host.endsWith('.local') ||
            host.endsWith('.internal') ||
            isPrivateOrReservedIp(host);
          if (parsed.protocol === 'https:' && !isLocal) accepted = parsed.toString();
        } catch {
          accepted = null;
        }
        if (!accepted) {
          return NextResponse.json(
            { error: 'L’avatar doit être une adresse https publique.' },
            { status: 400 }
          );
        }
        patch.avatar_url = accepted;
      }
    }

    const { error } = await db
      .from('bots')
      .update(patch)
      .eq('id', bundle.bot.id);
    if (error) throw new Error(error.message);

    invalidateMultiBrandCache(bundle.bot.id);
    const refreshed = await getBotWithBrand(bundle.bot.id);
    return NextResponse.json({
      settings: refreshed
        ? { ...refreshed.normalizedSettings, updated_at: refreshed.bot.updated_at }
        : bundle.normalizedSettings,
      bot: refreshed?.bot ?? bundle.bot,
      brand: refreshed?.brand ?? bundle.brand
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/bot-settings]', err);
    return NextResponse.json({ error: 'La sauvegarde a échoué.' }, { status: 500 });
  }
}
