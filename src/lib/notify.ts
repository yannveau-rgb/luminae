import { supabaseAdmin } from './supabase/admin';
import { broadcast } from './broadcast';
import { isWebPushConfigured, sendWebPush } from './web-push';
import type { Notification } from './types';

/**
 * Crée des notifications en base et les pousse en temps réel vers chaque
 * agent concerné (respect des préférences individuelles, du mode silencieux
 * et du statut En ligne / Hors ligne).
 */
export async function notifyAgents(params: {
  type: Notification['type'];
  title: string;
  body?: string;
  conversationId?: string;
  /** Cibler uniquement les agents autorisés sur cette marque. */
  brandId?: string;
  /** Ne pas notifier cet agent (ex. l'auteur du message). */
  exceptAgentId?: string;
  /** Cibler un seul agent (ex. conversation déjà assignée). */
  onlyAgentId?: string;
}): Promise<void> {
  const db = supabaseAdmin();

  let agents: Array<{
    id: string;
    role?: string;
    brand_access_scope?: string | null;
    notification_prefs?: Record<string, boolean> | null;
    silent_mode?: boolean | null;
    is_online?: boolean | null;
  }> = [];

  const [withPresence, brandAccessRes] = await Promise.all([
    db.from('agents').select('id, role, brand_access_scope, notification_prefs, silent_mode, is_online'),
    params.brandId ? db.from('agent_brands').select('agent_id').eq('brand_id', params.brandId) : Promise.resolve({ data: [] })
  ]);

  if (!withPresence.error && Array.isArray(withPresence.data)) {
    agents = withPresence.data as any;
  } else {
    const fallback = await db.from('agents').select('id, role, notification_prefs, silent_mode');
    agents = (fallback.data as any) ?? [];
  }

  if (agents.length === 0) return;

  const allowedForBrand = new Set((brandAccessRes.data ?? []).map((r: { agent_id: string }) => r.agent_id));
  const rows = [];
  const pushAgentIds: string[] = [];
  for (const agent of agents) {
    if (params.exceptAgentId && agent.id === params.exceptAgentId) continue;
    if (params.onlyAgentId && agent.id !== params.onlyAgentId) continue;
    if (
      params.brandId &&
      agent.role !== 'admin' &&
      (agent.brand_access_scope ?? 'all') === 'restricted' &&
      !allowedForBrand.has(agent.id)
    ) {
      continue;
    }
    if (agent.silent_mode) continue;

    const prefs = (agent.notification_prefs ?? {}) as Record<string, boolean>;
    // Par défaut : si l'agent est Hors ligne, il ne reçoit aucune notification (sauf s'il a désactivé mute_when_offline)
    const muteWhenOffline = prefs.mute_when_offline !== false;
    if (muteWhenOffline && agent.is_online === false) continue;

    // Correspondance entre les types de notification émis et les préférences stockées en profil
    const prefBlocked =
      prefs[params.type] === false ||
      (params.type === 'new_message' && prefs.visitor_message === false) ||
      (params.type === 'assigned' && prefs.escalation === false) ||
      (params.type === 'mention' && prefs.mention === false);
    if (prefBlocked) continue;

    rows.push({
      agent_id: agent.id,
      type: params.type,
      title: params.title,
      body: params.body ?? null,
      conversation_id: params.conversationId ?? null
    });
    if (prefs.browser !== false) {
      pushAgentIds.push(agent.id);
    }
  }

  if (rows.length === 0) return;
  const { data: inserted } = await db.from('notifications').insert(rows).select('*');
  const insertedRows = inserted ?? [];

  // Diffusion Realtime et envoi Web Push en parallèle pour une latence minimale.
  const realtimeTask = Promise.allSettled(
    insertedRows.map((n) => broadcast(`agent:${n.agent_id}`, 'notification:new', n))
  );

  const webPushTask =
    pushAgentIds.length > 0 && isWebPushConfigured()
      ? (async () => {
          try {
            const [{ data: subs, error: subErr }, { data: unreadRows }] = await Promise.all([
              db
                .from('push_subscriptions')
                .select('id, agent_id, endpoint, p256dh, auth')
                .in('agent_id', pushAgentIds),
              db
                .from('notifications')
                .select('agent_id')
                .in('agent_id', pushAgentIds)
                .eq('read', false)
            ]);

            if (!subErr && subs && subs.length > 0) {
              const unreadByAgent = new Map<string, number>();
              for (const row of unreadRows ?? []) {
                unreadByAgent.set(row.agent_id, (unreadByAgent.get(row.agent_id) ?? 0) + 1);
              }

              const targetUrl = params.conversationId ? `/inbox/${params.conversationId}` : '/inbox';
              const tag = params.conversationId ? `luminae-conv-${params.conversationId}` : `luminae-type-${params.type}`;
              const results = await Promise.allSettled(
                subs.map((sub) =>
                  sendWebPush(
                    { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
                    {
                      title: params.title,
                      body: params.body ?? '',
                      url: targetUrl,
                      tag,
                      conversationId: params.conversationId ?? null,
                      badgeCount: unreadByAgent.get(sub.agent_id)
                    }
                  ).then((res) => ({ id: sub.id, gone: res.gone }))
                )
              );

              const goneIds = results
                .filter((r): r is PromiseFulfilledResult<{ id: string; gone: boolean }> => r.status === 'fulfilled' && r.value.gone)
                .map((r) => r.value.id);
              if (goneIds.length > 0) {
                await db.from('push_subscriptions').delete().in('id', goneIds);
              }
            }
          } catch (err) {
            console.warn('[notify] Web Push ignoré:', err);
          }
        })()
      : Promise.resolve();

  await Promise.all([realtimeTask, webPushTask]);
}
