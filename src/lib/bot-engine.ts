import { supabaseAdmin } from './supabase/admin';
import { isDisposableEmail } from './rate-limit';
import { broadcast } from './broadcast';
import { chatCompletion, chatCompletionStream } from './mistral';
import { retrieveContext } from './rag';
import { wantsHumanAgent } from './human-intent';
import { buildBotMessages, buildSummaryMessages, NO_ANSWER, smallTalkKind } from './ai-prompts';
import { teamAvailability } from './business-hours';
import { notifyAgents } from './notify';
import { safeFetch } from './ssrf';
import { createHmac } from 'crypto';
import {
  COLLECT_FIELD_META,
  evaluateProfileRules,
  extractVisitorInfoFromText,
  interpolateProfileText,
  normalizeProfileKey,
  PROFILE_META,
  resolveProfilesMap
} from './profiles';
import type { BotSettings, Conversation, Message, VisitorContext } from './types';

/**
 * Moteur de réponse du bot.
 * Pipeline : intention humaine → small talk → RAG Hybride (seuil) → Mistral SSE Stream → escalade.
 * Appelé après l'insertion du message visiteur.
 */
export async function runBotPipeline(conversationId: string, visitorText: string): Promise<void> {
  const db = supabaseAdmin();
  const [{ data: conv }, { data: settings }] = await Promise.all([
    db.from('conversations').select('*').eq('id', conversationId).maybeSingle(),
    db.from('bot_settings').select('*').eq('id', 1).maybeSingle()
  ]);
  if (!conv || conv.status !== 'bot') return;

  const rawStore = ((settings?.suggestions as Record<string, unknown>) ?? {}) as Record<string, unknown>;
  const companyInfo = ((rawStore.company_info ?? rawStore.company ?? {}) as Record<string, string>);
  const botSettings: BotSettings = {
    ...(settings as BotSettings),
    company_name: companyInfo.company_name ?? (settings as Record<string, unknown>)?.company_name as string ?? null,
    company_activity: companyInfo.company_activity ?? (settings as Record<string, unknown>)?.company_activity as string ?? null,
    company_description: companyInfo.company_description ?? (settings as Record<string, unknown>)?.company_description as string ?? null,
    brand_vibe: companyInfo.brand_vibe ?? (settings as Record<string, unknown>)?.brand_vibe as string ?? null,
    custom_instructions: companyInfo.custom_instructions ?? (settings as Record<string, unknown>)?.custom_instructions as string ?? null
  };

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
  const profilesMap = resolveProfilesMap(rawStore);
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
  if (profileConfig.routing === 'direct_human') {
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
      await insertBotMessage(conversationId, customMsg);
    }
    await escalateConversation(conv as Conversation, botSettings, 'explicit');
    return;
  }

  // 0b) Règles rapides contextuelles « SI… ALORS… » (OS, navigateur, appareil, URL, données perso, message)
  const ruleMatch = evaluateProfileRules(profileConfig, {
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

    if (rule.actionType === 'transfer_human') {
      if (msgText) await insertBotMessage(conversationId, msgText);
      await escalateConversation(conv as Conversation, botSettings, 'explicit');
      return;
    }

    if (rule.actionType === 'trigger_media_test') {
      await broadcast(`conv:${conversationId}`, 'assist:media_test', { agent_name: botSettings.bot_name || 'Lumi' });
      await insertBotMessage(
        conversationId,
        msgText || 'Je viens d’ouvrir le testeur Micro & Caméra pour vous aider à sélectionner le bon périphérique.'
      );
      return;
    }

    if (rule.actionType === 'trigger_speed_test') {
      await broadcast(`conv:${conversationId}`, 'assist:speed_test', { agent_name: botSettings.bot_name || 'Lumi' });
      await insertBotMessage(
        conversationId,
        msgText || 'Je lance un test rapide de votre débit internet dans cette fenêtre.'
      );
      return;
    }

    if (rule.actionType === 'reply_fixed' && msgText) {
      await insertBotMessage(conversationId, msgText);
      return;
    }
  }

  // 1) Demande explicite d'humain → escalade immédiate.
  if (wantsHumanAgent(visitorText)) {
    await escalateConversation(conv as Conversation, botSettings, 'explicit');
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
    await insertBotMessage(conversationId, reply);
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

  let aiDown = false;
  const articles = await retrieveContext(
    visitorText,
    context,
    botSettings,
    profileConfig.allowedAudiences
  ).catch((err) => {
    console.error('[bot] RAG indisponible', err);
    aiDown = true;
    return [];
  });

  if (articles.length === 0) {
    await escalateConversation(conv as Conversation, botSettings, aiDown ? 'ai_down' : 'no_match');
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
        onProgress: async (partialText) => {
          // N'émet pas de flux tant que le début pourrait correspondre au jeton d'abstention [[NO_ANSWER]]
          const trimmed = partialText.trimStart();
          if (
            trimmed.startsWith('[') ||
            trimmed.startsWith('__') ||
            NO_ANSWER.startsWith(trimmed) ||
            partialText.includes(NO_ANSWER)
          ) {
            return;
          }
          const now = Date.now();
          // 250 ms entre deux paquets SSE : divise par ~3 les appels REST Realtime lors des pics.
          if (now - lastBroadcastAt < 250) return;
          lastBroadcastAt = now;
          await broadcast(`conv:${conversationId}`, 'message:stream', {
            streamId,
            content: partialText
          });
        }
      }
    );
  } catch (err) {
    console.error('[bot] Mistral indisponible', err);
    aiDown = true;
    answer = '';
  }

  if (!answer || answer.includes(NO_ANSWER)) {
    await broadcast(`conv:${conversationId}`, 'message:stream', { streamId, content: '', done: true });
    await escalateConversation(conv as Conversation, botSettings, aiDown ? 'ai_down' : 'no_match');
    return;
  }

  await insertBotMessage(conversationId, answer);
}

