import { supabaseAdmin } from './supabase/admin';
import { fetchAll } from './supabase/fetch-all';
import { listerFichiers, removeAttachments } from './storage';

/**
 * Conservation et effacement des données de conversation.
 *
 * La plateforme traite des échanges de clients et visiteurs — donc des
 * données personnelles protégées — et la page d'accueil affiche
 * « Conformité ». Une politique de purge automatique et un droit à l'oubli
 * supervisé garantissent la conformité RGPD.
 *
 * Deux mécanismes distincts :
 *  - `purgeExpired()`  — conservation limitée, exécutée périodiquement ;
 *  - `eraseVisitor()`  — droit à l'effacement, à la demande du visiteur.
 *
 * Dans les deux cas, les fichiers du bucket sont supprimés AVANT les lignes :
 * la cascade SQL ne touche pas au stockage objet, et l'ordre inverse laisserait
 * des pièces jointes orphelines impossibles à retrouver.
 */

/** Durée de conservation d'une conversation résolue. */
export const RETENTION_MONTHS = 12;

/** Durée au-delà de laquelle un visiteur sans conversation est effacé. */
export const ORPHAN_VISITOR_MONTHS = 6;

/**
 * Délai de grâce avant qu'un fichier sans ligne en base soit considéré comme
 * abandonné. Doit rester large : un agent peut joindre un fichier puis rédiger
 * longuement avant d'envoyer, et le supprimer sous ses doigts serait pire que
 * de le garder.
 */
export const ORPHAN_FILE_HOURS = 24;

export interface PurgeReport {
  conversations: number;
  visiteurs: number;
  fichiers: number;
  /** Fichiers présents dans le bucket sans aucune ligne `attachments`. */
  orphelins: number;
}

function joursAvant(jours: number): string {
  return new Date(Date.now() - jours * 86_400_000).toISOString();
}

function moisAvant(mois: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - mois);
  return d.toISOString();
}

/** Lit `retention_days` configuré dans l'organisation (ou repli `bot_settings`), borné 30..3650 j, défaut 365 j. */
async function lireRetentionJours(): Promise<number> {
  try {
    const db = supabaseAdmin();
    const { data: org } = await db
      .from('organizations')
      .select('settings')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    const orgSettings =
      org?.settings && typeof org.settings === 'object' && !Array.isArray(org.settings)
        ? (org.settings as Record<string, unknown>)
        : null;
    const orgSec =
      orgSettings?.security && typeof orgSettings.security === 'object'
        ? (orgSettings.security as Record<string, unknown>)
        : null;
    const orgDays = Number(orgSec?.retention_days);
    if (Number.isFinite(orgDays) && orgDays >= 30 && orgDays <= 3650) {
      return Math.round(orgDays);
    }

    const { data } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
    const store = data?.suggestions && typeof data.suggestions === 'object' && !Array.isArray(data.suggestions)
      ? (data.suggestions as Record<string, unknown>)
      : null;
    const sec = store?.security && typeof store.security === 'object' ? (store.security as Record<string, unknown>) : null;
    const days = Number(sec?.retention_days);
    if (Number.isFinite(days) && days >= 30 && days <= 3650) {
      return Math.round(days);
    }
  } catch {
    // Repli sûr sur la valeur légale par défaut (12 mois).
  }
  return RETENTION_MONTHS * 30;
}

/**
 * Récupère les chemins de stockage des pièces jointes rattachées à un ensemble
 * de conversations. Passe par les messages, `attachments` n'ayant pas de lien
 * direct vers la conversation.
 */
async function cheminsDesPieces(conversationIds: string[]): Promise<string[]> {
  if (conversationIds.length === 0) return [];
  const db = supabaseAdmin();

  const { data: messages } = await db
    .from('messages')
    .select('id')
    .in('conversation_id', conversationIds);
  const messageIds = (messages ?? []).map((m) => m.id);
  if (messageIds.length === 0) return [];

  const chemins: string[] = [];
  // Par lots : `in` sur plusieurs milliers d'ids dépasse la longueur d'URL.
  for (let i = 0; i < messageIds.length; i += 200) {
    const { data } = await db
      .from('attachments')
      .select('storage_path')
      .in('message_id', messageIds.slice(i, i + 200));
    for (const a of data ?? []) if (a.storage_path) chemins.push(a.storage_path);
  }
  return chemins;
}

/**
 * Applique la politique de conservation.
 * Idempotent : réexécutable sans effet de bord si rien n'a expiré.
 */
