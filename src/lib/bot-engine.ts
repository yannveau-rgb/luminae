import { supabaseAdmin } from './supabase/admin';
import { isDisposableEmail } from './rate-limit';
import { broadcast } from './broadcast';
import { CHAT_MODEL, chatCompletion, chatCompletionStream } from './mistral';
import { stripInternalMessageFields } from './decision-trace-pure';
import { retrieveContext } from './rag';
import { wantsHumanAgent } from './human-intent';
import {
  buildBotMessages,
  buildPostDiagnosticBotMessages,
  buildSummaryMessages,
  detectDiagnosticOpportunity,
  extractBotActions,
  NO_ANSWER,
  sanitizeStreamingBotText,
  smallTalkKind,
  type BotDiagnosticAction
} from './ai-prompts';
import { teamAvailability } from './business-hours';
import { resolveEscalationReaction } from './hours-behavior';
import { checkAiBudgetAllowed } from './ai-budget';
import { notifyAgents } from './notify';
import { dispatchBrandWebhook, dispatchSlackAlert } from './integrations-dispatch';
import { getBotWithBrand, getDefaultBot } from './multi-brand';
import {
  COLLECT_FIELD_META,
  evaluateProfileRules,
  extractVisitorInfoFromText,
  interpolateProfileText,
  normalizeProfileKey,
  PROFILE_META,
  resolveProfilesMap
} from './profiles';
import type { BotSettings, Conversation, DecisionTrace, Message, VisitorContext } from './types';

/**
 * Moteur de réponse du bot.
 * Pipeline : intention humaine → small talk → RAG Hybride cloisonné par bot → Mistral SSE Stream → escalade.
 * Appelé après l'insertion du message visiteur.
 */
export interface BotPipelineRuleOverride {
  collectionIds?: string[] | null;
  extraInstructions?: string | null;
  skipLegacyProfileRules?: boolean;
  ruleId?: string | null;
  ruleName?: string | null;
  rulePosition?: number | null;
  matchedConditions?: string[];
}

