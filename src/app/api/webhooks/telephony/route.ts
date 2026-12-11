import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { getDefaultBot, getSiteByPublicKey } from '@/lib/multi-brand';

export const dynamic = 'force-dynamic';

function safeSecretEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function normalizeStatus(raw: unknown): 'answered' | 'missed' | 'voicemail' | 'abandoned' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (['answered', 'completed', 'done', 'in-progress', 'repondu', 'répondu', 'ok'].includes(s)) return 'answered';
  if (['voicemail', 'messagerie', 'vm'].includes(s)) return 'voicemail';
  if (['abandoned', 'canceled', 'cancelled', 'abandonne', 'abandonné'].includes(s)) return 'abandoned';
  if (['missed', 'no-answer', 'no_answer', 'busy', 'failed', 'manque', 'manqué'].includes(s)) return 'missed';
  return 'answered';
}

function normalizeDirection(raw: unknown): 'inbound' | 'outbound' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s.includes('out') || s.includes('sortant')) return 'outbound';
  return 'inbound';
}

/**
 * POST /api/webhooks/telephony?key=...&brand=...&bot=...
 * Connecteur universel de Hotline téléphonique multi-marques.
 */
export async function POST(req: Request) {
  try {
    const limited = await enforce(WIDGET_RULES.session, req, 'webhook-telephony');
    if (limited) return limited;

    const db = supabaseAdmin();
    const { searchParams } = new URL(req.url);
    const keyParam = searchParams.get('key')?.trim();
    const brandSlug = searchParams.get('brand')?.trim().toLowerCase();
    const botSlug = searchParams.get('bot')?.trim().toLowerCase();

    let resolvedBrandId: string | null = null;
    let resolvedBotId: string | null = null;
    let telephony: Record<string, unknown> = {};

    if (keyParam) {
      const siteBundle = await getSiteByPublicKey(keyParam);
      if (siteBundle && siteBundle.site.is_active) {
        resolvedBrandId = siteBundle.brand.id;
        resolvedBotId = siteBundle.bot.id;
        const brandInt = (siteBundle.brand.integrations_config ?? {}) as Record<string, any>;
        const botTel = (siteBundle.bot.telephony_config ?? {}) as Record<string, any>;
        telephony = { ...(brandInt.telephony ?? {}), ...botTel };
      }
    }

    if (!resolvedBrandId && brandSlug) {
      const { data: br } = await db
        .from('brands')
        .select('id, integrations_config')
        .eq('slug', brandSlug)
        .eq('status', 'active')
        .maybeSingle();
      if (br) {
        resolvedBrandId = br.id;
        const brandInt = (br.integrations_config ?? {}) as Record<string, any>;
        telephony = (brandInt.telephony ?? {}) as Record<string, unknown>;
        if (botSlug) {
          const { data: bt } = await db
            .from('bots')
            .select('id, telephony_config')
            .eq('brand_id', br.id)
            .eq('slug', botSlug)
            .maybeSingle();
          if (bt) {
            resolvedBotId = bt.id;
            telephony = { ...telephony, ...((bt.telephony_config ?? {}) as Record<string, unknown>) };
          }
        }
        if (!resolvedBotId) {
          const { data: firstBt } = await db
            .from('bots')
            .select('id, telephony_config')
            .eq('brand_id', br.id)
            .order('is_default', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (firstBt) {
            resolvedBotId = firstBt.id;
            telephony = { ...telephony, ...((firstBt.telephony_config ?? {}) as Record<string, unknown>) };
          }
        }
      }
    }

    if (!resolvedBrandId || !resolvedBotId) {
      const def = await getDefaultBot();
      if (!def) {
        return NextResponse.json({ error: 'Aucune marque configurée.' }, { status: 503 });
      }
      resolvedBrandId = def.brand.id;
      resolvedBotId = def.bot.id;
      const brandInt = (def.brand.integrations_config ?? {}) as Record<string, any>;
      const botTel = (def.bot.telephony_config ?? {}) as Record<string, any>;
      telephony = { ...(brandInt.telephony ?? {}), ...botTel };
    }

    let expectedSecret = typeof telephony.webhook_secret === 'string' ? telephony.webhook_secret.trim() : '';
    if (!expectedSecret) {
      const { data: settingsRow } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
      const store =
        settingsRow?.suggestions && typeof settingsRow.suggestions === 'object' && !Array.isArray(settingsRow.suggestions)
          ? (settingsRow.suggestions as Record<string, unknown>)
          : {};
      const legacyTel = (store.telephony && typeof store.telephony === 'object'
        ? (store.telephony as Record<string, unknown>)
        : {}) as Record<string, unknown>;
      expectedSecret = typeof legacyTel.webhook_secret === 'string' ? legacyTel.webhook_secret.trim() : '';
      if (!telephony.hotline_provider && legacyTel.hotline_provider) {
        telephony.hotline_provider = legacyTel.hotline_provider;
      }
    }

    const providedSecret =
      req.headers.get('x-telephony-secret')?.trim() ||
      req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ||
      searchParams.get('secret')?.trim() ||
      '';

    if (!expectedSecret) {
      return NextResponse.json(
        { error: 'Connecteur Hotline non configuré : définissez un secret webhook dans Admin → Intégrations → Téléphonie.' },
        { status: 503 }
      );
    }
    if (!providedSecret || !safeSecretEqual(providedSecret, expectedSecret)) {
      return NextResponse.json({ error: 'Secret webhook téléphonie invalide.' }, { status: 401 });
    }

    const contentType = req.headers.get('content-type') || '';
    let rawBody: Record<string, unknown> = {};
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const form = await req.formData();
      form.forEach((v, k) => {
        rawBody[k] = typeof v === 'string' ? v : '';
      });
    } else {
      rawBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    }

    const data =
      rawBody.data && typeof rawBody.data === 'object' && !Array.isArray(rawBody.data)
        ? (rawBody.data as Record<string, unknown>)
        : rawBody;

    const provider = String(data.provider ?? rawBody.provider ?? telephony.hotline_provider ?? 'hotline')
      .trim()
      .slice(0, 40);

    const externalCallId =
      String(data.call_id ?? data.id ?? data.CallSid ?? data.cdr_id ?? '').trim().slice(0, 120) || null;

    const direction = normalizeDirection(data.direction ?? data.Direction);
    const durationSeconds = Math.max(
      0,
      Math.round(Number(data.duration_seconds ?? data.duration ?? data.CallDuration ?? data.incall_duration ?? 0) || 0)
    );
    const waitSeconds = Math.max(
      0,
      Math.round(Number(data.wait_seconds ?? data.waiting_time ?? data.ring_duration ?? 0) || 0)
    );
    const status = normalizeStatus(
      data.status ?? data.CallStatus ?? data.state ?? (durationSeconds > 0 ? 'answered' : 'missed')
    );

    const callerNumber =
      String(data.caller_number ?? data.from_number ?? data.From ?? data.raw_digits ?? data.caller ?? '')
        .trim()
        .slice(0, 40) || null;
    const callerName = String(data.caller_name ?? data.contact_name ?? '').trim().slice(0, 80) || null;

    const userObj = data.user && typeof data.user === 'object' ? (data.user as Record<string, unknown>) : null;
    const agentEmail = String(data.agent_email ?? userObj?.email ?? '').trim().toLowerCase() || null;
    let agentName = String(data.agent_name ?? userObj?.name ?? data.answered_by ?? '').trim().slice(0, 80) || null;
    let agentId: string | null = null;

    if (agentEmail || agentName) {
      const { data: agents } = await db.from('agents').select('id, email, full_name');
      const match = (agents ?? []).find(
        (a) =>
          (agentEmail && a.email.toLowerCase() === agentEmail) ||
          (agentName && (a.full_name ?? '').toLowerCase() === agentName.toLowerCase())
      );
      if (match) {
        agentId = match.id;
        agentName = match.full_name ?? match.email;
      }
    }

    const recordingUrl =
      String(data.recording_url ?? data.RecordingUrl ?? data.recording ?? '').trim().slice(0, 400) || null;
    const startedAt =
      typeof data.started_at === 'string' && !Number.isNaN(Date.parse(data.started_at))
        ? new Date(data.started_at).toISOString()
        : new Date().toISOString();

    const { data: inserted, error } = await db
      .from('call_logs')
      .insert({
        brand_id: resolvedBrandId,
        bot_id: resolvedBotId,
        external_call_id: externalCallId,
        provider,
        direction,
        status,
        caller_number: callerNumber,
        caller_name: callerName,
        agent_id: agentId,
        agent_name: agentName,
        duration_seconds: durationSeconds,
        wait_seconds: waitSeconds,
        recording_url: recordingUrl,
        started_at: startedAt,
        ended_at: new Date(Date.parse(startedAt) + durationSeconds * 1000).toISOString()
      })
      .select('id')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      id: inserted?.id ?? null,
      brandId: resolvedBrandId,
      botId: resolvedBotId,
      provider,
      status,
      agent_name: agentName,
      duration_seconds: durationSeconds
    });
  } catch (err) {
    console.error('[webhooks/telephony]', err);
    return NextResponse.json({ error: 'Erreur lors de la réception de l’événement téléphonique.' }, { status: 500 });
  }
}
