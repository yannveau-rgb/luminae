import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { chatCompletion, CHAT_MODEL } from '@/lib/mistral';
import { getActiveAiProviderConfig } from '@/lib/ai-provider';
import { normalizeBotSettings } from '@/lib/bot-settings';
import { retrieveContext } from '@/lib/rag';
import { buildBotMessages, NO_ANSWER, smallTalkKind } from '@/lib/ai-prompts';
import { wantsHumanAgent } from '@/lib/human-intent';
import { teamAvailability } from '@/lib/business-hours';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import {
  evaluateProfileRules,
  interpolateProfileText,
  normalizeProfileKey,
  PROFILE_META,
  resolveProfilesMap,
  sanitizeCustomMetadata,
  type ProfileConfig
} from '@/lib/profiles';
import { getBotWithBrand, getDefaultBot } from '@/lib/multi-brand';
import { evaluateBotRulesForMessage } from '@/lib/bot-rules';
import { simulateVisualWorkflow } from '@/lib/workflow-engine';
import type { VisualWorkflow } from '@/lib/visual-workflow';
import { isUuid } from '@/lib/utils';
import type { BotSettings, DecisionTrace, Message } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * POST /api/admin/agent-test
 *
 * Banc de test de l'agent : rejoue le pipeline réel (intention humaine →
 * small talk → RAG hybride → Mistral) **sans rien persister**. Aucune
 * conversation, aucun message, aucun feedback n'est créé : tester ne doit pas
 * polluer les statistiques ni la boîte de réception.
 *
 * Deux configurations sont distinguées explicitement :
 *  - `saved` : celle qui répond réellement aux visiteurs ;
 *  - `draft` : les modifications non enregistrées envoyées par l'interface.
 */

interface TestBody {
  botId?: unknown;
  question?: unknown;
  draft?: unknown;
  includeDrafts?: unknown;
  history?: unknown;
  profileKey?: unknown;
  draftProfile?: unknown;
  visitorName?: unknown;
  customContext?: unknown;
  deviceContext?: unknown;
  isOffline?: unknown;
}

function asString(value: unknown, max: number): string | undefined {
  return typeof value === 'string' ? value.trim().slice(0, max) : undefined;
}