export async function purgeExpired(): Promise<PurgeReport> {
  const db = supabaseAdmin();
  const retentionJours = await lireRetentionJours();
  const limite = joursAvant(retentionJours);

  // Conversations résolues dépassant la durée de conservation, ainsi que les
  // conversations abandonnées (bot/waiting/assigned) sans activité depuis ce même délai.
  const resolues = await fetchAll<{ id: string }>((from, to) =>
    db
      .from('conversations')
      .select('id')
      .or(
        `and(status.eq.resolved,resolved_at.lt.${limite}),` +
          `and(status.eq.resolved,resolved_at.is.null,updated_at.lt.${limite}),` +
          `and(status.neq.resolved,updated_at.lt.${limite})`
      )
      .order('id', { ascending: true })
      .range(from, to)
  );

  const ids = resolues.map((c) => c.id);

  const chemins = await cheminsDesPieces(ids);
  await removeAttachments(chemins);

  if (ids.length > 0) {
    // Purge des journaux d'appels rattachés aux conversations expirées + suppression en cascade
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      try {
        await (db as any).from('call_logs').delete().in('conversation_id', chunk);
      } catch {}
      await db.from('conversations').delete().in('id', chunk);
    }
  }

  // Purge des journaux d'appels téléphoniques dépassant la durée de conservation RGPD
  try {
    await (db as any).from('call_logs').delete().lt('created_at', limite);
  } catch {}

  // Visiteurs sans aucune conversation et inactifs depuis longtemps (paginé).
  const limiteOrphelin = moisAvant(ORPHAN_VISITOR_MONTHS);
  const visiteursOrphelins = await fetchAll<{ id: string; auth_user_id: string | null }>((from, to) =>
    db
      .from('visitors')
      .select('id, auth_user_id')
      .lt('last_seen_at', limiteOrphelin)
      .order('id', { ascending: true })
      .range(from, to)
  );

  let visiteursSupprimes = 0;
  for (const v of visiteursOrphelins) {
    const { count } = await db
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('visitor_id', v.id);
    if ((count ?? 0) === 0) {
      await db.from('visitors').delete().eq('id', v.id);
      if (v.auth_user_id) {
        await db.auth.admin.deleteUser(v.auth_user_id).catch(() => {});
      }
      visiteursSupprimes++;
    }
  }

  const orphelins = await purgeOrphanFiles();

  // Nettoyage des fenêtres expirées de rate_limits (évite une croissance infinie).
  try {
    await db.rpc('rate_limit_gc');
  } catch (err) {
    console.warn('[retention] rate_limit_gc ignoré', err);
  }

  return {
    conversations: ids.length,
    visiteurs: visiteursSupprimes,
    fichiers: chemins.length,
    orphelins
  };
}

/**
 * Supprime les fichiers du bucket qui ne sont référencés par aucune ligne
 * `attachments` et dépassent le délai de grâce.
 *
 * Ces fichiers proviennent de pièces jointes téléversées puis jamais envoyées :
 * la ligne en base n'est créée qu'à l'envoi du message, si bien qu'un abandon ne
 * laisse aucune trace SQL. Ils étaient donc conservés indéfiniment, hors de
 * portée de toute politique de conservation.
 */
export async function purgeOrphanFiles(): Promise<number> {
  const db = supabaseAdmin();

  const fichiers = await listerFichiers();
  if (fichiers.length === 0) return 0;

  // Ensemble des chemins connus de la base (paginé pour éviter la troncature à 1 000 lignes de PostgREST).
  const connus = new Set<string>();
  const lignes = await fetchAll<{ id: string; storage_path: string | null }>((from, to) =>
    db
      .from('attachments')
      .select('id, storage_path')
      .order('id', { ascending: true })
      .range(from, to)
  );
  for (const l of lignes) if (l.storage_path) connus.add(l.storage_path);

  const limite = Date.now() - ORPHAN_FILE_HOURS * 3600 * 1000;
  const aSupprimer = fichiers
    .filter((f) => !connus.has(f.path))
    // Sans date de création, on s'abstient : mieux vaut garder un fichier de
    // trop que d'effacer une pièce jointe en cours de rédaction.
    .filter((f) => f.created_at !== null && new Date(f.created_at).getTime() < limite)
    .map((f) => f.path);

  await removeAttachments(aSupprimer);
  return aSupprimer.length;
}

/**
 * Supprime un visiteur (identifié par sa ligne `id` et `auth_user_id`), ses
 * pièces jointes Storage, ses conversations/messages et son compte Auth.
 */
async function eraseVisitorRecord(visitor: { id: string; auth_user_id: string | null }): Promise<PurgeReport> {
  const db = supabaseAdmin();
  const { data: convs } = await db.from('conversations').select('id').eq('visitor_id', visitor.id);
  const ids = (convs ?? []).map((c) => c.id);

  const chemins = await cheminsDesPieces(ids);
  await removeAttachments(chemins);

  if (ids.length > 0) {
    try {
      await (db as any).from('call_logs').delete().in('conversation_id', ids);
    } catch {}
  }

  // La suppression du visiteur emporte ses conversations en cascade
  // (`on delete cascade` sur `conversations.visitor_id`), et de là les messages.
  await db.from('visitors').delete().eq('id', visitor.id);

  if (visitor.auth_user_id) {
    await db.auth.admin.deleteUser(visitor.auth_user_id).catch(() => {});
  }

  return { conversations: ids.length, visiteurs: 1, fichiers: chemins.length, orphelins: 0 };
}

/**
 * Droit à l'effacement : supprime le visiteur porteur de ce token (scopé optionnellement par botId) et tout ce
 * qui s'y rattache. Irréversible.
 */
export async function eraseVisitor(token: string, botId?: string): Promise<PurgeReport | null> {
  const db = supabaseAdmin();

  let query = db
    .from('visitors')
    .select('id, auth_user_id')
    .eq('token', token);
  if (botId) query = query.eq('bot_id', botId);
  const { data: visitor } = await query.limit(1).maybeSingle();
  if (!visitor) return null;

  return eraseVisitorRecord(visitor);
}

/**
 * Droit à l'effacement déclenché côté administration par identifiant visiteur (`visitor.id`).
 */
export async function eraseVisitorById(visitorId: string): Promise<PurgeReport | null> {
  const db = supabaseAdmin();

  const { data: visitor } = await db
    .from('visitors')
    .select('id, auth_user_id')
    .eq('id', visitorId)
    .maybeSingle();
  if (!visitor) return null;

  return eraseVisitorRecord(visitor);
}