export async function runBotPipeline(
  conversationId: string,
  visitorText: string,
  ruleOverride?: BotPipelineRuleOverride
): Promise<void> {
  const startedAt = Date.now();
  const db = supabaseAdmin();
  const { data: conv } = await db.from('conversations').select('*').eq('id', conversationId).maybeSingle();
  if (!conv || conv.status !== 'bot') return;

  const bundle = conv.bot_id ? await getBotWithBrand(conv.bot_id) : await getDefaultBot();
  if (!bundle) return;

  const { bot, brand, normalizedSettings: rawSettings } = bundle;
  const extraInstr = ruleOverride?.extraInstructions?.trim();
  const botSettings = extraInstr
    ? {
        ...rawSettings,
        custom_instructions: [rawSettings.custom_instructions, extraInstr].filter(Boolean).join('\n\n')
      }
    : rawSettings;
  const ruleTraceBase: Partial<DecisionTrace> = ruleOverride?.ruleId
    ? {
        rule_id: ruleOverride.ruleId,
        rule_name: ruleOverride.ruleName ?? null,
        rule_position: ruleOverride.rulePosition ?? null,
        matched_conditions: ruleOverride.matchedConditions ?? []
      }
    : {};
  const brandId = conv.brand_id || brand.id;
  const botId = conv.bot_id || bot.id;

  // 0) Profil visiteur, extraction auto d'infos (e-mail, tél, dossier) & règles rapides
  const { data: visitorRow } = await db
    .from('visitors')
    .select('display_name, email')
    .eq('id', conv.visitor_id)
    .maybeSingle();
  const convRecord = conv as Record<string, unknown>;
  const profileKey = normalizeProfileKey(convRecord.visitor_profile);
  let customContext: Record<string, unknown> | null =
    convRecord.custom_context && typeof convRecord.custom_context === 'object'
      ? { ...(convRecord.custom_context as Record<string, unknown>) }
      : null;

  // Enrichissement automatique du panneau Contexte & de la continuité e-mail si le correspondant donne son e-mail/tél/dossier
  const extracted = extractVisitorInfoFromText(visitorText);
  let visitorEmail = visitorRow?.email ?? null;
  if (extracted.email && !visitorEmail && !isDisposableEmail(extracted.email)) {
    visitorEmail = extracted.email;
    await db.from('visitors').update({ email: extracted.email }).eq('id', conv.visitor_id);
  }
  if (extracted.phone || extracted.dossier) {
    customContext = {
      ...(customContext ?? {}),
      ...(extracted.phone ? { telephone: extracted.phone } : {}),
      ...(extracted.dossier ? { numero_dossier: extracted.dossier } : {})
    };
    await db
      .from('conversations')
      .update({ custom_context: customContext } as any)
      .eq('id', conversationId);
  }
  const profilesMap = resolveProfilesMap({ profiles: bot.profiles_config });
  const profileConfig = profilesMap[profileKey];
  const profileMeta = PROFILE_META[profileKey];

  const deviceCtx = {
    os: conv.os ?? null,
    browser: conv.browser ?? null,
    device: conv.device_type ?? null,
    pageUrl: conv.source_url ?? null,
    language: (convRecord.visitor_lang as string | null) ?? null
  };

  // 0a) Routage direct vers un conseiller humain (ex. profil Gestionnaire)
  if (!ruleOverride?.skipLegacyProfileRules && profileConfig.routing === 'direct_human') {
    await db
      .from('conversations')
      .update({ priority: profileConfig.directHumanPriority } as any)
      .eq('id', conversationId);
    const customMsg = interpolateProfileText(profileConfig.directHumanMessage, {
      name: visitorRow?.display_name,
      metadata: customContext,
      deviceContext: deviceCtx
    });
    if (customMsg) {
      await insertBotMessage(conversationId, customMsg, {
        kind: 'escalate',
        escalation_reason: 'explicit',
        latency_ms: Date.now() - startedAt
      });
    }
    await escalateConversation(conv as Conversation, botSettings, 'explicit', {
      kind: 'escalate',
      escalation_reason: 'explicit',
      latency_ms: Date.now() - startedAt
    });
    return;
  }

  // 0b) Règles rapides contextuelles « SI… ALORS… » (OS, navigateur, appareil, URL, données perso, message)
  const ruleMatch = ruleOverride?.skipLegacyProfileRules
    ? null
    : evaluateProfileRules(profileConfig, {
        message: visitorText,
        os: deviceCtx.os,
        browser: deviceCtx.browser,
        device: deviceCtx.device,
        pageUrl: deviceCtx.pageUrl,
        language: deviceCtx.language,
        custom: customContext
      });
  if (ruleMatch) {
    const { rule } = ruleMatch;
    if (rule.priority || rule.autoTag) {
      const existingTags = Array.isArray(convRecord.tags) ? (convRecord.tags as string[]) : [];
      const nextTags = rule.autoTag && !existingTags.includes(rule.autoTag) ? [...existingTags, rule.autoTag] : existingTags;
      await db
        .from('conversations')
        .update({
          ...(rule.priority ? { priority: rule.priority } : {}),
          ...(rule.autoTag ? { tags: nextTags } : {})
        } as any)
        .eq('id', conversationId);
    }

    const msgText = interpolateProfileText(rule.replyMessage || '', {
      name: visitorRow?.display_name,
      metadata: customContext,
      deviceContext: deviceCtx
    });

    const ruleTrace: DecisionTrace = {
      kind: 'rule',
      rule_id: rule.id,
      rule_name: rule.name,
      matched_conditions: [ruleMatch.matchedBy],
      latency_ms: Date.now() - startedAt
    };

    if (rule.actionType === 'transfer_human') {
      if (msgText) await insertBotMessage(conversationId, msgText, ruleTrace);
      await escalateConversation(conv as Conversation, botSettings, 'explicit', {
        ...ruleTrace,
        escalation_reason: 'rule_transfer'
      });
      return;
    }

    if (rule.actionType === 'trigger_media_test') {
      await broadcast(`conv:${conversationId}`, 'assist:media_test', { agent_name: botSettings.bot_name || 'Lumi' });
      await insertBotMessage(
        conversationId,
        msgText || 'Je viens d’ouvrir le testeur Micro & Caméra pour vous aider à sélectionner le bon périphérique.',
        { ...ruleTrace, kind: 'diagnostic' }
      );
      return;
    }

    if (rule.actionType === 'trigger_speed_test') {
      await broadcast(`conv:${conversationId}`, 'assist:speed_test', { agent_name: botSettings.bot_name || 'Lumi' });
      await insertBotMessage(
        conversationId,
        msgText || 'Je lance un test rapide de votre débit internet dans cette fenêtre.',
        { ...ruleTrace, kind: 'diagnostic' }
      );
      return;
    }

    if (rule.actionType === 'reply_fixed' && msgText) {
      await insertBotMessage(conversationId, msgText, ruleTrace);
      return;
    }
  }

  // 1) Demande explicite d'humain → escalade immédiate.
  if (wantsHumanAgent(visitorText)) {
    await escalateConversation(conv as Conversation, botSettings, 'explicit', {
      kind: 'escalate',
      escalation_reason: 'explicit',
      ...ruleTraceBase,
      latency_ms: Date.now() - startedAt
    });
    return;
  }

  // 2) Small talk (salutations / remerciements) → réponse directe sans RAG.
  const talk = smallTalkKind(visitorText);
  if (talk) {
    const reply =
      talk === 'greeting'
        ? botSettings.small_talk_enabled
          ? `Bonjour${visitorRow?.display_name ? ` ${visitorRow.display_name}` : ''} ! Ravi de vous lire 😊 Posez-moi votre question, je fais de mon mieux pour vous aider immédiatement.`
          : `Bonjour${visitorRow?.display_name ? ` ${visitorRow.display_name}` : ''} ! Comment puis-je vous aider ?`
        : `Avec plaisir ! Si vous avez une autre question, je suis là.`;
    await insertBotMessage(conversationId, reply, {
      kind: 'smalltalk',
      ...ruleTraceBase,
      latency_ms: Date.now() - startedAt
    });
    return;
  }

  // 2b) Plafond mensuel de budget IA : évite tout appel RAG/LLM et transfère au conseiller.
  const budget = await checkAiBudgetAllowed();
  if (!budget.allowed) {
    await escalateConversation(
      conv as Conversation,
      botSettings,
      'budget_cap',
      {
        kind: 'escalate',
        escalation_reason: 'budget_cap',
        ...ruleTraceBase,
        articles: [],
        latency_ms: Date.now() - startedAt
      },
      budget.fallbackMessage
    );
    return;
  }

  // 3) RAG cloisonné par profil — récupération du contexte pertinent.
  const context: VisitorContext | null = {
    url: conv.source_url ?? '',
    os: conv.os ?? '',
    browser: conv.browser ?? '',
    device_type: conv.device_type ?? ''
  };

  await broadcast(`conv:${conversationId}`, 'typing', { from: 'bot', on: true });

  let typingCleared = false;
  try {
    let aiDown = false;
    const articles = await retrieveContext(
      visitorText,
      context,
      botSettings,
      {
        botId,
        allowedAudiences: profileConfig.allowedAudiences,
        collectionIds: ruleOverride?.collectionIds ?? null
      }
    ).catch((err) => {
      console.error('[bot] RAG indisponible', err);
      aiDown = true;
      return [];
    });

    if (articles.length === 0) {
      if (!aiDown) {
        const { data: recentNotes } = await db
          .from('messages')
          .select('content')
          .eq('conversation_id', conversationId)
          .eq('internal_note', true)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(10);
        const noteTexts = (recentNotes ?? []).map((r) => r.content || '');
        const diagKind = detectDiagnosticOpportunity(visitorText, noteTexts);
        if (diagKind) {
          await triggerBotDiagnostics(conversationId, botSettings.bot_name || 'Lumi', [diagKind]);
          await insertBotMessage(conversationId, defaultBotDiagnosticPrompt(diagKind), {
            kind: 'diagnostic',
            ...ruleTraceBase,
            articles: [],
            latency_ms: Date.now() - startedAt
          });
          typingCleared = true;
          return;
        }
      }
      const escReason = aiDown ? 'ai_down' : 'no_match';
      await escalateConversation(conv as Conversation, botSettings, escReason, {
        kind: 'escalate',
        escalation_reason: escReason,
        ...ruleTraceBase,
        articles: [],
        latency_ms: Date.now() - startedAt
      });
      return;
    }

    // 4) Génération de la réponse en flux continu (Streaming SSE Mistral).
    // On récupère les 30 messages les PLUS RÉCENTS (DESC puis inversion) pour conserver le fil actuel.
    const { data: historyDesc } = await db
      .from('messages')
      .select('sender, content')
      .eq('conversation_id', conversationId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(30);
    const history = (historyDesc ?? []).slice().reverse();

    let answer = '';
    const streamId = `stream_${Date.now()}`;
    let lastBroadcastAt = 0;

    // Consigne dynamique de collecte des informations manquantes (alimente le panneau Contexte & la relance e-mail)
    const missingCollectHints = (profileConfig.collectFields ?? [])
      .filter((f) => {
        if (f === 'email') return !visitorEmail;
        if (f === 'name') return !visitorRow?.display_name;
        if (f === 'phone') return !customContext?.telephone;
        if (f === 'dossier') return !customContext?.numero_dossier;
        if (f === 'examen') return !customContext?.examen_titre;
        return false;
      })
      .map((f) => COLLECT_FIELD_META[f].promptHint);

    const effectiveProfileInstructions = [
      profileConfig.customInstructions,
      missingCollectHints.length > 0
        ? `Si l’information n’a pas encore été donnée, termine poliment en demandant au correspondant : ${missingCollectHints.join(' ; ')}.`
        : ''
    ]
      .filter(Boolean)
      .join('\n');

    try {
      answer = await chatCompletionStream(
        buildBotMessages({
          settings: { ...botSettings, tone: profileConfig.tone },
          articles,
          history: history as Pick<Message, 'sender' | 'content'>[],
          question: visitorText,
          context,
          profileLabel: profileMeta.label,
          profileInstructions: effectiveProfileInstructions,
          visitorName: visitorRow?.display_name,
          customContext
        }),
        {
          temperature: 0.35,
          maxTokens: 600,
          botId,
          onProgress: async (partialText) => {
            // N'émet jamais de marqueurs techniques [[NO_ANSWER]] / [[ACTION:...]] vers le visiteur.
            const trimmed = partialText.trimStart();
            if (NO_ANSWER.startsWith(trimmed) || partialText.includes(NO_ANSWER)) {
              return;
            }
            const safePartial = sanitizeStreamingBotText(partialText);
            if (!safePartial) return;
            const now = Date.now();
            // 250 ms entre deux paquets SSE : divise par ~3 les appels REST Realtime lors des pics.
            if (now - lastBroadcastAt < 250) return;
            lastBroadcastAt = now;
            await broadcast(`conv:${conversationId}`, 'message:stream', {
              streamId,
              content: safePartial
            });
          }
        }
      );
    } catch (err) {
      console.error('[bot] Mistral indisponible', err);
      aiDown = true;
      answer = '';
    }

    // Revérifie si un agent n'a pas pris la conversation en main pendant le streaming LLM
    const { data: liveConv } = await db
      .from('conversations')
      .select('status')
      .eq('id', conversationId)
      .maybeSingle();
    if (liveConv?.status !== 'bot') {
      await broadcast(`conv:${conversationId}`, 'message:stream', { streamId, content: '', done: true });
      return;
    }

    const articlesTrace = articles.map((a) => ({
      id: a.id,
      title: a.title,
      category: a.category,
      collection_id: a.collection_id ?? null,
      score: Number(a.score.toFixed(3))
    }));

    const parsed = extractBotActions(answer);
    if (!answer || answer.includes(NO_ANSWER) || (!parsed.cleanText && parsed.diagnostics.length === 0)) {
      await broadcast(`conv:${conversationId}`, 'message:stream', { streamId, content: '', done: true });
      const escReason = aiDown ? 'ai_down' : 'no_match';
      await escalateConversation(conv as Conversation, botSettings, escReason, {
        kind: 'escalate',
        escalation_reason: escReason,
        ...ruleTraceBase,
        articles: articlesTrace,
        model: CHAT_MODEL,
        latency_ms: Date.now() - startedAt
      });
      return;
    }

    if (parsed.diagnostics.length > 0) {
      await triggerBotDiagnostics(conversationId, botSettings.bot_name || 'Lumi', parsed.diagnostics);
    }

    const textToSend =
      parsed.cleanText || defaultBotDiagnosticPrompt(parsed.diagnostics[0] ?? 'technical_diagnostic');
    await insertBotMessage(conversationId, textToSend, {
      kind: ruleOverride?.ruleId ? 'rule' : 'rag',
      ...ruleTraceBase,
      articles: articlesTrace,
      model: CHAT_MODEL,
      latency_ms: Date.now() - startedAt
    });
    typingCleared = true;

    if (parsed.escalate) {
      await escalateConversation(conv as Conversation, botSettings, 'no_match', {
        kind: 'escalate',
        escalation_reason: 'no_match',
        ...ruleTraceBase,
        articles: articlesTrace,
        model: CHAT_MODEL,
        latency_ms: Date.now() - startedAt
      });
    }
  } finally {
    if (!typingCleared) {
      await broadcast(`conv:${conversationId}`, 'typing', { from: 'bot', on: false }).catch(() => {});
    }
  }
}

function hasDiagnosticAlreadyRun(kind: BotDiagnosticAction, notes: string[]): boolean {
  const joined = notes.join('\n').toLowerCase();
  if (kind === 'media_test') {
    return /rapport test micro|test interactif micro|test micro & caméra/.test(joined);
  }
  if (kind === 'speed_test') {
    return /rapport test de débit|test de débit internet/.test(joined);
  }
  return /diagnostic technique|résumé technique/.test(joined);
}

function defaultBotDiagnosticPrompt(kind: BotDiagnosticAction): string {
  if (kind === 'speed_test') {
    return 'Je viens d’ouvrir un test rapide de votre débit internet. Lancez-le et envoyez-moi le résultat pour que je puisse l’analyser.';
  }
  if (kind === 'media_test') {
    return 'Je viens d’ouvrir l’assistant Micro & Caméra. Effectuez le test rapide puis envoyez-moi le rapport afin que je vous guide.';
  }
  return 'Pouvez-vous accepter le partage du résumé technique ? Dès que je reçois les détails, je les analyse pour vous répondre.';
}

async function triggerBotDiagnostics(
  conversationId: string,
  botName: string,
  kinds: BotDiagnosticAction[]
): Promise<void> {
  const db = supabaseAdmin();
  for (const kind of kinds) {
    let internalContent = '';
    if (kind === 'speed_test') {
      await broadcast(`conv:${conversationId}`, 'assist:speed_test', { agent_name: botName });
      internalContent = `Test de débit internet proposé automatiquement par ${botName}.`;
    } else if (kind === 'media_test') {
      await broadcast(`conv:${conversationId}`, 'assist:media_test', { agent_name: botName });
      internalContent = `Test interactif Micro & Caméra proposé automatiquement par ${botName}.`;
    } else {
      await broadcast(`conv:${conversationId}`, 'diagnostic:request', { agent_name: botName });
      internalContent = `Résumé technique demandé automatiquement par ${botName}.`;
    }
    const { data: sysMsg } = await db
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender: 'system',
        content: internalContent,
        internal_note: true
      })
      .select('*')
      .single();
    if (sysMsg) {
      await broadcast(`conv:internal:${conversationId}`, 'note:new', sysMsg);
    }
  }
}

