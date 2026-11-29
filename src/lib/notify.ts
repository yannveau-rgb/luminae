import { supabaseAdmin } from './supabase/admin';
import { broadcast } from './broadcast';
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
  /** Ne pas notifier cet agent (ex. l'auteur du message). */
  exceptAgentId?: string;
  /** Cibler un seul agent (ex. conversation déjà assignée). */
  onlyAgentId?: string;
}): Promise<void> {
  const db = supabaseAdmin();

  let agents: Array<{
    id: string;
    notification_prefs?: Record<string, boolean> | null;
    silent_mode?: boolean | null;
    is_online?: boolean | null;
  }> = [];

  const withPresence = await db
    .from('agents')
    .select('id, notification_prefs, silent_mode, is_online');

  if (!withPresence.error && Array.isArray(withPresence.data)) {
    agents = withPresence.data as any;
  } else {
    const fallback = await db.from('agents').select('id, notification_prefs, silent_mode');
    agents = (fallback.data as any) ?? [];
  }

  if (agents.length === 0) return;

  const rows = [];
  for (const agent of agents) {
    if (params.exceptAgentId && agent.id === params.exceptAgentId) continue;
    if (params.onlyAgentId && agent.id !== params.onlyAgentId) continue;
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
  }

  if (rows.length === 0) return;
  const { data: inserted } = await db.from('notifications').insert(rows).select('*');

  for (const n of inserted ?? []) {
    await broadcast(`agent:${n.agent_id}`, 'notification:new', n);
  }
}
