import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { getBotWithBrand, getDefaultBot, getDefaultOrganization, invalidateMultiBrandCache } from '@/lib/multi-brand';
import { invalidateSecuritySettingsCache } from '@/lib/rate-limit';
import { normalizeExternalVisitorCard } from '@/lib/external-card-pure';
import { validateSafeUrl } from '@/lib/ssrf';
import { isUuid } from '@/lib/utils';
import type { Database, Json } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';

const BOT_SECTION_MAP: Record<string, 'routing_config' | 'triggers_config' | 'prechat_config' | 'incident_config' | 'profiles_config'> = {
  routing: 'routing_config',
  triggers: 'triggers_config',
  prechat: 'prechat_config',
  incident: 'incident_config',
  profiles: 'profiles_config'
};

const BRAND_INTEGRATION_SECTIONS = new Set([
  'telephony',
  'slack',
  'webhooks',
  'shopify',
  'stripe',
  'integrations',
  'inbound_email',
  'external_visitor_card'
]);

const ORG_SECTIONS = new Set(['security']);

const ALLOWED_SECTIONS = new Set([
  ...Object.keys(BOT_SECTION_MAP),
  ...BRAND_INTEGRATION_SECTIONS,
  ...ORG_SECTIONS
]);

/** GET /api/admin/advanced-settings?section=...&botId=...&brandId=... */
export async function GET(request: Request) {
  try {
    await requireAdmin();
  } catch (err: unknown) {
    const error = err as { status?: number; message?: string };
    return NextResponse.json({ error: error.message ?? 'Accès refusé' }, { status: error.status ?? 403 });
  }

  const { searchParams } = new URL(request.url);
  const section = searchParams.get('section');
  const botIdParam = searchParams.get('botId');
  const brandIdParam = searchParams.get('brandId');

  const db = supabaseAdmin();
  const bundle = botIdParam && isUuid(botIdParam) ? await getBotWithBrand(botIdParam) : await getDefaultBot();
  const org = bundle?.organization ?? (await getDefaultOrganization());
  const orgSettings = ((org?.settings ?? {}) as Record<string, unknown>);

  let brandIntegrations: Record<string, unknown> = (bundle?.brand.integrations_config ?? {}) as Record<string, unknown>;
  if (brandIdParam && isUuid(brandIdParam)) {
    const { data: brandRow } = await db
      .from('brands')
      .select('integrations_config')
      .eq('id', brandIdParam)
      .maybeSingle();
    if (brandRow?.integrations_config && typeof brandRow.integrations_config === 'object') {
      brandIntegrations = brandRow.integrations_config as Record<string, unknown>;
    }
  }

  if (section === 'integrations') {
    return NextResponse.json({
      telephony: brandIntegrations.telephony ?? bundle?.bot.telephony_config ?? null,
      slack: brandIntegrations.slack ?? null,
      shopify: brandIntegrations.shopify ?? null,
      stripe: brandIntegrations.stripe ?? null,
      integrations: brandIntegrations.integrations ?? null,
      inbound_email: brandIntegrations.inbound_email ?? null,
      external_visitor_card: brandIntegrations.external_visitor_card ?? null
    });
  }

  if (section && section in BOT_SECTION_MAP) {
    const col = BOT_SECTION_MAP[section];
    return NextResponse.json({ [section]: bundle?.bot[col] ?? null });
  }

  if (section && BRAND_INTEGRATION_SECTIONS.has(section)) {
    return NextResponse.json({ [section]: brandIntegrations[section] ?? null });
  }

  if (section && ORG_SECTIONS.has(section)) {
    return NextResponse.json({ [section]: orgSettings[section] ?? null });
  }

  return NextResponse.json({
    routing: bundle?.bot.routing_config ?? null,
    triggers: bundle?.bot.triggers_config ?? null,
    prechat: bundle?.bot.prechat_config ?? null,
    profiles: bundle?.bot.profiles_config ?? null,
    incident: bundle?.bot.incident_config ?? null,
    webhooks: brandIntegrations.webhooks ?? null,
    security: orgSettings.security ?? null,
    telephony: brandIntegrations.telephony ?? null,
    slack: brandIntegrations.slack ?? null,
    integrations: brandIntegrations.integrations ?? null
  });
}

