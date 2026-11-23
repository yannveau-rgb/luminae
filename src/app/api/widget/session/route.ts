import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { teamAvailability } from '@/lib/business-hours';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { formatNavigationEvent, parseHttpUrl } from '@/lib/safe-url';
import { isUuid } from '@/lib/utils';
import {
  extractAnonymousAuthUserId,
  loadVisitorMessages,
  projectVisitorConversation
} from '@/lib/widget-messages';
import type { VisitorContext, WidgetSettings } from '@/lib/types';

/**
 * POST /api/widget/session
 * Ouvre (ou reprend) la session visiteur : crée ou associe le visiteur,
 * retourne les réglages publics du bot + la conversation active éventuelle.
 * L'abonnement Realtime s'appuie sur la session anonyme Supabase (S-05).
 */
export async function POST(req: Request) {
  try {
    const authUserId = await extractAnonymousAuthUserId(req);
    const body = await req.json().catch(() => ({}));
    const { token, forceNewConversation, context } = body as {
      token?: string;
      forceNewConversation?: boolean;
      context?: Partial<VisitorContext>;
    };
    if (!isUuid(token)) {
      return NextResponse.json({ error: 'Token visiteur invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.session, req, token);
    if (limited) return limited;

    const db = supabaseAdmin();

    // Visiteur (création ou dernier accès).
    // Pas d'auth_user_id dans l'upsert : il écraserait un rattachement existant.
    const visitorPayload: Record<string, any> = { token, last_seen_at: new Date().toISOString() };

    let { data: visitor, error: upsertErr } = await db
      .from('visitors')
      .upsert(visitorPayload, { onConflict: 'token' })
      .select('*')
      .single();
    if (upsertErr) console.error('[widget/session] upsert error', upsertErr);
    if (!visitor) {
      // Repli : l'upsert peut ne rien retourner selon la config ; on relit.
      const { data: existing, error: selectErr } = await db.from('visitors').select('*').eq('token', token).maybeSingle();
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

    // Réglages publics du bot.
    const { data: s } = await db.from('bot_settings').select('*').eq('id', 1).maybeSingle();
    const store =
      s?.suggestions && typeof s.suggestions === 'object' && !Array.isArray(s.suggestions)
        ? (s.suggestions as Record<string, unknown>)
        : {};
    const rawSuggestions = Array.isArray(s?.suggestions)
      ? s.suggestions
      : Array.isArray(store.initial_suggestions)
        ? store.initial_suggestions
        : [];
    const suggestionsList = rawSuggestions
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, 6);

    const settings: WidgetSettings = {
      bot_name: s?.bot_name ?? 'Assistant',
      avatar_url: s?.avatar_url ?? null,
      welcome_message: s?.welcome_message ?? 'Bonjour 👋 Comment puis-je vous aider ?',
      accent_color: s?.accent_color ?? '#0B7A6E',
      suggestions: suggestionsList,
      privacy_url: s?.privacy_url ?? null
    };

    // Conversation active (non résolue) ? Ignorée si le visiteur a demandé une nouvelle conversation.
    let active: { id: string; status: string; resolved_at: string | null; source_url: string | null } | null = null;
    if (!forceNewConversation) {
      const { data: conv } = await db
        .from('conversations')
        .select('id, status, resolved_at, source_url')
        .eq('visitor_id', visitor.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      active = conv && conv.status !== 'resolved' ? conv : null;
    }

    let messages: any[] = [];
    const feedback: Record<string, string> = {};
    if (active) {
      // Suivi d'URL temps réel façon HubSpot sur navigation multi-pages (rechargement complet) :
      // si le visiteur rouvre le widget sur une nouvelle page, on journalise immédiatement
      // le changement d'URL dans le fil sans attendre son prochain message.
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
            conversation_id: active.id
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

    // Identifiant du canal Realtime
    const conversationId = active?.id ?? randomUUID();

    // Disponibilité réelle de l'équipe (horaires + jours fériés + absences)
    let availability: { open: boolean; waitPhrase: string } = { open: true, waitPhrase: '' };
    try {
      const avail = await teamAvailability();
      availability = {
        open: avail.open && avail.availableAgents.length > 0,
        waitPhrase: avail.waitPhrase
      };
    } catch {}

    // Configuration téléphonie & Quicktalk assainie
    const rawTel = store.telephony && typeof store.telephony === 'object' ? (store.telephony as Record<string, unknown>) : null;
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

    const prechat = store.prechat && typeof store.prechat === 'object' ? store.prechat : null;
    const triggers = Array.isArray(store.triggers) ? store.triggers : null;
    const rawIncident = store.incident && typeof store.incident === 'object' ? (store.incident as Record<string, unknown>) : null;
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

    return NextResponse.json({
      visitorId: visitor.id,
      visitorName: visitor.display_name,
      settings,
      telephony,
      prechat,
      triggers,
      availability,
      incident,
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
