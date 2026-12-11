import type { Agent } from './types';
import { supabaseServer } from './supabase/server';
import { supabaseAdmin } from './supabase/admin';

/**
 * Motif du refus. Le code compte autant que le statut : une page qui traite
 * `no_agent` comme `no_session` renvoie vers /login, or /login renvoie vers
 * /inbox dès qu'une session existe — d'où une boucle de redirection infinie
 * pour un compte authentifié sans ligne dans `agents`.
 */
export type AuthErrorCode = 'no_session' | 'no_agent' | 'not_admin' | 'forbidden_brand' | 'not_found';

export class AuthError extends Error {
  status: number;
  code: AuthErrorCode;
  constructor(message: string, status = 401, code: AuthErrorCode = 'no_session') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Valide la session Supabase de la requête courante et retourne l'agent.
 * Lève une AuthError(401) si non connecté, AuthError(403) si rôle insuffisant.
 */
export async function requireAgent(requiredRole?: 'admin'): Promise<Agent> {
  const supabase = await supabaseServer();
  const {
    data: { user },
    error
  } = await supabase.auth.getUser();
  const isAnon = Boolean((user as { is_anonymous?: boolean } | null)?.is_anonymous);
  if (error || !user || isAnon || !user.email) {
    throw new AuthError('Session requise — connectez-vous.', 401, 'no_session');
  }

  const db = supabaseAdmin();

  let agent = (
    await db.from('agents').select('*').eq('auth_user_id', user.id).maybeSingle()
  ).data;

  // Repli sur l'e-mail exact (uniquement si l'e-mail Auth est confirmé) et mise à jour de auth_user_id.
  if (!agent && user.email && user.email_confirmed_at) {
    const cleanEmail = user.email.trim().toLowerCase();
    agent = (
      await db
        .from('agents')
        .select('*')
        .eq('email', cleanEmail)
        .maybeSingle()
    ).data;
  }

  if (!agent) {
    throw new AuthError('Ce compte n’a pas accès à la plateforme.', 403, 'no_agent');
  }
  if (requiredRole === 'admin' && agent.role !== 'admin') {
    throw new AuthError('Réservé aux administrateurs.', 403, 'not_admin');
  }

  if (agent.auth_user_id !== user.id) {
    await db.from('agents').update({ auth_user_id: user.id }).eq('id', agent.id);
    agent.auth_user_id = user.id;
  }
  return agent as unknown as Agent;
}

/**
 * Valide que l'utilisateur courant est connecté ET possède le rôle administrateur.
 */
export async function requireAdmin(): Promise<Agent> {
  return requireAgent('admin');
}

/**
 * Retourne la liste des marques accessibles pour un agent, ou `null` si l'accès est global.
 * Les administrateurs et les agents avec `brand_access_scope = 'all'` accèdent à toutes les marques.
 */
export async function getAllowedBrandIds(agent: Agent): Promise<string[] | null> {
  if (agent.role === 'admin') return null;
  if ((agent.brand_access_scope ?? 'all') !== 'restricted') return null;

  const db = supabaseAdmin();
  const { data } = await db
    .from('agent_brands')
    .select('brand_id')
    .eq('agent_id', agent.id);
  return (data ?? []).map((r) => r.brand_id);
}

/**
 * Vérifie qu'un agent a le droit d'accéder à la marque donnée (lève AuthError 403 sinon).
 */
export async function assertBrandAccess(agent: Agent, brandId: string | null | undefined): Promise<void> {
  if (agent.role === 'admin') return;
  if ((agent.brand_access_scope ?? 'all') !== 'restricted') return;
  if (!brandId) {
    throw new AuthError('Marque introuvable pour cette ressource.', 403, 'not_admin');
  }
  const db = supabaseAdmin();
  const { data } = await db
    .from('agent_brands')
    .select('brand_id')
    .eq('agent_id', agent.id)
    .eq('brand_id', brandId)
    .maybeSingle();
  if (!data) {
    throw new AuthError('Vous n’avez pas accès aux conversations de cette marque.', 403, 'forbidden_brand');
  }
}

/** Vérifie l'existence d'une conversation et les droits d'accès de l'agent sur sa marque. */
export async function assertConversationAccess(agent: Agent, conversationId: string): Promise<{ id: string; brand_id: string; bot_id: string }> {
  const db = supabaseAdmin();
  const { data: conv } = await db
    .from('conversations')
    .select('id, brand_id, bot_id')
    .eq('id', conversationId)
    .maybeSingle();
  if (!conv) {
    throw new AuthError('Conversation introuvable.', 404, 'not_found');
  }
  await assertBrandAccess(agent, conv.brand_id);
  return conv;
}