/**
 * Poursuit la conversation côté Bot IA dès réception d'un résultat de diagnostic
 * (test de débit internet, test Micro & Caméra ou résumé technique) lorsque la conversation est en mode bot.
 */
export async function runBotAfterDiagnostic(params: {
  conversationId: string;
  kind: BotDiagnosticAction;
  reportText: string;
  declined?: boolean;
}): Promise<void> {
  const { conversationId, kind, reportText, declined } = params;
  const db = supabaseAdmin();
  const { data: conv } = await db.from('conversations').select('*').eq('id', conversationId).maybeSingle();
  if (!conv || conv.status !== 'bot') return;

  const bundle = conv.bot_id ? await getBotWithBrand(conv.bot_id) : await getDefaultBot();
  if (!bundle) return;

  const { bot, normalizedSettings: botSettings } = bundle;
  const botId = conv.bot_id || bot.id;

  const [{ data: visitorRow }, { data: historyDesc }] = await Promise.all([
    db.from('visitors').select('display_name, email').eq('id', conv.visitor_id).maybeSingle(),
    db
      .from('messages')
      .select('sender, content, internal_note')
      .eq('conversation_id', conversationId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(25)
  ]);

  const history = (historyDesc ?? [])
    .slice()
    .reverse()
    .filter((m) => !m.internal_note);
  const recentNotes = (historyDesc ?? [])
    .filter((m) => m.internal_note)
    .map((m) => m.content || '');

  const convRecord = conv as Record<string, unknown>;
  const profileKey = normalizeProfileKey(convRecord.visitor_profile);
  const profilesMap = resolveProfilesMap({ profiles: bot.profiles_config });
  const profileConfig = profilesMap[profileKey];
  const profileMeta = PROFILE_META[profileKey];
  const customContext =
    convRecord.custom_context && typeof convRecord.custom_context === 'object'
      ? (convRecord.custom_context as Record<string, unknown>)
      : null;

  const context: VisitorContext = {
    url: conv.source_url ?? '',
    os: conv.os ?? '',
    browser: conv.browser ?? '',
    device_type: conv.device_type ?? ''
  };

  const lastVisitorMsg = [...history].reverse().find((m) => m.sender === 'visitor')?.content ?? '';
  const ragQueryHint =
    kind === 'speed_test'
      ? 'débit connexion latence wifi internet'
      : kind === 'media_test'
        ? 'micro caméra audio vidéo navigateur autorisation'
        : 'erreur technique console réseau chargement';
  const ragQuery = `${lastVisitorMsg} ${ragQueryHint}`.trim();

  await broadcast(`conv:${conversationId}`, 'typing', { from: 'bot', on: true });

  const streamId = `stream_diag_${Date.now()}`;
  let lastBroadcastAt = 0;
  let answer = '';
  let aiDown = false;
  let typingCleared = false;

  try {
    const articles = await retrieveContext(ragQuery, context, botSettings, {
      botId,
      allowedAudiences: profileConfig.allowedAudiences
    }).catch(() => []);

    answer = await chatCompletionStream(
      buildPostDiagnosticBotMessages({
        settings: { ...botSettings, tone: profileConfig.tone },
        kind,
        reportText,
        declined,
        articles,
        history: history as Pick<Message, 'sender' | 'content'>[],
        context,
        profileLabel: profileMeta.label,
        visitorName: visitorRow?.display_name,
        customContext
      }),
      {
        temperature: 0.35,
        maxTokens: 600,
        botId,
        onProgress: async (partialText) => {
          const trimmed = partialText.trimStart();
          if (NO_ANSWER.startsWith(trimmed) || partialText.includes(NO_ANSWER)) return;
          const safePartial = sanitizeStreamingBotText(partialText);
          if (!safePartial) return;
          const now = Date.now();
          if (now - lastBroadcastAt < 250) return;
          lastBroadcastAt = now;
          await broadcast(`conv:${conversationId}`, 'message:stream', {
            streamId,
            content: safePartial
          });
        }
      }
    );
  } catch (err) {
    console.error('[bot/after-diagnostic] Mistral indisponible', err);
    aiDown = true;
    answer = '';
  }

  try {
    // Revérifie si un agent a repris la conversation pendant l'inférence
    const { data: liveConv } = await db
      .from('conversations')
      .select('status')
      .eq('id', conversationId)
      .maybeSingle();
    if (liveConv?.status !== 'bot') {
      await broadcast(`conv:${conversationId}`, 'message:stream', { streamId, content: '', done: true });
      return;
    }

    const parsed = extractBotActions(answer);
    if (!answer || answer.includes(NO_ANSWER) || !parsed.cleanText) {
      await broadcast(`conv:${conversationId}`, 'message:stream', { streamId, content: '', done: true });
      await escalateConversation(conv as Conversation, botSettings, aiDown ? 'ai_down' : 'no_match');
      return;
    }

    // Permet un test complémentaire uniquement si aucun refus et si ce test n'a pas déjà été exécuté
    const followUpDiags = declined
      ? []
      : parsed.diagnostics.filter((d) => d !== kind && !hasDiagnosticAlreadyRun(d, recentNotes));
    if (followUpDiags.length > 0) {
      await triggerBotDiagnostics(conversationId, botSettings.bot_name || 'Lumi', followUpDiags);
    }

    await insertBotMessage(conversationId, parsed.cleanText);
    typingCleared = true;

    if (parsed.escalate) {
      await escalateConversation(conv as Conversation, botSettings, 'no_match');
    }
  } finally {
    if (!typingCleared) {
      await broadcast(`conv:${conversationId}`, 'typing', { from: 'bot', on: false }).catch(() => {});
    }
  }
}

async function insertBotMessage(
  conversationId: string,
  content: string,
  decisionTrace?: DecisionTrace | null
): Promise<void> {
  const db = supabaseAdmin();
  const { data: msg } = await db
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender: 'bot',
      content,
      decision_trace: (decisionTrace ?? null) as any
    })
    .select('*')
    .single();
  await broadcast(`conv:${conversationId}`, 'typing', { from: 'bot', on: false });
  if (msg) {
    await broadcast(`conv:${conversationId}`, 'message:new', stripInternalMessageFields(msg));
  }
}

