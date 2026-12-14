import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { chatCompletion, describeAiError } from '@/lib/mistral';
import {
  AI_PROVIDER_PRESETS,
  getActiveAiProviderConfig,
  invalidateAiProviderCache,
  isValidProviderUrl,
  maskApiKey,
  normalizeAiProviderConfig
} from '@/lib/ai-provider';
import { getDefaultOrganization, invalidateMultiBrandCache } from '@/lib/multi-brand';
import {
  getMonthlyAiUsageSummary,
  normalizeAiBudgetConfig,
  saveAiBudgetConfig
} from '@/lib/ai-budget';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { validateSafeUrl } from '@/lib/ssrf';
import { isUuid } from '@/lib/utils';
import type { Json } from '@/lib/supabase/database.types';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * GET /api/admin/ai-provider?botId=...
 * Retourne la config IA du bot (si surchargée) ou celle de l'organisation par défaut.
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const rawBotId = new URL(req.url).searchParams.get('botId');
    const botId = rawBotId && isUuid(rawBotId) ? rawBotId : undefined;

    let hasOverride = false;
    if (botId) {
      const { data: botRow } = await supabaseAdmin()
        .from('bots')
        .select('ai_provider_override')
        .eq('id', botId)
        .maybeSingle();
      hasOverride = Boolean(botRow?.ai_provider_override && typeof botRow.ai_provider_override === 'object');
    }

    const [cfg, budget] = await Promise.all([
      getActiveAiProviderConfig(botId),
      getMonthlyAiUsageSummary()
    ]);
    return NextResponse.json({
      provider: cfg.provider,
      model: cfg.model,
      base_url: cfg.base_url,
      disable_mistral: cfg.disable_mistral,
      has_api_key: Boolean(cfg.api_key),
      api_key_masked: maskApiKey(cfg.api_key),
      server_has_mistral_key: Boolean(process.env.MISTRAL_API_KEY),
      has_override: hasOverride,
      budget
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Impossible de charger la configuration IA.' }, { status: 500 });
  }
}

/**
 * PUT /api/admin/ai-provider
 * Enregistre la config IA (au niveau du bot si `botId` est fourni, sinon par défaut pour l'organisation).
 */
