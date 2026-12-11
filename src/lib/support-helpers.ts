import { maskSensitiveText } from './cobrowse';
import type { ConversationPriority, DiagnosticSnapshot } from './types';

export const SUPPORT_TAG_PRESETS = [
  'bug',
  'technique',
  'accès',
  'facturation',
  'compte',
  'livraison',
  'évolution',
  'renseignement'
] as const;

/** Référence de ticket lisible (#LUM-1042, ou repli court dérivé de l'UUID avant migration 0019). */
export function formatTicketRef(ticketNumber?: number | null, id?: string): string {
  if (typeof ticketNumber === 'number' && Number.isFinite(ticketNumber) && ticketNumber > 0) {
    return `#LUM-${ticketNumber}`;
  }
  const short = (id ?? '').replace(/-/g, '').slice(0, 4).toUpperCase();
  return short ? `#LUM-${short}` : '#LUM';
}

export interface SlaInfo {
  level: 'ok' | 'warn' | 'breach';
  minutes: number;
  label: string;
}

/**
 * Calcule l'état SLA d'une conversation en attente de prise en charge.
 * Seuils adaptés à la priorité : Urgent (10/20 min), Normal (20/45 min), Basse (60/120 min).
 */
export function computeSlaStatus(params: {
  status: string;
  priority?: ConversationPriority | string | null;
  escalated_at?: string | null;
  created_at: string;
  snoozed_until?: string | null;
  nowMs?: number;
}): SlaInfo | null {
  if (params.status !== 'waiting') return null;
  const now = params.nowMs ?? Date.now();
  if (params.snoozed_until && new Date(params.snoozed_until).getTime() > now) return null;

  const refDate = new Date(params.escalated_at ?? params.created_at).getTime();
  if (!Number.isFinite(refDate)) return null;
  const minutes = Math.max(0, Math.floor((now - refDate) / 60000));

  const prio = params.priority === 'urgent' || params.priority === 'low' ? params.priority : 'normal';
  const [warnAt, breachAt] = prio === 'urgent' ? [10, 20] : prio === 'low' ? [60, 120] : [20, 45];

  const label = minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
  if (minutes >= breachAt) return { level: 'breach', minutes, label };
  if (minutes >= warnAt) return { level: 'warn', minutes, label };
  return { level: 'ok', minutes, label };
}

/** Normalise une liste de tags (minuscules, max 8 tags, max 28 caractères chacun). */
export function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_\- ]/gu, '')
      .slice(0, 28);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= 8) break;
    }
  }
  return out;
}

/** Détection rapide de tags par mots-clés (fallback zéro-latence si Mistral indisponible). */
export function inferTagsHeuristic(text: string): string[] {
  const lower = text.toLowerCase();
  const tags: string[] = [];
  if (/\b(bug|erreur|crash|plante|cassé|500|404|bloqué|ne fonctionne pas|marche pas)\b/.test(lower)) tags.push('bug');
  if (/\b(facture|facturation|paiement|cb|carte|remboursement|abonnement|prélèvement|tarif)\b/.test(lower)) tags.push('facturation');
  if (/\b(connexion|mot de passe|login|identifiant|accès|impossible de me connecter|2fa)\b/.test(lower)) tags.push('accès');
  if (/\b(livraison|colis|commande|expédition|suivi|retour)\b/.test(lower)) tags.push('livraison');
  if (/\b(compte|profil|email|supprimer|rgpd)\b/.test(lower)) tags.push('compte');
  if (/\b(suggestion|amélioration|fonctionnalité|ajouter|serait bien)\b/.test(lower)) tags.push('évolution');
  if (tags.length === 0) tags.push('renseignement');
  return tags.slice(0, 3);
}

const SENSITIVE_QUERY_PARAM = /(token|auth|key|secret|pass|pwd|email|mail|session|jwt|code|signature|sig|card|iban|phone|tel)/i;

/** Retire les paramètres d'URL potentiellement personnels ou secrets (RGPD). */
export function stripSensitiveUrlParams(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    for (const key of [...u.searchParams.keys()]) {
      if (SENSITIVE_QUERY_PARAM.test(key)) {
        u.searchParams.delete(key);
      }
    }
    u.hash = '';
    return u.toString();
  } catch {
    return rawUrl.split('?')[0].split('#')[0];
  }
}

/** Masque aussi les adresses e-mail éventuelles dans un texte technique. */
function maskTechPersonalData(text: string): string {
  return maskSensitiveText(text).replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[email masqué]');
}

/** Assainit et masque les données sensibles d'un diagnostic technique client (RGPD). */
export function sanitizeDiagnostic(raw: unknown): DiagnosticSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const consoleErrors = Array.isArray(obj.console_errors)
    ? obj.console_errors.slice(0, 15).map((e) => {
        const rec = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
        return {
          message: maskTechPersonalData(String(rec.message ?? '').slice(0, 300)),
          source: typeof rec.source === 'string' ? stripSensitiveUrlParams(rec.source).slice(0, 200) : undefined,
          at: typeof rec.at === 'string' ? rec.at.slice(0, 40) : undefined
        };
      })
    : [];

  const networkErrors = Array.isArray(obj.network_errors)
    ? obj.network_errors.slice(0, 15).map((e) => {
        const rec = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
        return {
          method: typeof rec.method === 'string' ? rec.method.slice(0, 10).toUpperCase() : 'GET',
          url: maskTechPersonalData(stripSensitiveUrlParams(String(rec.url ?? ''))).slice(0, 260),
          status: typeof rec.status === 'number' && Number.isFinite(rec.status) ? Math.round(rec.status) : 0,
          at: typeof rec.at === 'string' ? rec.at.slice(0, 40) : undefined
        };
      })
    : [];

  return {
    captured_at: new Date().toISOString(),
    url: typeof obj.url === 'string' ? stripSensitiveUrlParams(obj.url).slice(0, 500) : undefined,
    user_agent: typeof obj.user_agent === 'string' ? obj.user_agent.slice(0, 260) : undefined,
    language: typeof obj.language === 'string' ? obj.language.slice(0, 32) : undefined,
    screen: typeof obj.screen === 'string' ? obj.screen.slice(0, 32) : undefined,
    viewport: typeof obj.viewport === 'string' ? obj.viewport.slice(0, 32) : undefined,
    console_errors: consoleErrors,
    network_errors: networkErrors
  };
}

export { extractDiagnosticReceipts } from './diagnostic-receipts';
