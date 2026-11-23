import type { Agent } from './types';
import { supabaseServer } from './supabase/server';
import { supabaseAdmin } from './supabase/admin';

/**
 * Motif du refus. Le code compte autant que le statut : une page qui traite
 * `no_agent` comme `no_session` renvoie vers /login, or /login renvoie vers
 * /inbox dès qu'une session existe — d'où une boucle de redirection infinie
 * pour un compte authentifié sans ligne dans `agents`.
 */
export type AuthErrorCode = 'no_session' | 'no_agent' | 'not_admin';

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