export async function PUT(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    await requireAdmin();

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Corps de requête invalide.' }, { status: 400 });
    }

    const botId = typeof body.botId === 'string' && isUuid(body.botId) ? body.botId : undefined;
    const db = supabaseAdmin();

    if (botId && body.use_org_default === true) {
      const { error } = await db.from('bots').update({ ai_provider_override: null }).eq('id', botId);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      invalidateAiProviderCache(botId);
      invalidateMultiBrandCache(botId);
      if (body.budget && typeof body.budget === 'object') {
        await saveAiBudgetConfig(normalizeAiBudgetConfig(body.budget));
      }
      const [orgCfg, budget] = await Promise.all([getActiveAiProviderConfig(), getMonthlyAiUsageSummary()]);
      return NextResponse.json({
        ok: true,
        has_override: false,
        provider: orgCfg.provider,
        model: orgCfg.model,
        base_url: orgCfg.base_url,
        disable_mistral: orgCfg.disable_mistral,
        has_api_key: Boolean(orgCfg.api_key),
        api_key_masked: maskApiKey(orgCfg.api_key),
        server_has_mistral_key: Boolean(process.env.MISTRAL_API_KEY),
        budget
      });
    }

    const current = await getActiveAiProviderConfig(botId);
    const keepExisting = body.keep_existing_key === true && body.provider === current.provider;
    const clearKey = body.clear_api_key === true;
    const submittedKey = typeof body.api_key === 'string' ? body.api_key.trim() : '';

    const finalKey = clearKey
      ? ''
      : submittedKey
        ? submittedKey
        : keepExisting
          ? current.api_key
          : '';

    const next = normalizeAiProviderConfig({
      provider: body.provider,
      api_key: finalKey,
      model: body.model,
      base_url: body.base_url,
      disable_mistral: body.disable_mistral
    });

    const preset = AI_PROVIDER_PRESETS[next.provider];
    if (preset.needsKey && !next.api_key) {
      return NextResponse.json(
        { error: `Une clé API est requise pour activer ${preset.shortLabel}.` },
        { status: 400 }
      );
    }
    if (next.provider === 'custom') {
      if (!isValidProviderUrl(next.base_url)) {
        return NextResponse.json(
          { error: 'L’URL personnalisée doit être une adresse HTTPS publique valide (ex. https://openrouter.ai/api/v1).' },
          { status: 400 }
        );
      }
      const ssrfCheck = await validateSafeUrl(next.base_url, { allowHttp: false });
      if (!ssrfCheck.safe) {
        return NextResponse.json(
          { error: `URL personnalisée refusée par sécurité anti-SSRF : ${ssrfCheck.reason}` },
          { status: 400 }
        );
      }
    }

    if (botId) {
      const { error } = await db
        .from('bots')
        .update({ ai_provider_override: next as unknown as Json })
        .eq('id', botId);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      invalidateAiProviderCache(botId);
      invalidateMultiBrandCache(botId);
    } else {
      const org = await getDefaultOrganization();
      if (!org) return NextResponse.json({ error: 'Organisation introuvable.' }, { status: 404 });
      const rawStore = (org.settings ?? {}) as Record<string, unknown>;
      const { error } = await db
        .from('organizations')
        .update({
          settings: { ...rawStore, ai_provider: next } as unknown as Json
        })
        .eq('id', org.id);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      invalidateAiProviderCache();
      invalidateMultiBrandCache();
    }

    if (body.budget && typeof body.budget === 'object') {
      await saveAiBudgetConfig(normalizeAiBudgetConfig(body.budget));
    }
    const budget = await getMonthlyAiUsageSummary();

    return NextResponse.json({
      ok: true,
      has_override: Boolean(botId),
      provider: next.provider,
      model: next.model,
      base_url: next.base_url,
      disable_mistral: next.disable_mistral,
      has_api_key: Boolean(next.api_key),
      api_key_masked: maskApiKey(next.api_key),
      server_has_mistral_key: Boolean(process.env.MISTRAL_API_KEY),
      budget
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Erreur lors de la sauvegarde du moteur IA.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/ai-provider
 * Teste immédiatement la connexion avec le fournisseur et la clé API saisis.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const admin = await requireAdmin();
    const limited = await enforce(AGENT_RULES.adminAi, req, admin.id);
    if (limited) return limited;

    const body = await req.json().catch(() => ({}));
    const botId = typeof body?.botId === 'string' && isUuid(body.botId) ? body.botId : undefined;
    const current = await getActiveAiProviderConfig(botId);
    const submittedKey = typeof body?.api_key === 'string' ? body.api_key.trim() : '';
    const testConfig = normalizeAiProviderConfig({
      provider: body?.provider ?? current.provider,
      api_key:
        submittedKey ||
        (body?.keep_existing_key && (body?.provider ?? current.provider) === current.provider ? current.api_key : ''),
      model: body?.model ?? current.model,
      base_url: body?.base_url ?? current.base_url,
      disable_mistral: body?.disable_mistral ?? current.disable_mistral
    });

    if (testConfig.provider === 'disabled') {
      return NextResponse.json({
        ok: true,
        latencyMs: 0,
        reply: 'Mode sans IA actif : aucun appel externe ne sera effectué.'
      });
    }

    if (testConfig.provider === 'custom') {
      const ssrfCheck = await validateSafeUrl(testConfig.base_url, { allowHttp: false });
      if (!ssrfCheck.safe) {
        return NextResponse.json({ ok: false, error: `URL refusée (anti-SSRF) : ${ssrfCheck.reason}` }, { status: 400 });
      }
    }

    const startedAt = Date.now();
    const reply = await chatCompletion(
      [
        { role: 'system', content: 'Tu es un test de connectivité. Réponds uniquement par : OK.' },
        { role: 'user', content: 'Test connexion' }
      ],
      { temperature: 0, maxTokens: 16, overrideConfig: testConfig }
    );

    return NextResponse.json({
      ok: true,
      provider: testConfig.provider,
      model: testConfig.model,
      reply: reply || 'OK',
      latencyMs: Date.now() - startedAt
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const described = describeAiError(err);
    return NextResponse.json({ ok: false, error: described.message }, { status: 200 });
  }
}
