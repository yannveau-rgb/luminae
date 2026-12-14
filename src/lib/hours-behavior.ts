/**
 * Règles pures et modèles de messages pour les réactions du chat selon les
 * horaires d'ouverture et la disponibilité des conseillers (ouvert, occupé, fermé).
 *
 * Inspiré des meilleurs standards support client (Intercom, Crisp, Zendesk) :
 * - Délai de réponse affiché pendant les heures d'ouverture
 * - File d'attente prioritaire ou continuité bot lorsque les conseillers sont occupés
 * - Stratégies hors horaires & jours fériés + variables dynamiques ({{reouverture}}, {{delai}}, {{jour}}, {{heure}})
 * - Jours fériés légaux français (calcul automatique Pâques / Ascension / Pentecôte)
 */

export type OfflineMode = 'bot_and_queue' | 'bot_only' | 'capture_email' | 'pause_chat';
export type BusyMode = 'queue_with_eta' | 'bot_continue';
export type AvailabilityState = 'open' | 'busy' | 'offline';

export interface HoursBehaviorConfig {
  expected_reply_time: string;
  offline_mode: OfflineMode;
  busy_mode: BusyMode;
  open_transfer_message: string;
  busy_transfer_message: string;
  offline_transfer_message: string;
  offline_banner_message: string;
  collect_email_offline: boolean;
  show_next_opening_in_widget: boolean;
  hide_human_button_offline: boolean;
  notify_agents_offline: boolean;
}

export const DEFAULT_HOURS_BEHAVIOR: HoursBehaviorConfig = {
  expected_reply_time: 'moins de 5 min',
  offline_mode: 'bot_and_queue',
  busy_mode: 'queue_with_eta',
  open_transfer_message: 'Je transfère votre conversation à un conseiller. Temps de réponse habituel : {{delai}}.',
  busy_transfer_message:
    'Tous nos conseillers sont actuellement occupés. Votre demande est enregistrée en file prioritaire et un membre de l’équipe vous répond dès qu’il se libère.',
  offline_transfer_message:
    'Notre équipe est actuellement fermée. {{reouverture}} Laissez-nous votre adresse e-mail afin que nous puissions vous répondre dès notre retour.',
  offline_banner_message: 'Équipe actuellement fermée · {{reouverture}}',
  collect_email_offline: true,
  show_next_opening_in_widget: true,
  hide_human_button_offline: false,
  notify_agents_offline: false
};

const VALID_OFFLINE_MODES = new Set<OfflineMode>(['bot_and_queue', 'bot_only', 'capture_email', 'pause_chat']);
const VALID_BUSY_MODES = new Set<BusyMode>(['queue_with_eta', 'bot_continue']);

function cleanStr(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, maxLen);
}

/** Assainit et borne la configuration de comportement horaire avec des valeurs sûres. */
export function normalizeHoursBehavior(raw: unknown): HoursBehaviorConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_HOURS_BEHAVIOR };
  }
  const r = raw as Record<string, unknown>;
  const offlineMode = VALID_OFFLINE_MODES.has(r.offline_mode as OfflineMode)
    ? (r.offline_mode as OfflineMode)
    : DEFAULT_HOURS_BEHAVIOR.offline_mode;
  const busyMode = VALID_BUSY_MODES.has(r.busy_mode as BusyMode)
    ? (r.busy_mode as BusyMode)
    : DEFAULT_HOURS_BEHAVIOR.busy_mode;

  return {
    expected_reply_time:
      cleanStr(r.expected_reply_time, DEFAULT_HOURS_BEHAVIOR.expected_reply_time, 60) ||
      DEFAULT_HOURS_BEHAVIOR.expected_reply_time,
    offline_mode: offlineMode,
    busy_mode: busyMode,
    open_transfer_message: cleanStr(r.open_transfer_message, DEFAULT_HOURS_BEHAVIOR.open_transfer_message, 500),
    busy_transfer_message: cleanStr(r.busy_transfer_message, DEFAULT_HOURS_BEHAVIOR.busy_transfer_message, 500),
    offline_transfer_message: cleanStr(r.offline_transfer_message, DEFAULT_HOURS_BEHAVIOR.offline_transfer_message, 500),
    offline_banner_message: cleanStr(r.offline_banner_message, DEFAULT_HOURS_BEHAVIOR.offline_banner_message, 180),
    collect_email_offline:
      typeof r.collect_email_offline === 'boolean'
        ? r.collect_email_offline
        : DEFAULT_HOURS_BEHAVIOR.collect_email_offline,
    show_next_opening_in_widget:
      typeof r.show_next_opening_in_widget === 'boolean'
        ? r.show_next_opening_in_widget
        : DEFAULT_HOURS_BEHAVIOR.show_next_opening_in_widget,
    hide_human_button_offline:
      typeof r.hide_human_button_offline === 'boolean'
        ? r.hide_human_button_offline
        : DEFAULT_HOURS_BEHAVIOR.hide_human_button_offline,
    notify_agents_offline:
      typeof r.notify_agents_offline === 'boolean'
        ? r.notify_agents_offline
        : DEFAULT_HOURS_BEHAVIOR.notify_agents_offline
  };
}