function asNumber(value: unknown, min: number, max: number): number | undefined {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

/** Ne reprend du brouillon que les champs connus, typés et bornés. */
function applyDraft(base: BotSettings, raw: unknown): BotSettings {
  if (!raw || typeof raw !== 'object') return base;
  const d = raw as Record<string, unknown>;
  const next: BotSettings = { ...base };

  const botName = asString(d.bot_name, 60);
  if (botName) next.bot_name = botName;
  for (const key of ['welcome_message', 'fallback_message', 'offline_message'] as const) {
    const v = asString(d[key], 500);
    if (v !== undefined) next[key] = v;
  }
  for (const key of ['company_name', 'company_activity', 'brand_vibe', 'custom_instructions', 'company_description'] as const) {
    const v = asString(d[key], 1500);
    if (v !== undefined) next[key] = v;
  }
  if (d.tone === 'formal' || d.tone === 'casual') next.tone = d.tone;
  if (d.reply_length === 'concise' || d.reply_length === 'normal' || d.reply_length === 'detailed') {
    next.reply_length = d.reply_length;
  }
  if (typeof d.small_talk_enabled === 'boolean') next.small_talk_enabled = d.small_talk_enabled;
  const threshold = asNumber(d.rag_threshold, 0, 1);
  if (threshold !== undefined) next.rag_threshold = threshold;
  const topK = asNumber(d.rag_top_k, 1, 10);
  if (topK !== undefined) next.rag_top_k = Math.round(topK);

  return next;
}

export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent('admin');

    // Deux appels IA par test (embedding + complétion) : quota borné.
    const limited = await enforce(AGENT_RULES.agentTest, req, `agent:${agent.id}`);
    if (limited) return limited;

    const body = (await req.json().catch(() => ({}))) as TestBody;
    const question = asString(body.question, 500);
    if (!question) {
      return NextResponse.json({ error: 'Posez une question (500 caractères maximum).' }, { status: 400 });
    }

    const reqBotId = typeof body.botId === 'string' && isUuid(body.botId) ? body.botId : null;
    const bundle = reqBotId ? await getBotWithBrand(reqBotId) : await getDefaultBot();
    if (!bundle) {
      return NextResponse.json(
        { error: 'Réglages de l’assistant introuvables.' },
        { status: 404 }
      );
    }

    const savedSettings = bundle.normalizedSettings;
    const settings = body.draft ? applyDraft(savedSettings, body.draft) : savedSettings;

    // Historique de test optionnel, borné aux 8 derniers échanges.
    const history: Pick<Message, 'sender' | 'content'>[] = Array.isArray(body.history)
      ? (body.history as Array<Record<string, unknown>>)
          .filter((m) => (m.sender === 'visitor' || m.sender === 'bot') && typeof m.content === 'string')
          .slice(-8)
          .map((m) => ({ sender: m.sender as 'visitor' | 'bot', content: String(m.content).slice(0, 500) }))
      : [];

    const startedAt = Date.now();
    const rawProfile = asString(body.profileKey, 60) || 'visiteur';
    const profileKey = normalizeProfileKey(body.profileKey);
    const savedProfiles = resolveProfilesMap({ profiles: bundle.bot.profiles_config });
    const activeProfile: ProfileConfig =
      body.draftProfile && typeof body.draftProfile === 'object'
        ? { ...savedProfiles[profileKey], ...(body.draftProfile as Partial<ProfileConfig>), key: profileKey }
        : savedProfiles[profileKey];
    const profileMeta = PROFILE_META[profileKey];
    const visitorName = asString(body.visitorName, 60) || null;
    const customContext = sanitizeCustomMetadata(body.customContext);
    const rawDev =
      body.deviceContext && typeof body.deviceContext === 'object'
        ? (body.deviceContext as Record<string, unknown>)
        : {};
    const deviceCtx = {
      os: asString(rawDev.os, 60) ?? 'Windows 11',
      browser: asString(rawDev.browser, 60) ?? 'Chrome 131',
      device: asString(rawDev.device, 30) ?? 'desktop',
      pageUrl: asString(rawDev.pageUrl, 200) ?? '/examen',
      language: asString(rawDev.language, 16) ?? 'fr'
    };

    const availabilityNow = await teamAvailability(bundle.brand.id).catch(() => null);
    const effectiveOffline =
      typeof body.isOffline === 'boolean'
        ? body.isOffline
        : availabilityNow
          ? !availabilityNow.open || availabilityNow.availableAgents.length === 0
          : false;

    const base = {
      used: body.draft || body.draftProfile ? 'draft' : 'saved',
      settingsUpdatedAt: bundle.bot.updated_at ?? null,
      botId: bundle.bot.id,
      brandId: bundle.brand.id,
      model: CHAT_MODEL,
      historyLength: history.length,
      profile: { key: profileKey, label: rawProfile !== 'visiteur' ? rawProfile : profileMeta.label, emoji: profileMeta.emoji }
    };

    let ruleOverride: {
      collectionIds?: string[] | null;
      extraInstructions?: string | null;
      ruleTraceBase?: Partial<DecisionTrace>;
    } | null = null;

    // 0) Liste unique de règles « Quand -> Alors » (même moteur que la production)
    const rulesEval = await evaluateBotRulesForMessage(
      bundle.bot.id,
      {
        message: question,
        profile: rawProfile,
        metadata: customContext,
        browser: deviceCtx.browser,
        os: deviceCtx.os,
        device: deviceCtx.device,
        pageUrl: deviceCtx.pageUrl,
        isOffline: effectiveOffline
      },
      { includeDrafts: Boolean(body.draft || body.includeDrafts) }
    ).catch(() => ({ hasConfiguredRules: false, winner: null }));

    if (rulesEval.hasConfiguredRules) {
      const winner = rulesEval.winner;
      if (winner) {
        const act = winner.rule.action;
        const ruleTraceBase: Partial<DecisionTrace> = {
          rule_id: winner.rule.id,
          rule_name: winner.rule.name,
          rule_position: winner.rule.position,
          matched_conditions: winner.matchedLabels
        };
        const renderedMsg = act.message
          ? interpolateProfileText(act.message, {
              name: visitorName,
              metadata: customContext,
              deviceContext: deviceCtx
            })
          : '';

        if (act.type === 'transfer_human') {
          const visitorMessage = renderedMsg || settings.fallback_message;
          const decisionTrace: DecisionTrace = {
            kind: 'escalate',
            escalation_reason: 'rule_transfer',
            ...ruleTraceBase,
            latency_ms: Date.now() - startedAt
          };
          return NextResponse.json({
            ...base,
            ok: true,
            decision: 'escalate',
            reason: 'rule_transfer',
            answer: null,
            visitorMessage,
            decisionTrace,
            sources: [],
            latencyMs: Date.now() - startedAt
          });
        }

        if (act.type === 'reply_fixed') {
          const replyText = renderedMsg || 'Réponse fixe configurée (message vide).';
          const decisionTrace: DecisionTrace = {
            kind: 'rule',
            ...ruleTraceBase,
            latency_ms: Date.now() - startedAt
          };
          return NextResponse.json({
            ...base,
            ok: true,
            decision: 'rule',
            reason: 'rule:reply_fixed',
            answer: replyText,
            visitorMessage: replyText,
            decisionTrace,
            sources: [],
            latencyMs: Date.now() - startedAt
          });
        }

        if (act.type === 'trigger_diagnostic') {
          const diagLabel =
            act.diagnostic_kind === 'speed_test'
              ? 'Lancement du test de débit internet.'
              : act.diagnostic_kind === 'media_test'
                ? 'Ouverture du testeur Micro & Caméra.'
                : 'Demande de résumé technique navigateur.';
          const replyText = renderedMsg || diagLabel;
          const decisionTrace: DecisionTrace = {
            kind: 'diagnostic',
            ...ruleTraceBase,
            latency_ms: Date.now() - startedAt
          };
          return NextResponse.json({
            ...base,
            ok: true,
            decision: 'rule',
            reason: 'rule:trigger_diagnostic',
            answer: replyText,
            visitorMessage: replyText,
            decisionTrace,
            sources: [],
            latencyMs: Date.now() - startedAt
          });
        }

        if (act.type === 'launch_workflow' && act.workflow_id) {
          const db = supabaseAdmin();
          const { data: wfRow } = await db
            .from('workflows')
            .select('id, name, kind, definition')
            .eq('id', act.workflow_id)
            .maybeSingle();

          const sim =
            wfRow && wfRow.kind === 'visual'
              ? simulateVisualWorkflow(wfRow.definition as unknown as VisualWorkflow, {
                  sourceUrl: deviceCtx.pageUrl,
                  isOffline: effectiveOffline,
                  visitorName,
                  metadata: customContext,
                  deviceContext: deviceCtx
                })
              : null;

          const replyText =
            sim && sim.botReplies.length > 0
              ? sim.botReplies.join('\n\n')
              : wfRow
                ? `Parcours « ${wfRow.name} » déclenché.`
                : 'Parcours introuvable.';

          const decisionTrace: DecisionTrace = {
            kind: 'workflow',
            ...ruleTraceBase,
            workflow_id: wfRow?.id ?? act.workflow_id,
            workflow_name: wfRow?.name ?? 'Parcours',
            latency_ms: Date.now() - startedAt
          };
          return NextResponse.json({
            ...base,
            ok: true,
            decision: 'workflow',
            reason: 'rule:launch_workflow',
            answer: replyText,
            visitorMessage: replyText,
            decisionTrace,
            sources: [],
            latencyMs: Date.now() - startedAt
          });
        }

        if (act.type === 'reply_rag') {
          ruleOverride = {
            collectionIds: act.collection_ids ?? null,
            extraInstructions: winner.rule.instructions || null,
            ruleTraceBase
          };
        }
      }
    } else {
      // Repli hérité si aucune règle unifiée n'est encore configurée pour ce bot
      if (activeProfile.routing === 'direct_human') {
        const msg =
          interpolateProfileText(activeProfile.directHumanMessage, {
            name: visitorName,
            metadata: customContext,
            deviceContext: deviceCtx
          }) || settings.fallback_message;
        return NextResponse.json({
          ...base,
          ok: true,
          decision: 'escalate',
          reason: 'profile_direct_human',
          answer: null,
          visitorMessage: msg,
          decisionTrace: {
            kind: 'escalate',
            escalation_reason: 'explicit',
            matched_conditions: [`Profil = ${profileMeta.label}`],
            latency_ms: Date.now() - startedAt
          } satisfies DecisionTrace,
          trace: {
            type: 'direct_human',
            label: `Transfert direct (${profileMeta.label}) · Priorité ${activeProfile.directHumanPriority.toUpperCase()}`
          },
          sources: [],
          latencyMs: Date.now() - startedAt
        });
      }

      const ruleMatch = evaluateProfileRules(activeProfile, {
        message: question,
        os: deviceCtx.os,
        browser: deviceCtx.browser,
        device: deviceCtx.device,
        pageUrl: deviceCtx.pageUrl,
        language: deviceCtx.language,
        custom: customContext
      });
      if (ruleMatch) {
        const { rule, matchedBy } = ruleMatch;
        const msgText = interpolateProfileText(rule.replyMessage || '', {
          name: visitorName,
          metadata: customContext,
          deviceContext: deviceCtx
        });
        const actionLabels: Record<string, string> = {
          transfer_human: 'Transfert conseiller',
          reply_fixed: 'Réponse fixe certifiée',
          trigger_media_test: 'Ouverture Test Micro & Caméra',
          trigger_speed_test: 'Lancement Test de débit internet'
        };
        return NextResponse.json({
          ...base,
          ok: true,
          decision: rule.actionType === 'transfer_human' ? 'escalate' : 'rule',
          reason: `rule:${rule.actionType}`,
          answer: rule.actionType === 'transfer_human' ? null : msgText || actionLabels[rule.actionType],
          visitorMessage: msgText || actionLabels[rule.actionType],
          decisionTrace: {
            kind: rule.actionType === 'transfer_human' ? 'escalate' : 'rule',
            rule_id: rule.id,
            rule_name: rule.name,
            matched_conditions: [matchedBy],
            ...(rule.actionType === 'transfer_human' ? { escalation_reason: 'rule_transfer' } : {}),
            latency_ms: Date.now() - startedAt
          } satisfies DecisionTrace,
          trace: {
            type: 'rule',
            ruleId: rule.id,
            ruleName: rule.name,
            matchedBy,
            actionLabel: actionLabels[rule.actionType] ?? rule.actionType,
            priority: rule.priority ?? null,
            autoTag: rule.autoTag ?? null
          },
          sources: [],
          latencyMs: Date.now() - startedAt
        });
      }
    }

    const effectiveSettings = ruleOverride?.extraInstructions
      ? {
          ...settings,
          custom_instructions: [settings.custom_instructions, ruleOverride.extraInstructions].filter(Boolean).join('\n\n')
        }
      : settings;

    const aiProviderCfg = await getActiveAiProviderConfig(bundle.bot.id);
    if (aiProviderCfg.provider === 'disabled') {
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'ai_disabled',
        answer: null,
        visitorMessage: settings.fallback_message,
        sources: [],
        latencyMs: Date.now() - startedAt
      });
    }
    if (aiProviderCfg.provider === 'mistral' && !aiProviderCfg.api_key && !process.env.MISTRAL_API_KEY) {
      return NextResponse.json(
        {
          ...base,
          ok: false,
          error:
            'MISTRAL_API_KEY n’est pas configurée dans cet environnement : le moteur IA ne peut pas être testé ici.'
        },
        { status: 503 }
      );
    }

    // 1) Demande explicite d'un humain — même règle que le moteur.
    if (wantsHumanAgent(question)) {
      const availability = availabilityNow;
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'explicit',
        answer: null,
        visitorMessage: !effectiveOffline
          ? effectiveSettings.fallback_message
          : `${effectiveSettings.offline_message} ${availability?.waitPhrase ?? ''}`.trim(),
        availability: availability
          ? { open: !effectiveOffline, availableAgents: availability.availableAgents.length }
          : { open: !effectiveOffline, availableAgents: 0 },
        decisionTrace: {
          kind: 'escalate',
          escalation_reason: 'explicit',
          ...(ruleOverride?.ruleTraceBase ?? {}),
          latency_ms: Date.now() - startedAt
        } satisfies DecisionTrace,
        sources: [],
        latencyMs: Date.now() - startedAt
      });
    }

    // 2) Small talk — réponse directe, sans RAG (identique au moteur).
    const talk = smallTalkKind(question);
    if (talk) {
      const reply =
        talk === 'greeting'
          ? effectiveSettings.small_talk_enabled
            ? `Bonjour${visitorName ? ` ${visitorName}` : ''} ! Ravi de vous lire 😊 Posez-moi votre question, je fais de mon mieux pour vous aider immédiatement.`
            : `Bonjour${visitorName ? ` ${visitorName}` : ''} ! Comment puis-je vous aider ?`
          : 'Avec plaisir ! Si vous avez une autre question, je suis là.';
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'smalltalk',
        answer: reply,
        visitorMessage: reply,
        decisionTrace: {
          kind: 'smalltalk',
          ...(ruleOverride?.ruleTraceBase ?? {}),
          latency_ms: Date.now() - startedAt
        } satisfies DecisionTrace,
        sources: [],
        latencyMs: Date.now() - startedAt
      });
    }

    // 3) RAG cloisonné par bot, collection et profil — mêmes paramètres que la production.
    let articles;
    try {
      articles = await retrieveContext(
        question,
        {
          url: deviceCtx.pageUrl,
          os: deviceCtx.os,
          browser: deviceCtx.browser,
          device_type: deviceCtx.device
        },
        effectiveSettings,
        {
          botId: bundle.bot.id,
          allowedAudiences: activeProfile.allowedAudiences,
          collectionIds: ruleOverride?.collectionIds ?? null
        }
      );
    } catch (err) {
      console.error('[agent-test] RAG indisponible', err);
      const availability = availabilityNow;
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'ai_down',
        answer: null,
        visitorMessage: effectiveSettings.offline_message,
        availability: availability
          ? { open: !effectiveOffline, availableAgents: availability.availableAgents.length }
          : { open: !effectiveOffline, availableAgents: 0 },
        decisionTrace: {
          kind: 'escalate',
          escalation_reason: 'ai_down',
          ...(ruleOverride?.ruleTraceBase ?? {}),
          latency_ms: Date.now() - startedAt
        } satisfies DecisionTrace,
        sources: [],
        error: err instanceof Error ? err.message : 'Recherche indisponible.',
        latencyMs: Date.now() - startedAt
      });
    }

    const sources = articles.map((a) => ({
      id: a.id,
      title: a.title,
      category: a.category,
      collection_id: a.collection_id ?? null,
      score: Number(a.score.toFixed(3)),
      similarity: Number(a.similarity.toFixed(3)),
      excerpt: a.content.slice(0, 180)
    }));

    const articlesTrace = articles.map((a) => ({
      id: a.id,
      title: a.title,
      category: a.category,
      collection_id: a.collection_id ?? null,
      score: Number(a.score.toFixed(3))
    }));

    if (articles.length === 0) {
      const availability = availabilityNow;
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'no_match',
        answer: null,
        visitorMessage: !effectiveOffline
          ? effectiveSettings.fallback_message
          : `${effectiveSettings.offline_message} ${availability?.waitPhrase ?? ''}`.trim(),
        availability: availability
          ? { open: !effectiveOffline, availableAgents: availability.availableAgents.length }
          : { open: !effectiveOffline, availableAgents: 0 },
        decisionTrace: {
          kind: 'escalate',
          escalation_reason: 'no_match',
          ...(ruleOverride?.ruleTraceBase ?? {}),
          articles: [],
          latency_ms: Date.now() - startedAt
        } satisfies DecisionTrace,
        sources,
        latencyMs: Date.now() - startedAt
      });
    }

    // 4) Génération — température et budget identiques au moteur.
    let answer = '';
    try {
      answer = await chatCompletion(
        buildBotMessages({
          settings: { ...effectiveSettings, tone: activeProfile.tone },
          articles,
          history,
          question,
          context: {
            url: deviceCtx.pageUrl,
            os: deviceCtx.os,
            browser: deviceCtx.browser,
            device_type: deviceCtx.device
          },
          profileLabel: rawProfile !== 'visiteur' ? rawProfile : profileMeta.label,
          profileInstructions: activeProfile.customInstructions,
          visitorName,
          customContext
        }),
        { temperature: 0.35, maxTokens: 600, botId: bundle.bot.id }
      );
    } catch (err) {
      console.error('[agent-test] complétion indisponible', err);
      return NextResponse.json(
        {
          ...base,
          ok: false,
          error: err instanceof Error ? `Le modèle n’a pas répondu : ${err.message}` : 'Le modèle n’a pas répondu.',
          sources,
          latencyMs: Date.now() - startedAt
        },
        { status: 502 }
      );
    }

    if (!answer || answer.includes(NO_ANSWER)) {
      const availability = availabilityNow;
      return NextResponse.json({
        ...base,
        ok: true,
        decision: 'escalate',
        reason: 'no_match',
        answer: null,
        visitorMessage: !effectiveOffline
          ? effectiveSettings.fallback_message
          : `${effectiveSettings.offline_message} ${availability?.waitPhrase ?? ''}`.trim(),
        availability: availability
          ? { open: !effectiveOffline, availableAgents: availability.availableAgents.length }
          : { open: !effectiveOffline, availableAgents: 0 },
        decisionTrace: {
          kind: 'escalate',
          escalation_reason: 'no_match',
          ...(ruleOverride?.ruleTraceBase ?? {}),
          articles: articlesTrace,
          model: CHAT_MODEL,
          latency_ms: Date.now() - startedAt
        } satisfies DecisionTrace,
        sources,
        latencyMs: Date.now() - startedAt
      });
    }

    const decisionTrace: DecisionTrace = {
      kind: ruleOverride?.ruleTraceBase ? 'rule' : 'rag',
      ...(ruleOverride?.ruleTraceBase ?? {}),
      articles: articlesTrace,
      model: CHAT_MODEL,
      latency_ms: Date.now() - startedAt
    };

    return NextResponse.json({
      ...base,
      ok: true,
      decision: 'answered',
      answer,
      visitorMessage: answer,
      decisionTrace,
      sources,
      latencyMs: Date.now() - startedAt
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/agent-test]', err);
    return NextResponse.json({ error: 'Le test n’a pas pu être exécuté.' }, { status: 500 });
  }
}