/**
 * Sélectionne un agent disponible selon les règles de routage configurées (load_balanced, round_robin, manual).
 */
export async function pickRoutedAgent(
  availableAgents: string[],
  routingConfig: Record<string, unknown> | null
): Promise<string | null> {
  if (availableAgents.length === 0) return null;
  const mode = (routingConfig?.mode as string) || 'load_balanced';
  if (mode === 'manual') return null;

  const maxConcurrency = Math.max(1, Number(routingConfig?.max_concurrency) || 5);
  const db = supabaseAdmin();
  const { data: activeConvs } = await db
    .from('conversations')
    .select('assigned_agent_id, updated_at')
    .eq('status', 'assigned')
    .in('assigned_agent_id', availableAgents);

  const counts = new Map<string, number>();
  const lastAssignedAt = new Map<string, number>();
  for (const agentId of availableAgents) {
    counts.set(agentId, 0);
    lastAssignedAt.set(agentId, 0);
  }
  for (const row of activeConvs ?? []) {
    const aid = row.assigned_agent_id;
    if (aid && counts.has(aid)) {
      counts.set(aid, (counts.get(aid) ?? 0) + 1);
      const ts = row.updated_at ? new Date(row.updated_at).getTime() : 0;
      if (ts > (lastAssignedAt.get(aid) ?? 0)) {
        lastAssignedAt.set(aid, ts);
      }
    }
  }

  const eligible = availableAgents.filter((id) => (counts.get(id) ?? 0) < maxConcurrency);
  if (eligible.length === 0) return null;

  if (mode === 'round_robin') {
    eligible.sort((a, b) => (lastAssignedAt.get(a) ?? 0) - (lastAssignedAt.get(b) ?? 0));
    return eligible[0];
  }

  // load_balanced par défaut : moins de discussions actives
  eligible.sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0));
  return eligible[0];
}