/** PUT /api/admin/advanced-settings — enregistre une section dans l'entité adaptée (bot, marque ou organisation). */
export async function PUT(request: Request) {
  if (origineEtrangere(request)) {
    return NextResponse.json({ error: 'Origine non autorisée' }, { status: 403 });
  }
  try {
    await requireAdmin();
  } catch (err: unknown) {
    const error = err as { status?: number; message?: string };
    return NextResponse.json({ error: error.message ?? 'Accès refusé' }, { status: error.status ?? 403 });
  }

  const body = await request.json().catch(() => null);
  const section = typeof body?.section === 'string' ? body.section.trim() : '';
  if (!section || !ALLOWED_SECTIONS.has(section) || body?.data === undefined) {
    return NextResponse.json({ error: 'Section valide et données requises' }, { status: 400 });
  }

  if (section === 'webhooks') {
    const data = body.data as { url?: unknown; secret?: unknown } | null;
    const url = typeof data?.url === 'string' ? data.url.trim() : '';
    const secret = typeof data?.secret === 'string' ? data.secret.trim() : '';
    if (url && secret.length < 16) {
      return NextResponse.json(
        { error: 'Un secret de signature d’au moins 16 caractères est requis pour activer un webhook.' },
        { status: 400 }
      );
    }
  }

  let cleanData = body.data;
  if (section === 'incident') {
    const raw = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;
    cleanData = {
      enabled: Boolean(raw.enabled),
      title: typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : 'Incident en cours',
      message:
        typeof raw.message === 'string'
          ? raw.message.trim().slice(0, 400)
          : 'Nous rencontrons actuellement un incident technique. Nos équipes travaillent au rétablissement du service.',
      severity: raw.severity === 'critical' ? 'critical' : 'warning',
      pause_new_messages: Boolean(raw.pause_new_messages),
      updated_at: new Date().toISOString()
    };
  }
  if (section === 'external_visitor_card') {
    const normalizedCard = normalizeExternalVisitorCard(body.data);
    if (normalizedCard.enabled) {
      if (!normalizedCard.url_template) {
        return NextResponse.json(
          { error: 'Saisissez une URL HTTPS valide pour activer la carte externe.' },
          { status: 400 }
        );
      }
      const probeUrl = normalizedCard.url_template.replace(/\{\{[^}]+\}\}/g, 'sample');
      const ssrf = await validateSafeUrl(probeUrl, { allowHttp: false });
      if (!ssrf.safe) {
        return NextResponse.json(
          { error: `URL de carte externe refusée : ${ssrf.reason}` },
          { status: 400 }
        );
      }
    }
    cleanData = normalizedCard;
  }

  const db = supabaseAdmin();
  const reqBotId = typeof body?.botId === 'string' && isUuid(body.botId) ? body.botId : null;
  const reqBrandId = typeof body?.brandId === 'string' && isUuid(body.brandId) ? body.brandId : null;
  const bundle = reqBotId ? await getBotWithBrand(reqBotId) : await getDefaultBot();

  if (section in BOT_SECTION_MAP) {
    if (!bundle) return NextResponse.json({ error: 'Assistant introuvable.' }, { status: 404 });
    const col = BOT_SECTION_MAP[section];
    const botUpdate = { [col]: cleanData as Json } as Database['public']['Tables']['bots']['Update'];
    const { error } = await db
      .from('bots')
      .update(botUpdate)
      .eq('id', bundle.bot.id);
    if (error) return NextResponse.json({ error: 'Échec de sauvegarde.' }, { status: 500 });
    invalidateMultiBrandCache(bundle.bot.id);

    if (section === 'incident') {
      try {
        const sinceIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
        const { data: activeConvs } = await db
          .from('conversations')
          .select('id')
          .eq('bot_id', bundle.bot.id)
          .neq('status', 'resolved')
          .gte('updated_at', sinceIso)
          .limit(200);
        if (activeConvs && activeConvs.length > 0) {
          const payloadIncident = (cleanData as { enabled?: boolean }).enabled ? cleanData : null;
          await Promise.allSettled(
            activeConvs.map((c) => broadcast(`conv:${c.id}`, 'incident:update', { incident: payloadIncident }))
          );
        }
      } catch (err) {
        console.warn('[advanced-settings] diffusion incident ignorée:', err);
      }
    }

    return NextResponse.json({ success: true, [section]: cleanData });
  }

  if (BRAND_INTEGRATION_SECTIONS.has(section)) {
    const targetBrandId = reqBrandId ?? bundle?.brand.id;
    if (!targetBrandId) return NextResponse.json({ error: 'Marque introuvable.' }, { status: 404 });
    const { data: brandRow } = await db
      .from('brands')
      .select('integrations_config')
      .eq('id', targetBrandId)
      .maybeSingle();
    const currentInt =
      brandRow?.integrations_config && typeof brandRow.integrations_config === 'object'
        ? (brandRow.integrations_config as Record<string, unknown>)
        : {};
    const { error } = await db
      .from('brands')
      .update({
        integrations_config: { ...currentInt, [section]: cleanData } as Json
      })
      .eq('id', targetBrandId);
    if (error) return NextResponse.json({ error: 'Échec de sauvegarde.' }, { status: 500 });

    if (reqBotId && (section === 'webhooks' || section === 'telephony')) {
      const botCol = section === 'webhooks' ? 'webhooks_config' : 'telephony_config';
      const botPatch = { [botCol]: cleanData as Json } as Database['public']['Tables']['bots']['Update'];
      await db.from('bots').update(botPatch).eq('id', reqBotId);
    } else if (!reqBotId && section === 'telephony') {
      // Réinitialise une éventuelle surcharge héritée au niveau bot pour que le réglage de marque prime.
      await db.from('bots').update({ telephony_config: null }).eq('brand_id', targetBrandId);
    }

    invalidateMultiBrandCache();
    return NextResponse.json({ success: true, [section]: cleanData });
  }

  if (ORG_SECTIONS.has(section)) {
    const org = bundle?.organization ?? (await getDefaultOrganization());
    if (!org) return NextResponse.json({ error: 'Organisation introuvable.' }, { status: 404 });
    const currentSettings = (org.settings ?? {}) as Record<string, unknown>;
    const { error } = await db
      .from('organizations')
      .update({
        settings: { ...currentSettings, [section]: cleanData } as Json
      })
      .eq('id', org.id);
    if (error) return NextResponse.json({ error: 'Échec de sauvegarde.' }, { status: 500 });
    invalidateMultiBrandCache();
    invalidateSecuritySettingsCache();
    return NextResponse.json({ success: true, [section]: cleanData });
  }

  return NextResponse.json({ error: 'Section non prise en charge.' }, { status: 400 });
}

export const PATCH = PUT;