async function insertBotMessage(conversationId: string, content: string): Promise<void> {
  const db = supabaseAdmin();
  const { data: msg } = await db
    .from('messages')
    .insert({ conversation_id: conversationId, sender: 'bot', content })
    .select('*')
    .single();
  await broadcast(`conv:${conversationId}`, 'typing', { from: 'bot', on: false });
  await broadcast(`conv:${conversationId}`, 'message:new', msg);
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
  reason: 'explicit' | 'no_match' | 'ai_down'
): Promise<void> {
  const db = supabaseAdmin();
  const { open, availableAgents, waitPhrase } = await teamAvailability();

  const rawStore = (settings?.suggestions && typeof settings.suggestions === 'object' && !Array.isArray(settings.suggestions))
    ? (settings.suggestions as Record<string, unknown>)
    : {};
  const routingConfig = (rawStore.routing as Record<string, unknown> | undefined) ?? null;
  const webhooksConfig = (rawStore.webhooks as Record<string, unknown> | undefined) ?? null;
  const slackConfig = (rawStore.slack as Record<string, unknown> | undefined) ?? null;

  const intro =
    reason === 'explicit'
      ? 'Bien sûr, je vous mets en relation avec notre équipe. '
      : reason === 'ai_down'
        ? 'Notre assistant rencontre un souci technique, je transmets votre question à notre équipe. '
        : '';

  let text: string;
  if (open && availableAgents.length > 0) {
    text = intro + settings.fallback_message;
  } else {
    text = `${intro}${settings.offline_message} ${waitPhrase}`;
  }

  const routedAgentId = open && availableAgents.length > 0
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
      ...(routedAgentId ? { assigned_agent_id: routedAgentId } : {})
    })
    .eq('id', conv.id)
    .eq('status', 'bot')
    .select('id');
  if (!claimed || claimed.length === 0) return;

  const { data: msg } = await db
    .from('messages')
    .insert({ conversation_id: conv.id, sender: 'bot', content: text })
    .select('*')
    .single();

  await broadcast(`conv:${conv.id}`, 'typing', { from: 'bot', on: false });
  await broadcast(`conv:${conv.id}`, 'message:new', msg);
  await broadcast(`conv:${conv.id}`, 'conversation:update', {
    id: conv.id,
    status: nextStatus,
    escalated_at: escalatedAt,
    ...(routedAgentId ? { assigned_agent_id: routedAgentId } : {})
  });
  await broadcast('inbox:all', 'inbox:update', { conversation_id: conv.id });

  const lastText = await lastVisitorText(conv.id);
  const queued = open && availableAgents.length > 0;
  await notifyAgents({
    type: 'assigned',
    title:
      reason === 'ai_down'
        ? '⚠️ IA indisponible — conversation transmise'
        : routedAgentId
          ? 'Conversation assignée automatiquement'
          : queued
            ? 'Nouvelle conversation en attente'
            : 'Conversation en file (hors horaires)',
    body: lastText,
    conversationId: conv.id,
    onlyAgentId: routedAgentId ?? undefined
  });

  // Webhooks sortants (si activés et abonné à conversation.escalated)
  if (
    webhooksConfig?.enabled &&
    typeof webhooksConfig.url === 'string' &&
    webhooksConfig.url.trim() &&
    Array.isArray(webhooksConfig.events) &&
    webhooksConfig.events.includes('conversation.escalated')
  ) {
    const payloadStr = JSON.stringify({
      event: 'conversation.escalated',
      conversationId: conv.id,
      reason,
      status: nextStatus,
      assignedAgentId: routedAgentId,
      lastMessage: lastText ?? null,
      timestamp: escalatedAt
    });
    const secret = typeof webhooksConfig.secret === 'string' ? webhooksConfig.secret : '';
    const sig = secret ? createHmac('sha256', secret).update(payloadStr).digest('hex') : '';
    safeFetch(webhooksConfig.url.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Luminae-Event': 'conversation.escalated',
        ...(sig ? { 'X-Luminae-Signature': `sha256=${sig}` } : {})
      },
      body: payloadStr,
      timeoutMs: 5000
    }).catch(() => {});
  }

  // Notification Slack / Discord (si activée sur escalade)
  if (
    slackConfig?.enabled &&
    slackConfig?.notify_on_escalation &&
    typeof slackConfig.webhook_url === 'string' &&
    slackConfig.webhook_url.trim()
  ) {
    const hookUrl = slackConfig.webhook_url.trim();
    const isDiscord = /discord(?:app)?\.com\/api\/webhooks\//i.test(hookUrl);
    const alertText = `🚨 Escalade Luminae (${reason}) — ${lastText ? `"${lastText}"` : 'Nouvelle demande'} [Conversation #${conv.id.slice(0, 8)}]`;
    safeFetch(hookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isDiscord ? { content: alertText } : { text: alertText }),
      timeoutMs: 5000
    }).catch(() => {});
  }

  // Génération proactive du résumé d'escalade IA pour le conseiller (non bloquant)
  if (!conv.summary) {
    generateProactiveSummary(conv.id).catch(() => {});
  }
}

async function generateProactiveSummary(conversationId: string): Promise<void> {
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
    maxTokens: 160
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