/**
 * Escalade humaine : la conversation passe en file d'attente agent (ou assignée selon le routage).
 * Hors horaires / aucun agent disponible → message d'attente avec l'horaire
 * de retour ; la conversation reste en file pour traitement au retour.
 */
export async function escalateConversation(
  conv: Conversation,
  settings: BotSettings,
  reason: 'explicit' | 'no_match' | 'ai_down' | 'rule_transfer' | 'budget_cap',
  decisionTrace?: DecisionTrace | null,
  overrideMessage?: string | null
): Promise<void> {
  const db = supabaseAdmin();
  const bundle = conv.bot_id ? await getBotWithBrand(conv.bot_id) : await getDefaultBot();
  const brandId = conv.brand_id || bundle?.brand.id;
  const botId = conv.bot_id || bundle?.bot.id;
  const avail = await teamAvailability(brandId);
  const { open, availableAgents, waitPhrase, nextOpening, behavior } = avail;

  const routingConfig = (bundle?.bot.routing_config as Record<string, unknown> | null) ?? null;
  const reactionReason: 'explicit' | 'no_match' | 'ai_down' =
    reason === 'rule_transfer' ? 'explicit' : reason === 'budget_cap' ? 'ai_down' : reason;
  const reaction = resolveEscalationReaction({
    open,
    availableAgentsCount: availableAgents.length,
    reason: reactionReason,
    behavior,
    waitPhrase,
    nextOpening,
    fallbackMessage: settings.fallback_message,
    offlineMessage: settings.offline_message
  });
  const finalMessage = overrideMessage?.trim() ? overrideMessage.trim() : reaction.message;

  const tracePayload: DecisionTrace = decisionTrace ?? {
    kind: 'escalate',
    escalation_reason: reaction.state === 'offline' ? 'offline' : reason
  };

  // Mode « bot_only » ou « bot_continue » : on affiche le message adapté sans transférer en file agent.
  if (!reaction.shouldQueue) {
    await insertBotMessage(conv.id, finalMessage, {
      ...tracePayload,
      escalation_reason: reason === 'budget_cap' ? 'budget_cap' : 'offline'
    });
    return;
  }

  const routedAgentId = reaction.state === 'open' && availableAgents.length > 0
    ? await pickRoutedAgent(availableAgents, routingConfig)
    : null;
  const nextStatus: 'waiting' | 'assigned' = routedAgentId ? 'assigned' : 'waiting';
  const escalatedAt = new Date().toISOString();

  // Compare-and-set : seule la première escalade passe, les messages rapprochés
  // ne produisent ni doublon de message ni double notification.
  const { data: claimed } = await db
    .from('conversations')
    .update({
      status: nextStatus,
      escalated_at: escalatedAt,
      escalation_reason: reason,
      ...(routedAgentId ? { assigned_agent_id: routedAgentId } : {})
    })
    .eq('id', conv.id)
    .eq('status', 'bot')
    .select('id');
  if (!claimed || claimed.length === 0) {
    await broadcast(`conv:${conv.id}`, 'typing', { from: 'bot', on: false }).catch(() => {});
    return;
  }

  const { data: msg } = await db
    .from('messages')
    .insert({
      conversation_id: conv.id,
      sender: 'bot',
      content: finalMessage,
      decision_trace: tracePayload as any
    })
    .select('*')
    .single();

  await Promise.all([
    broadcast(`conv:${conv.id}`, 'typing', { from: 'bot', on: false }),
    broadcast(`conv:${conv.id}`, 'message:new', msg ? stripInternalMessageFields(msg) : msg),
    broadcast(`conv:${conv.id}`, 'conversation:update', {
      id: conv.id,
      status: nextStatus,
      escalated_at: escalatedAt,
      ...(routedAgentId ? { assigned_agent_id: routedAgentId } : {})
    }),
    broadcast('inbox:all', 'inbox:update', { conversation_id: conv.id })
  ]);

  const lastText = await lastVisitorText(conv.id);
  const queued = reaction.state === 'open' && availableAgents.length > 0;
  if (reaction.shouldNotifyAgents) {
    await notifyAgents({
      type: 'assigned',
      title:
        reason === 'ai_down'
          ? 'IA indisponible — conversation transmise'
          : routedAgentId
            ? 'Conversation assignée automatiquement'
            : queued
              ? 'Nouvelle conversation en attente'
              : reaction.state === 'busy'
                ? 'Nouvelle conversation en file prioritaire'
                : 'Conversation en file (hors horaires)',
      body: lastText,
      conversationId: conv.id,
      brandId,
      onlyAgentId: routedAgentId ?? undefined
    });
  }

  // Webhooks sortants (si activés et abonné à conversation.escalated) + alerte Slack / Discord
  void dispatchBrandWebhook(brandId, 'conversation.escalated', {
    conversationId: conv.id,
    botId,
    reason,
    availabilityState: reaction.state,
    status: nextStatus,
    assignedAgentId: routedAgentId,
    lastMessage: lastText ?? null
  });
  if (reaction.shouldNotifyAgents) {
    void dispatchSlackAlert(brandId, 'escalation', {
      title: `Escalade Luminae (${reason})`,
      summary: lastText ? `"${lastText}"` : 'Nouvelle demande',
      conversationId: conv.id,
      brandName: bundle?.brand.name
    });
  }

  // Génération proactive du résumé d'escalade IA pour le conseiller (non bloquant)
  if (!conv.summary) {
    generateProactiveSummary(conv.id, botId).catch(() => {});
  }
}

