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
  /** Nombre d'appels autorisés par fenêtre (par token visiteur ou agent). */
  limit: number;
  /**
   * Plafond optionnel spécifique à l'adresse IP (utile derrière un NAT partagé :
   * salle d'examen, université, entreprise où 300 personnes partagent une même IP).
   * Si omis, `limit` s'applique aussi à l'IP.
   */
  ipLimit?: number;
  /** Durée de la fenêtre, en secondes. */
  windowSeconds: number;
}

/** Quotas appliqués aux routes widget. */
export const WIDGET_RULES = {
  /** Envoi d'un message : serré par visiteur (20), large par IP partagée (400). */
  message: { action: 'msg', limit: 20, ipLimit: 400, windowSeconds: 600 },
  /** Ouverture/reprise de session : large par IP partagée (600) pour encaisser un pic. */
  session: { action: 'session', limit: 60, ipLimit: 600, windowSeconds: 600 },
  /** Escalade explicite vers un humain. */
  escalate: { action: 'escalate', limit: 10, ipLimit: 200, windowSeconds: 600 },
  /** Vote 👍/👎 sur une réponse du bot. */
  feedback: { action: 'feedback', limit: 30, ipLimit: 300, windowSeconds: 600 },
  /** Envoi d'une note de satisfaction (CSAT) après résolution. */
  csat: { action: 'csat', limit: 10, ipLimit: 200, windowSeconds: 600 },
  /** Co-navigation : consentement, refus, arrêt. */
  cobrowse: { action: 'cobrowse', limit: 30, ipLimit: 200, windowSeconds: 600 },
  /**
   * Co-navigation : synchronisation de la page (défilement, navigation). Seau
   * séparé : partagé avec `cobrowse`, il épuisait en quelques défilements le
   * quota de « Arrêter », qui renvoyait alors 429 sans que personne le sache.
   */
  cobrowseSync: { action: 'cobrowse_sync', limit: 300, ipLimit: 1200, windowSeconds: 600 },
  /** Enregistrement du prénom du visiteur. */
  identify: { action: 'identify', limit: 10, ipLimit: 200, windowSeconds: 600 },
  /** Droit à l'effacement. Serré : irréversible et coûteux (stockage + cascade). */
  erase: { action: 'erase', limit: 3, ipLimit: 30, windowSeconds: 3600 },
  /** Demande de suppression supervisée (registre RGPD). */
  erase_request: { action: 'erase_req', limit: 3, ipLimit: 30, windowSeconds: 3600 },
  /** Indicateur de saisie : relayé souvent, throttlé côté client. */
  typing: { action: 'typing', limit: 120, ipLimit: 1200, windowSeconds: 600 },
  /** Événement de navigation : changement de page sur le site hôte. */
  navigation: { action: 'nav', limit: 60, ipLimit: 600, windowSeconds: 600 },
  /**
   * Dictée vocale du visiteur : deux appels IA (transcription Voxtral +
   * nettoyage). Quota serré par visiteur, plus souple par IP partagée.
   */
  transcribe: { action: 'transcribe', limit: 20, ipLimit: 150, windowSeconds: 600 },
  /** Téléversement d'une pièce jointe par le visiteur (stockage objet). */
  attachment: { action: 'widget_attachment', limit: 15, ipLimit: 150, windowSeconds: 600 },
  /** Appel audio / partage d'écran : acceptation, refus, raccrochage. */
  call: { action: 'call', limit: 30, ipLimit: 200, windowSeconds: 600 },
  /** Signalisation WebRTC (SDP offer/answer + lots de candidats ICE). */
  callSignal: { action: 'call_signal', limit: 240, ipLimit: 1200, windowSeconds: 600 },
  /**
   * Fin d'appel ou de partage (raccrocher, arrêter le partage, refuser). Seau à
   * part : dans le seau `call`, ces signaux pouvaient tomber en 429 et le
   * conseiller continuait d'afficher un écran déjà arrêté.
   */
  callEnd: { action: 'call_end', limit: 120, ipLimit: 1200, windowSeconds: 600 },
  /**
   * Test de débit : pas de token (requêtes binaires brutes), quota par IP. Un test
   * = ~6 requêtes. Auparavant une clé fixe partagée par TOUS les visiteurs
   * bloquait la plateforme entière après ~5 tests en 10 min.
   */
  speedtest: { action: 'speedtest', limit: 60, ipLimit: 240, windowSeconds: 600 },
  /** Envoi d'un bilan de diagnostic (micro/caméra, navigateur, débit) au conseiller. */
  diagnostic: { action: 'diagnostic', limit: 30, ipLimit: 300, windowSeconds: 600 }
} as const satisfies Record<string, RateRule>;

