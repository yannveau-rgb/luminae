import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { signAttachments } from '@/lib/storage';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import type { Attachment, WidgetSettings } from '@/lib/types';

/** Extrait et valide l'identifiant de session anonyme Supabase éventuel. */
async function extractAuthUserId(req: Request): Promise<string | null> {
  const authHeader = req.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  const jwt = authHeader.slice(7).trim();
  if (!jwt) return null;
  const db = supabaseAdmin();
  const { data: { user }, error } = await db.auth.getUser(jwt);
  if (error || !user) return null;
  return user.id;
}

/**
 * POST /api/widget/session
 * Ouvre (ou reprend) la session visiteur : crée ou associe le visiteur,
 * retourne les réglages publics du bot + la conversation active éventuelle.
 * L'abonnement Realtime s'appuie sur la session anonyme Supabase (S-05).
 */
export async function POST(req: Request) {
  try {
    const authUserId = await extractAuthUserId(req);
    const body = await req.json().catch(() => ({}));
    const { token } = body;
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

    // Conversation active (non résolue) ?
    const { data: conv } = await db
      .from('conversations')
      .select('*')
      .eq('visitor_id', visitor.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const active = conv && conv.status !== 'resolved' ? conv : null;

    let messages: any[] = [];
    let feedback: Record<string, string> = {};
    if (active) {
      const { data: msgs } = await db
        .from('messages')
        .select('*')
        .eq('conversation_id', active.id)
        .is('deleted_at', null)
        .neq('internal_note', true)
        .order('created_at', { ascending: true });
      messages = msgs ?? [];

      // Pièces jointes signées (ex. capture envoyée par un agent).
      const ids = messages.map((m) => m.id);
      if (ids.length > 0) {
        const { data: atts } = await db.from('attachments').select('*').in('message_id', ids);
        if (atts && atts.length > 0) {
          const signed = await signAttachments(atts as Attachment[]);
          const byMsg = new Map<string, (Attachment & { url: string | null })[]>();
          for (const a of signed) {
            if (!a.message_id) continue;
            (byMsg.get(a.message_id) ?? byMsg.set(a.message_id, []).get(a.message_id)!).push(a);
          }
          messages = messages.map((m) => ({ ...m, attachments: byMsg.get(m.id) ?? [] }));
        }
      }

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

    return NextResponse.json({
      visitorId: visitor.id,
      visitorName: visitor.display_name,
      settings,
      telephony,
      prechat,
      triggers,
      conversation: active,
      messages,
      feedback,
      conversationId
    });
  } catch (err: any) {
    console.error('[widget/session]', err);
    return NextResponse.json({ error: 'Impossible de charger la session.' }, { status: 500 });
  }
}
