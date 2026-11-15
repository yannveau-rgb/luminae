import { supabaseAdmin } from './supabase/admin.ts';

/**
 * Limitation de débit des routes publiques du widget.
 *
 * Le compteur est en base (fonction `rate_limit_hit`, migration 0011) et non en
 * mémoire : les fonctions serverless sont sans état et réparties sur plusieurs
 * instances, un compteur local ne limiterait rien.
 *
 * En cas d'indisponibilité de la base, on laisse passer (fail-open) : mieux vaut
 * un quota temporairement inopérant qu'un widget hors service.
 */

export interface RateRule {
  /** Préfixe du seau, décrit l'action limitée (ex. « msg »). */
  action: string;
  /** Nombre d'appels autorisés par fenêtre. */
  limit: number;
  /** Durée de la fenêtre, en secondes. */
  windowSeconds: number;
}

/** Quotas appliqués aux routes widget. */
export const WIDGET_RULES = {
  /** Envoi d'un message : déclenche embedding + complétion Mistral. */
  message: { action: 'msg', limit: 20, windowSeconds: 600 },
  /** Ouverture/reprise de session : peu coûteux, mais borné. */
  session: { action: 'session', limit: 60, windowSeconds: 600 },
  /** Escalade explicite vers un humain. */
  escalate: { action: 'escalate', limit: 10, windowSeconds: 600 },
  /** Vote 👍/👎 sur une réponse du bot. */
  feedback: { action: 'feedback', limit: 30, windowSeconds: 600 },
  /** Envoi d'une note de satisfaction (CSAT) après résolution. */
  csat: { action: 'csat', limit: 10, windowSeconds: 600 },
  /** Co-navigation : consentement, refus, arrêt. */
  cobrowse: { action: 'cobrowse', limit: 30, windowSeconds: 600 },
  /**
   * Co-navigation : synchronisation de la page (défilement, navigation). Seau
   * séparé : partagé avec `cobrowse`, il épuisait en quelques défilements le
   * quota de « Arrêter », qui renvoyait alors 429 sans que personne le sache.
   * Le widget n'envoie qu'une synchronisation toutes les 3 s au plus.
   */
  cobrowseSync: { action: 'cobrowse_sync', limit: 300, windowSeconds: 600 },
  /** Enregistrement du prénom du visiteur. */
  identify: { action: 'identify', limit: 10, windowSeconds: 600 },
  /** Droit à l'effacement. Serré : irréversible et coûteux (stockage + cascade). */
  erase: { action: 'erase', limit: 3, windowSeconds: 3600 },
  /** Demande de suppression supervisée (registre RGPD). */
  erase_request: { action: 'erase_req', limit: 3, windowSeconds: 3600 },
  /** Indicateur de saisie : relayé souvent, throttlé côté client. */
  typing: { action: 'typing', limit: 120, windowSeconds: 600 },
  /** Événement de navigation : changement de page sur le site hôte. */
  navigation: { action: 'nav', limit: 60, windowSeconds: 600 },
  /**
   * Dictée vocale du visiteur : deux appels IA (transcription Voxtral +
   * nettoyage). Quota serré : c'est la surface publique la plus coûteuse.
   */
  transcribe: { action: 'transcribe', limit: 20, windowSeconds: 600 }
} as const satisfies Record<string, RateRule>;

/** Quotas appliqués aux routes agent (back-office). */
export const AGENT_RULES = {
  /**
   * Dictée vocale : l'enregistrement part chez Mistral (transcription Voxtral
   * puis nettoyage LLM). Généreux pour un usage courant, mais borné.
   */
  transcribe: { action: 'agent_transcribe', limit: 60, windowSeconds: 600 },
  /**
   * Banc de test de l'agent : deux appels IA (embedding + complétion) par
   * question, et rien n'est persisté. Borne par admin pour éviter qu'un onglet
   * oublié ne consomme le budget Mistral.
   */
  agentTest: { action: 'agent_test', limit: 40, windowSeconds: 600 }
} as const satisfies Record<string, RateRule>;

/** Actions critiques et coûteuses (IA Mistral, effacement irréversible) : fail-closed en cas de panne de base. */
const FAIL_CLOSED_ACTIONS = new Set(['msg', 'erase', 'erase_req', 'transcribe', 'agent_transcribe', 'agent_test']);

/**
 * Adresse de l'appelant.
 * Priorité absolue aux headers injectés de manière fiable par l'infrastructure :
 * 1. `x-vercel-forwarded-for` (défini par Vercel, non falsifiable par le client)
 * 2. Première IP de `x-forwarded-for`
 * 3. `x-real-ip`
 */
export function clientIp(req: Request): string {
  const vercelIp = req.headers.get('x-vercel-forwarded-for')?.trim();
  if (vercelIp) return vercelIp;

  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.headers.get('x-real-ip')?.trim() || 'inconnu';
}

/** Consomme un jeton du seau. Retourne false si le quota est dépassé. */
export async function allow(rule: RateRule, key: string): Promise<boolean> {
  const isCritical = FAIL_CLOSED_ACTIONS.has(rule.action);
  try {
    const { data, error } = await supabaseAdmin().rpc('rate_limit_hit', {
      p_bucket: `${rule.action}:${key}`,
      p_limit: rule.limit,
      p_window_seconds: rule.windowSeconds
    });
    if (error) {
      console.error('[rate-limit] rate_limit_hit', error.message);
      // Sur les actions critiques (consommation Mistral, suppressions), on refuse en cas d'erreur de base (fail-closed)
      return isCritical ? false : true;
    }
    return data !== false;
  } catch (err) {
    console.error('[rate-limit] indisponible', err);
    return isCritical ? false : true;
  }
}

/**
 * Applique le quota sur les deux dimensions qui comptent : l'adresse IP (empêche
 * un attaquant de contourner en régénérant des tokens) et le token visiteur
 * (empêche un réseau d'adresses de marteler une même conversation).
 * Retourne `null` si l'appel est autorisé, sinon une réponse 429 prête à renvoyer.
 */
export async function enforce(
  rule: RateRule,
  req: Request,
  token?: string
): Promise<Response | null> {
  const ip = clientIp(req);
  // IP inconnue : ne pas créer un bucket commun à tous ces visiteurs (quota
  // partagé = déni de service involontaire). Le token reste limité.
  const keys: string[] = ip === 'inconnu' ? [] : [`ip:${ip}`];
  if (token) keys.push(`tok:${token}`);

  const verdicts = await Promise.all(keys.map((k) => allow(rule, k)));
  if (verdicts.every(Boolean)) return null;

  return new Response(
    JSON.stringify({ error: 'Trop de requêtes — patientez quelques instants avant de réessayer.' }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Retry-After': String(rule.windowSeconds)
      }
    }
  );
}
