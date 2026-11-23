import { supabaseAdmin } from '@/lib/supabase/admin';
import { signAttachments } from '@/lib/storage';
import type { Attachment, Conversation } from '@/lib/types';

export interface VisitorConversationView {
  id: string;
  status: Conversation['status'];
  resolved_at: string | null;
  source_url: string | null;
}

/**
 * Projette uniquement les champs d'une conversation autorisés côté visiteur.
 * Empêche toute fuite du résumé IA interne (`summary`), de `assigned_agent_id`
 * ou des compteurs internes.
 */
export function projectVisitorConversation(
  conv: { id: string; status: string; resolved_at: string | null; source_url: string | null } | null | undefined
): VisitorConversationView | null {
  if (!conv) return null;
  return {
    id: conv.id,
    status: conv.status as Conversation['status'],
    resolved_at: conv.resolved_at ?? null,
    source_url: conv.source_url ?? null
  };
}

/**
 * Extrait l'identifiant d'une session anonyme Supabase depuis l'en-tête Bearer.
 * Ignore volontairement les sessions non-anonymes (ex. un conseiller connecté
 * qui ouvre `/widget` dans le même navigateur) afin de ne jamais lier son
 * `auth_user_id` d'agent à une ligne `visitors`.
 */
export async function extractAnonymousAuthUserId(req: Request): Promise<string | null> {
  const auth = req.headers.get('authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const jwt = auth.slice(7).trim();
  if (!jwt) return null;
  try {
    const db = supabaseAdmin();
    const { data, error } = await db.auth.getUser(jwt);
    if (error || !data?.user) return null;
    if (!data.user.is_anonymous) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

/**
 * Charge les messages visibles par le visiteur (max 200 plus récents),
 * enrichis avec leurs pièces jointes signées et le nom du conseiller (`agent_name`).
 */
export async function loadVisitorMessages(conversationId: string): Promise<any[]> {
  const db = supabaseAdmin();
  const { data: msgsDesc, error: msgsErr } = await db
    .from('messages')
    .select('id, conversation_id, sender, agent_id, content, content_html, edited_at, created_at')
    .eq('conversation_id', conversationId)
    .is('deleted_at', null)
    .neq('internal_note', true)
    .order('created_at', { ascending: false })
    .limit(200);

  if (msgsErr) {
    console.error('[widget-messages] loadVisitorMessages', msgsErr.message);
  }

  let messages: any[] = msgsDesc ? [...msgsDesc].reverse() : [];
  if (messages.length === 0) return messages;

  const ids = messages.map((m) => m.id);
  const agentIds = Array.from(
    new Set(messages.map((m) => m.agent_id).filter((id): id is string => Boolean(id)))
  );

  const [{ data: atts }, { data: agents }] = await Promise.all([
    db.from('attachments').select('*').in('message_id', ids),
    agentIds.length > 0
      ? db.from('agents').select('id, full_name').in('id', agentIds)
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string | null }> })
  ]);

  const agentNameById = new Map<string, string>();
  for (const a of agents ?? []) {
    if (a.full_name) agentNameById.set(a.id, a.full_name);
  }

  const byMsg = new Map<string, (Attachment & { url: string | null })[]>();
  if (atts && atts.length > 0) {
    const signed = await signAttachments(atts as Attachment[]);
    for (const a of signed) {
      if (!a.message_id) continue;
      const list = byMsg.get(a.message_id) ?? [];
      list.push(a);
      byMsg.set(a.message_id, list);
    }
  }

  messages = messages.map((m) => ({
    ...m,
    agent_name: m.agent_id ? (agentNameById.get(m.agent_id) ?? null) : null,
    attachments: byMsg.get(m.id) ?? []
  }));

  return messages;
}