/** Quotas appliqués aux routes agent / admin (back-office). */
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
  agentTest: { action: 'agent_test', limit: 40, windowSeconds: 600 },
  /** Copilot conseiller (RAG + complétion Mistral). */
  copilot: { action: 'agent_copilot', limit: 60, windowSeconds: 600 },
  /** Traduction IA d'un message. */
  translate: { action: 'agent_translate', limit: 80, windowSeconds: 600 },
  /** Outils IA d'administration (crawl, assist, architect, briefing, import/reindex). */
  adminAi: { action: 'admin_ai', limit: 30, windowSeconds: 600 },
  /** Tests sortants (webhooks, verify-install). */
  adminOutbound: { action: 'admin_outbound', limit: 20, windowSeconds: 600 }
} as const satisfies Record<string, RateRule>;

/** Quota appliqué aux routes externes `/api/v1/*` authentifiées par clé API. */
export const API_V1_RULE: RateRule = {
  action: 'api_v1',
  limit: 60,
  ipLimit: 180,
  windowSeconds: 60
};

/** Actions critiques et coûteuses (IA Mistral, effacement irréversible, auth) : fail-closed en cas de panne de base. */
const FAIL_CLOSED_ACTIONS = new Set([
  'msg',
  'erase',
  'erase_req',
  'transcribe',
  'widget_attachment',
  'agent_transcribe',
  'agent_test',
  'agent_copilot',
  'agent_translate',
  'admin_ai',
  'auth_sync'
]);

/**
 * Masque le dernier octet d'une adresse IPv4 (ex. 203.0.113.195 -> 203.0.113.0)
 * ou les 80 derniers bits d'une adresse IPv6 (garde le préfixe /48) pour la conformité RGPD.
 */
export function anonymizeIp(ip: string): string {
  const clean = ip.trim();
  if (!clean || clean === 'inconnu') return 'inconnu';
  // IPv4 (ou IPv4 mappée IPv6 ::ffff:a.b.c.d)
  const v4Match = /^(.*?)(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(clean);
  if (v4Match) {
    return `${v4Match[1]}${v4Match[2]}.0`;
  }
  // IPv6
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return `${parts.slice(0, 3).join(':')}::`;
  }
  return clean;
}

export interface RuntimeSecuritySettings {
  anonymize_ips: boolean;
  rate_limit_per_minute: number;
  block_disposable_emails: boolean;
  allowed_domains: string;
}

const DEFAULT_RUNTIME_SECURITY: RuntimeSecuritySettings = {
  anonymize_ips: true,
  rate_limit_per_minute: 60,
  block_disposable_emails: true,
  allowed_domains: '*'
};

let cachedSecuritySettings: { expiresAt: number; value: RuntimeSecuritySettings } | null = null;

export function invalidateSecuritySettingsCache(): void {
  cachedSecuritySettings = null;
}

