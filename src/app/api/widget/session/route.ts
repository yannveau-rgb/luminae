import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { formatAgentPublicName } from '@/lib/cobrowse';
import { teamAvailability } from '@/lib/business-hours';
import { interpolateHoursMessage } from '@/lib/hours-behavior';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { formatNavigationEvent, parseHttpUrl } from '@/lib/safe-url';
import { isUuid } from '@/lib/utils';
import { resolveSiteForRequest, signWidgetContextToken } from '@/lib/widget-context';
import {
  extractAnonymousAuthUserId,
  loadVisitorMessages,
  projectVisitorConversation
} from '@/lib/widget-messages';
import type { VisitorContext, WidgetSettings } from '@/lib/types';

/**
 * POST /api/widget/session
 * Ouvre (ou reprend) la session visiteur pour un site/bot identifié de façon sécurisée :
 * - résout site, marque et bot via `siteKey` (contrôle `allowed_origins` + statuts actifs),
 * - crée ou associe le visiteur sur `(bot_id, token)`,
 * - retourne les réglages publics du bot, la conversation active de ce bot et un `contextToken` signé HMAC.
 */
export async function POST(req: Request) {
  try {
    const authUserId = await extractAnonymousAuthUserId(req);
    const body = await req.json().catch(() => ({}));
    const { token, siteKey, embedded, forceNewConversation, context } = body as {
      token?: string;
      siteKey?: string;
      embedded?: boolean;
      forceNewConversation?: boolean;
      context?: Partial<VisitorContext>;
    };
    if (!isUuid(token)) {
      return NextResponse.json({ error: 'Token visiteur invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.session, req, token);
    if (limited) return limited;

    const resolved = await resolveSiteForRequest({
      req,
      siteKey: typeof siteKey === 'string' ? siteKey : null,
      contextUrl: typeof context?.url === 'string' ? context.url : null,
      isEmbedded: Boolean(embedded)
    });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error, code: resolved.code }, { status: resolved.status });
    }

    const { site, brand, bot } = resolved;
    const db = supabaseAdmin();

    // Visiteur scopé par `(bot_id, token)` : isolation hermétique entre bots/marques.
    const visitorPayload: Record<string, any> = {
      token,
      brand_id: brand.id,
      bot_id: bot.id,
      last_seen_at: new Date().toISOString()
    };

    let { data: visitor, error: upsertErr } = await db
      .from('visitors')
      .upsert(visitorPayload as any, { onConflict: 'bot_id,token' })
      .select('*')
      .single();
    if (upsertErr) console.error('[widget/session] upsert error', upsertErr);
    if (!visitor) {
      const { data: existing, error: selectErr } = await db
        .from('visitors')
        .select('*')
        .eq('bot_id', bot.id)
        .eq('token', token)
        .maybeSingle();
      if (selectErr) console.error('[widget/session] select error', selectErr);
      visitor = existing;
    }
    if (visitor && authUserId && !visitor.auth_user_id) {
      await db.from('visitors').update({ auth_user_id: authUserId }).eq('id', visitor.id).is('auth_user_id', null);
      visitor.auth_user_id = authUserId;
    }
    if (!visitor) {
      return NextResponse.json({ error: 'Visiteur introuvable.' }, { status: 500 });
    }

    const suggestionsList = (Array.isArray(bot.suggestions) ? bot.suggestions : [])
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, 6);

    const settings: WidgetSettings = {
      bot_name: bot.display_name || bot.name || 'Assistant',
      avatar_url: bot.avatar_url ?? null,
      welcome_message: bot.welcome_message ?? 'Bonjour 👋 Comment puis-je vous aider ?',
      accent_color: bot.accent_color || brand.primary_color || '#0B7A6E',
      suggestions: suggestionsList,
      privacy_url: bot.privacy_url ?? null
    };

    // Conversation active sur CE bot uniquement (non résolue).
    let active: { id: string; status: string; resolved_at: string | null; source_url: string | null } | null = null;
    if (!forceNewConversation) {
      const { data: conv } = await db
        .from('conversations')
        .select('id, status, resolved_at, source_url')
        .eq('visitor_id', visitor.id)
        .eq('bot_id', bot.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      active = conv && conv.status !== 'resolved' ? conv : null;
    }

    let messages: any[] = [];
    const feedback: Record<string, string> = {};
    if (active) {
      const parsedUrl = typeof context?.url === 'string' ? parseHttpUrl(context.url) : null;
      if (parsedUrl && parsedUrl.pathname !== '/widget') {
        const cleanUrl = parsedUrl.toString();
        if (cleanUrl !== active.source_url) {
          const eventText = formatNavigationEvent(cleanUrl, context?.title);
          await db
            .from('conversations')
            .update({ source_url: cleanUrl, updated_at: new Date().toISOString() })
            .eq('id', active.id);
          active.source_url = cleanUrl;

          const { data: navMsg } = await db
            .from('messages')
            .insert({
              conversation_id: active.id,
              sender: 'system',
              content: eventText
            })
            .select('*')
            .single();

          if (navMsg) {
            await broadcast(`conv:${active.id}`, 'message:new', navMsg);
          }
          await broadcast(`conv:${active.id}`, 'conversation:update', {
            id: active.id,
            source_url: cleanUrl
          });
          await broadcast('inbox:all', 'inbox:update', {
            conversation_id: active.id,
            brand_id: brand.id,
            bot_id: bot.id
          });
        }
      }

      messages = await loadVisitorMessages(active.id);

      const botIds = messages.filter((m) => m.sender === 'bot').map((m) => m.id);
      if (botIds.length > 0) {
        const { data: fb } = await db
          .from('message_feedback')
          .select('message_id, value')
          .in('message_id', botIds);
        for (const f of fb ?? []) {
          if (f.value === 'up' || f.value === 'down') {
            feedback[f.message_id] = f.value;
          }
        }
      }
    }

    const conversationId = active?.id ?? randomUUID();

    // Disponibilité réelle de l'équipe et réactions configurées sur cette marque
    let availability: {
      open: boolean;
      state: 'open' | 'busy' | 'offline';
      waitPhrase: string;
      expectedReplyTime?: string;
      offlineMode?: string;
      offlineBanner?: string;
      collectEmailOffline?: boolean;
      showNextOpening?: boolean;
      hideHumanButtonOffline?: boolean;
    } = { open: true, state: 'open', waitPhrase: '' };
    try {
      const avail = await teamAvailability(brand.id);
      availability = {
        open: avail.state === 'open',
        state: avail.state,
        waitPhrase: avail.waitPhrase,
        expectedReplyTime: avail.behavior.expected_reply_time,
        offlineMode: avail.behavior.offline_mode,
        offlineBanner:
          avail.state === 'offline'
            ? interpolateHoursMessage(avail.behavior.offline_banner_message, {
                waitPhrase: avail.waitPhrase,
                expectedReplyTime: avail.behavior.expected_reply_time,
                nextDay: avail.nextOpening?.dayLabel,
                nextTime: avail.nextOpening?.time
              })
            : '',
        collectEmailOffline: avail.behavior.collect_email_offline || avail.behavior.offline_mode === 'capture_email',
        showNextOpening: avail.behavior.show_next_opening_in_widget,
        hideHumanButtonOffline: avail.behavior.hide_human_button_offline || avail.behavior.offline_mode === 'bot_only'
      };
    } catch {}

    // Configuration téléphonie (bot ou marque)
    const brandIntegrations = (brand.integrations_config ?? {}) as Record<string, unknown>;
    const rawTel =
      (bot.telephony_config && typeof bot.telephony_config === 'object' ? bot.telephony_config : null) ??
      (brandIntegrations.telephony && typeof brandIntegrations.telephony === 'object'
        ? (brandIntegrations.telephony as Record<string, unknown>)
        : null);

    let safeQuicktalkUrl = '';
    if (rawTel && typeof rawTel.quicktalk_url === 'string' && rawTel.quicktalk_url.trim()) {
      try {
        const parsed = new URL(rawTel.quicktalk_url.trim());
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          safeQuicktalkUrl = parsed.toString();
        }
      } catch {}
    }
    const telephony = rawTel
      ? {
          enabled: Boolean(rawTel.enabled),
          phone_number: typeof rawTel.phone_number === 'string' ? rawTel.phone_number.slice(0, 40) : '',
          quicktalk_url: safeQuicktalkUrl,
          button_label: typeof rawTel.button_label === 'string' ? rawTel.button_label.slice(0, 50) : 'Appeler',
          widget_display: typeof rawTel.widget_display === 'string' ? rawTel.widget_display : 'both'
        }
      : null;

    const prechat = bot.prechat_config && typeof bot.prechat_config === 'object' ? bot.prechat_config : null;
    const triggers = Array.isArray(bot.triggers_config) ? bot.triggers_config : null;
    const rawIncident = bot.incident_config && typeof bot.incident_config === 'object' ? bot.incident_config : null;
    const incident = rawIncident?.enabled
      ? {
          enabled: true,
          title: typeof rawIncident.title === 'string' && rawIncident.title.trim() ? rawIncident.title.trim().slice(0, 120) : 'Incident en cours',
          message:
            typeof rawIncident.message === 'string' && rawIncident.message.trim()
              ? rawIncident.message.trim().slice(0, 400)
              : 'Nous rencontrons actuellement un incident technique. Nos équipes travaillent au rétablissement du service.',
          severity: rawIncident.severity === 'critical' ? 'critical' : 'warning',
          pause_new_messages: Boolean(rawIncident.pause_new_messages)
        }
      : null;

    const contextToken = signWidgetContextToken({
      vid: visitor.id,
      bid: bot.id,
      brid: brand.id,
      sid: site?.id ?? null
    });

    let pendingScreenshot: { id: string; agentName: string; createdAt: string } | null = null;
    if (active && active.status !== 'resolved') {
      try {
        const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
        const { data: reqRows } = await db
          .from('messages')
          .select('id, content, created_at')
          .eq('conversation_id', active.id)
          .eq('sender', 'system')
          .ilike('content', 'Demande de capture d’écran envoyée au visiteur%')
          .gte('created_at', fiveMinAgo)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(1);
        const latestReq = reqRows?.[0];
        if (latestReq) {
          const [{ data: laterVisitor }, { data: laterDecline }] = await Promise.all([
            db
              .from('messages')
              .select('id')
              .eq('conversation_id', active.id)
              .eq('sender', 'visitor')
              .gt('created_at', latestReq.created_at)
              .is('deleted_at', null)
              .limit(1),
            db
              .from('messages')
              .select('id')
              .eq('conversation_id', active.id)
              .eq('sender', 'system')
              .ilike('content', 'Capture d’écran refusée%')
              .gt('created_at', latestReq.created_at)
              .is('deleted_at', null)
              .limit(1)
          ]);
          if ((!laterVisitor || laterVisitor.length === 0) && (!laterDecline || laterDecline.length === 0)) {
            const match = /par\s+(.+?)\.?$/.exec(latestReq.content || '');
            pendingScreenshot = {
              id: latestReq.id,
              agentName: formatAgentPublicName(match?.[1] ?? null),
              createdAt: latestReq.created_at
            };
          }
        }
      } catch {}
    }

    return NextResponse.json({
      visitorId: visitor.id,
      visitorName: visitor.display_name,
      contextToken,
      brand: { id: brand.id, name: brand.name, slug: brand.slug },
      bot: { id: bot.id, name: bot.name, display_name: bot.display_name },
      settings,
      telephony,
      prechat,
      triggers,
      availability,
      incident,
      pendingScreenshot,
      conversation: projectVisitorConversation(active),
      messages,
      feedback,
      conversationId
    });
  } catch (err: any) {
    console.error('[widget/session]', err);
    return NextResponse.json({ error: 'Impossible de charger la session.' }, { status: 500 });
  }
}