async function generateProactiveSummary(conversationId: string, botId?: string): Promise<void> {
  const db = supabaseAdmin();
  const { data: historyDesc } = await db
    .from('messages')
    .select('sender, content, internal_note')
    .eq('conversation_id', conversationId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(25);
  const history = (historyDesc ?? []).slice().reverse();

  const visible = (history as Array<Pick<Message, 'sender' | 'content' | 'internal_note'>>).filter(
    (m) => !m.internal_note && (m.sender === 'visitor' || m.sender === 'bot')
  );
  if (visible.length === 0) return;

  const summary = await chatCompletion(buildSummaryMessages(visible, null), {
    temperature: 0.25,
    maxTokens: 160,
    botId
  });
  if (!summary) return;

  await db.from('conversations').update({ summary }).eq('id', conversationId);
  // Le résumé est interne aux conseillers : jamais diffusé sur le canal visiteur `conv:{id}`.
  await broadcast(`conv:internal:${conversationId}`, 'conversation:update', {
    id: conversationId,
    summary
  });
}

async function lastVisitorText(conversationId: string): Promise<string | undefined> {
  const db = supabaseAdmin();
  const { data } = await db
    .from('messages')
    .select('content')
    .eq('conversation_id', conversationId)
    .is('deleted_at', null)
    .eq('sender', 'visitor')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.content?.slice(0, 140);
}


