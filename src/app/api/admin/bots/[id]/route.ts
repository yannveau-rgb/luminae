import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { isPrivateOrReservedIp } from '@/lib/ssrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { botRowToSettings, invalidateMultiBrandCache, slugify } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';
import type { Bot, Brand } from '@/lib/types';
import type { Database, Json } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';

function validatePublicHttpsUrl(raw: string): string | null | 'invalid' {
  const s = raw.trim();
  if (!s) return null;
  try {
    const parsed = new URL(s);
    const host = parsed.hostname.toLowerCase();
    const isLocal =
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      isPrivateOrReservedIp(host);
    if (parsed.protocol === 'https:' && !isLocal) return parsed.toString();
  } catch {}
  return 'invalid';
}

/** GET /api/admin/bots/[id] — configuration complète d'un bot, sa marque et ses sites. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant bot invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const { data: bot } = await db.from('bots').select('*').eq('id', id).maybeSingle();
    if (!bot) return NextResponse.json({ error: 'Assistant introuvable.' }, { status: 404 });

    const [{ data: brand }, { data: sites }] = await Promise.all([
      db.from('brands').select('*').eq('id', bot.brand_id).maybeSingle(),
      db.from('brand_sites').select('*').eq('bot_id', id).order('created_at', { ascending: true })
    ]);

    return NextResponse.json({
      bot,
      brand: brand ?? null,
      sites: sites ?? [],
      normalizedSettings: brand ? botRowToSettings(bot as unknown as Bot, brand as unknown as Brand) : null
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/bots/[id] GET]', err);
    return NextResponse.json({ error: 'Impossible de charger cet assistant.' }, { status: 500 });
  }
}

/** PATCH /api/admin/bots/[id] — mise à jour isolée d'un bot sans incidence sur les autres bots. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant bot invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const { data: current } = await db.from('bots').select('*').eq('id', id).maybeSingle();
    if (!current) return NextResponse.json({ error: 'Assistant introuvable.' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const patch: Database['public']['Tables']['bots']['Update'] = {};

    if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim().slice(0, 80);
    if (typeof body.display_name === 'string' && body.display_name.trim()) {
      patch.display_name = body.display_name.trim().slice(0, 60);
    }
    if (typeof body.bot_name === 'string' && body.bot_name.trim()) {
      patch.display_name = body.bot_name.trim().slice(0, 60);
    }
    if (typeof body.slug === 'string' && body.slug.trim()) patch.slug = slugify(body.slug, current.slug);
    if (body.status === 'active' || body.status === 'inactive' || body.status === 'archived') {
      patch.status = body.status;
      patch.archived_at = body.status === 'archived' ? new Date().toISOString() : null;
    }
    if (typeof body.accent_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.accent_color.trim())) {
      patch.accent_color = body.accent_color.trim();
    }
    if (typeof body.avatar_url === 'string') {
      const validated = validatePublicHttpsUrl(body.avatar_url);
      if (validated === 'invalid') {
        return NextResponse.json({ error: 'L’avatar doit être une adresse https publique.' }, { status: 400 });
      }
      patch.avatar_url = validated;
    }
    if (typeof body.privacy_url === 'string') {
      const raw = body.privacy_url.trim();
      if (!raw) patch.privacy_url = null;
      else {
        try {
          if (new URL(raw).protocol !== 'https:') throw new Error('not https');
          patch.privacy_url = raw;
        } catch {
          return NextResponse.json({ error: 'Le lien de confidentialité doit être une adresse https.' }, { status: 400 });
        }
      }
    }

    for (const key of ['welcome_message', 'fallback_message', 'offline_message'] as const) {
      if (typeof body[key] === 'string') patch[key] = body[key].trim().slice(0, 500);
    }
    if (typeof body.presentation === 'string') patch.presentation = body.presentation.trim().slice(0, 1000) || null;
    if (typeof body.brand_vibe === 'string') patch.brand_vibe = body.brand_vibe.trim().slice(0, 300) || null;
    if (typeof body.system_instructions === 'string') patch.system_instructions = body.system_instructions.trim().slice(0, 2000) || null;
    if (typeof body.custom_instructions === 'string' && body.system_instructions === undefined) {
      patch.system_instructions = body.custom_instructions.trim().slice(0, 2000) || null;
    }
    if (typeof body.operating_guidelines === 'string') {
      patch.operating_guidelines = body.operating_guidelines.trim().slice(0, 2000) || null;
    }
    if (body.tone === 'formal' || body.tone === 'casual') patch.tone = body.tone;
    if (['concise', 'normal', 'detailed'].includes(body.reply_length)) patch.reply_length = body.reply_length;
    if (typeof body.small_talk_enabled === 'boolean') patch.small_talk_enabled = body.small_talk_enabled;
    if (Array.isArray(body.suggestions)) {
      patch.suggestions = body.suggestions
        .filter((s: unknown): s is string => typeof s === 'string')
        .map((s: string) => s.trim().slice(0, 80))
        .filter(Boolean)
        .slice(0, 4);
    }
    if (typeof body.rag_threshold === 'number' && body.rag_threshold >= 0 && body.rag_threshold <= 1) {
      patch.rag_threshold = body.rag_threshold;
    }
    if (Number.isInteger(body.rag_top_k) && body.rag_top_k >= 1 && body.rag_top_k <= 10) {
      patch.rag_top_k = body.rag_top_k;
    }

    for (const cfgKey of [
      'profiles_config',
      'prechat_config',
      'triggers_config',
      'routing_config',
      'incident_config',
      'webhooks_config',
      'telephony_config',
      'ai_provider_override'
    ] as const) {
      if (body[cfgKey] !== undefined) patch[cfgKey] = body[cfgKey] as Json;
    }

    const { data: updated, error } = await db
      .from('bots')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);

    invalidateMultiBrandCache(id);
    return NextResponse.json({ bot: updated });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/bots/[id] PATCH]', err);
    return NextResponse.json({ error: 'La sauvegarde de l’assistant a échoué.' }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/bots/[id]
 * Suppression protégée : refuse si bot par défaut, ou lié à des sites/conversations (propose `?archive=1`).
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant bot invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const archiveMode = new URL(req.url).searchParams.get('archive') === '1';

    const [{ data: bot }, { count: convCount }, { count: siteCount }] = await Promise.all([
      db.from('bots').select('id, is_default').eq('id', id).maybeSingle(),
      db.from('conversations').select('id', { count: 'exact', head: true }).eq('bot_id', id),
      db.from('brand_sites').select('id', { count: 'exact', head: true }).eq('bot_id', id)
    ]);

    if (!bot) return NextResponse.json({ error: 'Assistant introuvable.' }, { status: 404 });
    if (bot.is_default) {
      return NextResponse.json({ error: 'L’assistant par défaut ne peut pas être supprimé.' }, { status: 409 });
    }

    if (archiveMode) {
      await Promise.all([
        db.from('bots').update({ status: 'archived', archived_at: new Date().toISOString() }).eq('id', id),
        db.from('brand_sites').update({ is_active: false }).eq('bot_id', id)
      ]);
      invalidateMultiBrandCache(id);
      return NextResponse.json({ ok: true, archived: true });
    }

    if ((convCount ?? 0) > 0 || (siteCount ?? 0) > 0) {
      return NextResponse.json(
        {
          error:
            'Impossible de supprimer définitivement cet assistant car il est lié à des sites ou à des conversations. Désactivez-le ou archivez-le.',
          hasDependencies: true,
          conversations: convCount ?? 0,
          sites: siteCount ?? 0
        },
        { status: 409 }
      );
    }

    const { error } = await db.from('bots').delete().eq('id', id);
    if (error) throw new Error(error.message);

    invalidateMultiBrandCache(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/bots/[id] DELETE]', err);
    return NextResponse.json({ error: 'La suppression de l’assistant a échoué.' }, { status: 500 });
  }
}