export async function getRuntimeSecuritySettings(): Promise<RuntimeSecuritySettings> {
  if (cachedSecuritySettings && cachedSecuritySettings.expiresAt > Date.now()) {
    return cachedSecuritySettings.value;
  }
  try {
    const db = supabaseAdmin();
    const { data: org } = await db
      .from('organizations')
      .select('settings')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    const orgStore =
      org?.settings && typeof org.settings === 'object' && !Array.isArray(org.settings)
        ? (org.settings as Record<string, unknown>)
        : null;

    let store: Record<string, unknown> = orgStore ?? {};
    if (!orgStore?.security) {
      const { data } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
      store =
        data?.suggestions && typeof data.suggestions === 'object' && !Array.isArray(data.suggestions)
          ? (data.suggestions as Record<string, unknown>)
          : {};
    }
    const sec =
      store.security && typeof store.security === 'object' && !Array.isArray(store.security)
        ? (store.security as Record<string, unknown>)
        : {};
    const val: RuntimeSecuritySettings = {
      anonymize_ips: typeof sec.anonymize_ips === 'boolean' ? sec.anonymize_ips : DEFAULT_RUNTIME_SECURITY.anonymize_ips,
      rate_limit_per_minute:
        typeof sec.rate_limit_per_minute === 'number' && sec.rate_limit_per_minute >= 10 && sec.rate_limit_per_minute <= 600
          ? Math.round(sec.rate_limit_per_minute)
          : DEFAULT_RUNTIME_SECURITY.rate_limit_per_minute,
      block_disposable_emails:
        typeof sec.block_disposable_emails === 'boolean'
          ? sec.block_disposable_emails
          : DEFAULT_RUNTIME_SECURITY.block_disposable_emails,
      allowed_domains:
        typeof sec.allowed_domains === 'string' && sec.allowed_domains.trim()
          ? sec.allowed_domains.trim()
          : DEFAULT_RUNTIME_SECURITY.allowed_domains
    };
    cachedSecuritySettings = { expiresAt: Date.now() + 60_000, value: val };
    return val;
  } catch {
    return DEFAULT_RUNTIME_SECURITY;
  }
}

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'tempmail.com',
  'temp-mail.org',
  'mailinator.com',
  'guerrillamail.com',
  '10minutemail.com',
  'trashmail.com',
  'sharklasers.com',
  'getnada.com',
  'maildrop.cc',
  'mohmal.com',
  'dispostable.com',
  'fakeinbox.com',
  'throwawaymail.com',
  'mailnesia.com'
]);

export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at === -1) return false;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

/**
 * Adresse de l'appelant.
 * Priorité aux headers injectés de manière fiable par l'infrastructure :
 * 1. `x-vercel-forwarded-for` uniquement sous Vercel (`process.env.VERCEL` défini) —
 *    hors Vercel (auto-hébergement), cet en-tête est ignoré car falsifiable par le client.
 * 2. Première IP de `x-forwarded-for`
 * 3. `x-real-ip`
 */
export function clientIp(req: Request): string {
  if (process.env.VERCEL) {
    const vercelIp = req.headers.get('x-vercel-forwarded-for')?.trim();
    if (vercelIp) return vercelIp;
  }

  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.headers.get('x-real-ip')?.trim() || 'inconnu';
}

/** Consomme un jeton du seau. Retourne false si le quota est dépassé. */
export async function allow(rule: RateRule, key: string, overrideLimit?: number): Promise<boolean> {
  const isCritical = FAIL_CLOSED_ACTIONS.has(rule.action);
  try {
    const { data, error } = await supabaseAdmin().rpc('rate_limit_hit', {
      p_bucket: `${rule.action}:${key}`,
      p_limit: overrideLimit ?? rule.limit,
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
 * Applique le quota sur les deux dimensions qui comptent : l'adresse IP (avec
 * `ipLimit` plus souple pour les NAT partagés) et le token visiteur (strict).
 * Retourne `null` si l'appel est autorisé, sinon une réponse 429 prête à renvoyer.
 */
export async function enforce(
  rule: RateRule,
  req: Request,
  token?: string
): Promise<Response | null> {
  const rawIp = clientIp(req);
  const sec = await getRuntimeSecuritySettings();
  const ip = sec.anonymize_ips ? anonymizeIp(rawIp) : rawIp;
  const checks: Array<{ key: string; limit: number }> = [];
  if (ip !== 'inconnu') {
    // Adaptation proportionnelle au plafond par minute configuré dans Admin → Sécurité & RGPD (base 60 req/min)
    const scale = sec.rate_limit_per_minute / 60;
    const baseIpLimit = rule.ipLimit ?? rule.limit;
    const effectiveIpLimit = Math.max(rule.limit, Math.round(baseIpLimit * scale));
    checks.push({ key: `ip:${ip}`, limit: effectiveIpLimit });
  }
  if (token) {
    checks.push({ key: `tok:${token}`, limit: rule.limit });
  }
  // Si aucune IP ni token (ex. route auth_sync derrière un proxy sans en-tête IP),
  // ne jamais contourner un quota critique.
  if (checks.length === 0 && FAIL_CLOSED_ACTIONS.has(rule.action)) {
    checks.push({ key: 'ip:inconnu', limit: rule.limit });
  }

  const verdicts = await Promise.all(checks.map((c) => allow(rule, c.key, c.limit)));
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
