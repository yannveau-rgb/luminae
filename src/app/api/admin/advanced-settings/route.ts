import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { Json } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';

const ALLOWED_SECTIONS = new Set([
  'routing',
  'triggers',
  'prechat',
  'webhooks',
  'security',
  'telephony',
  'slack',
  'shopify',
  'stripe',
  'integrations',
  'workflows',
  'visualWorkflows',
  'incident',
  'profiles',
  'inbound_email'
]);

function normalizeStore(raw: unknown): Record<string, unknown> {
  if (Array.isArray(raw)) {
    return { initial_suggestions: raw };
  }
  if (raw && typeof raw === 'object') {
    const copy = { ...(raw as Record<string, unknown>) };
    for (const k of Object.keys(copy)) {
      if (/^\d+$/.test(k)) delete copy[k];
    }
    return copy;
  }
  return {};
}

/** GET /api/admin/advanced-settings — Récupère les configurations avancées (routing, triggers, prechat, webhooks, security). */
export async function GET(request: Request) {
  try {
    await requireAdmin();
  } catch (err: unknown) {
    const error = err as { status?: number; message?: string };
    return NextResponse.json({ error: error.message ?? 'Accès refusé' }, { status: error.status ?? 403 });
  }

  const { searchParams } = new URL(request.url);
  const section = searchParams.get('section');

  const db = supabaseAdmin();
  const { data: settingsRow } = await db
    .from('bot_settings')
    .select('suggestions')
    .eq('id', 1)
    .maybeSingle();

  const store = normalizeStore(settingsRow?.suggestions);

  if (section === 'integrations') {
    return NextResponse.json({
      telephony: store.telephony ?? null,
      slack: store.slack ?? null,
      shopify: store.shopify ?? null,
      stripe: store.stripe ?? null,
      integrations: store.integrations ?? null,
      inbound_email: store.inbound_email ?? null
    });
  }

  if (section === 'workflows') {
    return NextResponse.json({
      workflows: store.workflows ?? null,
      visualWorkflows: store.visualWorkflows ?? null
    });
  }

  if (section && ALLOWED_SECTIONS.has(section) && store[section]) {
    return NextResponse.json({ [section]: store[section] });
  }

  return NextResponse.json({
    routing: store.routing ?? null,
    triggers: store.triggers ?? null,
    prechat: store.prechat ?? null,
    webhooks: store.webhooks ?? null,
    security: store.security ?? null,
    telephony: store.telephony ?? null,
    slack: store.slack ?? null,
    integrations: store.integrations ?? null,
    workflows: store.workflows ?? null,
    visualWorkflows: store.visualWorkflows ?? null,
    incident: store.incident ?? null
  });
}

/** PUT /api/admin/advanced-settings — Enregistre une section de configuration avancée. */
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

  // Un webhook sortant sans secret part sans signature : un récepteur qui se
  // contente de « vérifier si l'en-tête est présent » accepterait alors
  // n'importe quel appel (SEC-N3). On refuse la configuration.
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

  const db = supabaseAdmin();
  const { data: settingsRow } = await db
    .from('bot_settings')
    .select('suggestions')
    .eq('id', 1)
    .maybeSingle();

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

  const currentStore = normalizeStore(settingsRow?.suggestions);
  const updatedStore = {
    ...currentStore,
    [section]: cleanData,
    ...(body.visualWorkflows !== undefined ? { visualWorkflows: body.visualWorkflows } : {})
  };

  const { error: updateErr } = await db
    .from('bot_settings')
    .update({
      suggestions: updatedStore as unknown as Json,
      updated_at: new Date().toISOString()
    })
    .eq('id', 1);

  if (updateErr) {
    console.error('[admin/advanced-settings] PUT', updateErr);
    return NextResponse.json({ error: 'Échec de la sauvegarde de la configuration.' }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    [section]: body.data,
    visualWorkflows: body.visualWorkflows ?? currentStore.visualWorkflows ?? null
  });
}

export const PATCH = PUT;