/** Remplace les variables dynamiques dans un message horaire et normalise les espaces. */
export function interpolateHoursMessage(
  template: string,
  vars: { waitPhrase: string; expectedReplyTime: string; nextDay?: string; nextTime?: string }
): string {
  const safeWait = (vars.waitPhrase || '').trim();
  const safeDelay = (vars.expectedReplyTime || 'quelques minutes').trim();
  const safeDay = (vars.nextDay || '').trim() || 'prochainement';
  const safeTime = (vars.nextTime || '').trim() || '';

  return template
    .replace(/\{\{\s*reouverture\s*\}\}/gi, safeWait)
    .replace(/\{\{\s*delai\s*\}\}/gi, safeDelay)
    .replace(/\{\{\s*jour\s*\}\}/gi, safeDay)
    .replace(/\{\{\s*heure\s*\}\}/gi, safeTime)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

export interface EscalationReaction {
  state: AvailabilityState;
  message: string;
  shouldQueue: boolean;
  shouldNotifyAgents: boolean;
  requestEmail: boolean;
}

/**
 * Calcule la réaction exacte du chat lors d'un transfert vers un agent selon
 * l'état réel de disponibilité (`open`, `busy`, `offline`) et les règles configurées.
 */
export function resolveEscalationReaction(params: {
  open: boolean;
  availableAgentsCount: number;
  reason: 'explicit' | 'no_match' | 'ai_down';
  behavior: HoursBehaviorConfig;
  waitPhrase: string;
  nextOpening: { dayLabel: string; time: string } | null;
  fallbackMessage: string;
  offlineMessage: string;
}): EscalationReaction {
  const state: AvailabilityState = !params.open
    ? 'offline'
    : params.availableAgentsCount > 0
      ? 'open'
      : 'busy';

  const intro =
    params.reason === 'explicit'
      ? 'Bien sûr, je vous mets en relation avec notre équipe. '
      : params.reason === 'ai_down'
        ? 'Notre assistant rencontre un souci technique, je transmets votre question à notre équipe. '
        : '';

  const vars = {
    waitPhrase: params.waitPhrase,
    expectedReplyTime: params.behavior.expected_reply_time,
    nextDay: params.nextOpening?.dayLabel,
    nextTime: params.nextOpening?.time
  };

  if (state === 'open') {
    const rawTpl = params.behavior.open_transfer_message || params.fallbackMessage;
    const body = interpolateHoursMessage(rawTpl, vars) || params.fallbackMessage;
    // Évite une redondance si le modèle commence déjà par « Je transfère » ou « Bien sûr ».
    const startsWithTransfer = /^(je transfère|bien sûr|nous transférons|un conseiller)/i.test(body);
    return {
      state,
      message: (startsWithTransfer ? body : `${intro}${body}`).trim(),
      shouldQueue: true,
      shouldNotifyAgents: true,
      requestEmail: false
    };
  }

  if (state === 'busy') {
    const rawTpl = params.behavior.busy_transfer_message || params.offlineMessage || params.fallbackMessage;
    const body = interpolateHoursMessage(rawTpl, vars) || params.fallbackMessage;
    const shouldQueue = params.behavior.busy_mode !== 'bot_continue';
    return {
      state,
      message: `${intro}${body}`.trim(),
      shouldQueue,
      shouldNotifyAgents: shouldQueue,
      requestEmail: false
    };
  }

  // État hors horaires / jour férié
  const rawTpl = params.behavior.offline_transfer_message || `${params.offlineMessage} ${params.waitPhrase}`;
  const body = interpolateHoursMessage(rawTpl, vars) || `${params.offlineMessage} ${params.waitPhrase}`.trim();
  const shouldQueue = params.behavior.offline_mode !== 'bot_only';
  return {
    state,
    message: params.behavior.offline_mode === 'bot_only' ? body : `${intro}${body}`.trim(),
    shouldQueue,
    shouldNotifyAgents: shouldQueue && params.behavior.notify_agents_offline,
    requestEmail: params.behavior.collect_email_offline || params.behavior.offline_mode === 'capture_email'
  };
}

/** Retourne les 11 jours fériés légaux français pour une année donnée (YYYY-MM-DD). */
export function getFrenchPublicHolidays(year: number): Array<{ date: string; name: string }> {
  const y = Math.max(1970, Math.min(2100, Math.round(year)));

  // Algorithme grégorien anonyme (Meeus/Jones/Butcher) pour le dimanche de Pâques
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = mars, 4 = avril
  const day = ((h + l - 7 * m + 114) % 31) + 1;

  const easterUtc = Date.UTC(y, month - 1, day);
  const addDaysIso = (days: number) => new Date(easterUtc + days * 86_400_000).toISOString().slice(0, 10);

  return [
    { date: `${y}-01-01`, name: 'Jour de l’an' },
    { date: addDaysIso(1), name: 'Lundi de Pâques' },
    { date: `${y}-05-01`, name: 'Fête du Travail' },
    { date: `${y}-05-08`, name: 'Victoire 1945' },
    { date: addDaysIso(39), name: 'Ascension' },
    { date: addDaysIso(50), name: 'Lundi de Pentecôte' },
    { date: `${y}-07-14`, name: 'Fête nationale' },
    { date: `${y}-08-15`, name: 'Assomption' },
    { date: `${y}-11-01`, name: 'Toussaint' },
    { date: `${y}-11-11`, name: 'Armistice 1918' },
    { date: `${y}-12-25`, name: 'Noël' }
  ];
}
