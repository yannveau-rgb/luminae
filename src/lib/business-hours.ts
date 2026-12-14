import type { AgentAbsence, BusinessHours } from './types';
import { supabaseAdmin } from './supabase/admin';
import {
  normalizeHoursBehavior,
  type AvailabilityState,
  type HoursBehaviorConfig
} from './hours-behavior';

/**
 * Horaires d'ouverture, disponibilités & réactions associées.
 * Calculs dans le fuseau horaire configuré, via Intl (pas de dépendance).
 */

const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
const DAY_LABELS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'] as const;

interface ZonedParts {
  weekdayIndex: number;
  minutes: number;
  dateStr: string; // YYYY-MM-DD
}

/** Décompose l'instant présent dans un fuseau horaire IANA. */
export function zonedParts(timeZone: string, date: Date = new Date()): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekdayMap: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6
  };
  const hour = parseInt(get('hour'), 10) % 24;
  return {
    weekdayIndex: weekdayMap[get('weekday')] ?? 0,
    minutes: hour * 60 + parseInt(get('minute'), 10),
    dateStr: `${get('year')}-${get('month')}-${get('day')}`
  };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((v) => parseInt(v, 10));
  return (h || 0) * 60 + (m || 0);
}

/** L'équipe est-elle dans un créneau d'ouverture (hors jours fériés) ? */
export function isOpenNow(hours: BusinessHours, date: Date = new Date()): boolean {
  const z = zonedParts(hours.timezone, date);
  const holiday = (hours.holidays || []).find((h) => h.date === z.dateStr);
  if (holiday) return false;
  const slots = hours.weekly?.[DAY_KEYS[z.weekdayIndex]] ?? [];
  return slots.some(([start, end]) => z.minutes >= toMinutes(start) && z.minutes < toMinutes(end));
}

/** Prochaine ouverture sous 14 jours : { dayLabel, time } ou null. */
export function nextOpening(hours: BusinessHours): { dayLabel: string; time: string } | null {
  const now = Date.now();
  for (let i = 0; i < 14; i++) {
    const date = new Date(now + i * 86400000);
    const z = zonedParts(hours.timezone, date);
    const isHoliday = (hours.holidays || []).some((h) => h.date === z.dateStr);
    if (isHoliday) continue;
    const slots = hours.weekly?.[DAY_KEYS[z.weekdayIndex]] ?? [];
    for (const [start, end] of slots) {
      if (i === 0 && z.minutes >= toMinutes(end)) continue;
      if (i === 0 && z.minutes >= toMinutes(start) && z.minutes < toMinutes(end)) return null; // déjà ouvert
      const dayLabel = i === 0 ? 'aujourd’hui' : i === 1 ? 'demain' : DAY_LABELS_FR[z.weekdayIndex];
      return { dayLabel, time: start };
    }
  }
  return null;
}

/** Phrase d'attente humaine, adaptée aux horaires. */
export function offlineWaitPhrase(hours: BusinessHours): string {
  const next = nextOpening(hours);
  if (!next) return 'Nous vous répondrons dès que possible.';
  return `L’équipe sera de retour ${next.dayLabel} à ${next.time}.`;
}

export function isAgentAbsent(absences: AgentAbsence[], at: Date = new Date()): boolean {
  const t = at.getTime();
  return absences.some(
    (a) => new Date(a.starts_at).getTime() <= t && t < new Date(a.ends_at).getTime()
  );
}

/**
 * Un agent est « disponible » si :
 *  - il n'est pas en absence déclarée,
 *  - l'équipe (ou la marque) est dans ses horaires d'ouverture,
 *  - si `brandId` est fourni, l'agent a accès à cette marque (`admin`, `all`, ou `agent_brands`).
 */
export async function teamAvailability(brandId?: string): Promise<{
  open: boolean;
  state: AvailabilityState;
  availableAgents: string[];
  waitPhrase: string;
  nextOpening: { dayLabel: string; time: string } | null;
  behavior: HoursBehaviorConfig;
}> {
  const db = supabaseAdmin();
  const [{ data: hoursRow }, { data: brandRow }, { data: orgRow }, agentsRes, { data: absences }, { data: agentBrands }] =
    await Promise.all([
      db.from('business_hours').select('*').eq('id', 1).maybeSingle(),
      brandId ? db.from('brands').select('business_hours, timezone').eq('id', brandId).maybeSingle() : Promise.resolve({ data: null }),
      db.from('organizations').select('settings').order('created_at', { ascending: true }).limit(1).maybeSingle(),
      db.from('agents').select('id, role, is_online, brand_access_scope').in('role', ['admin', 'agent']),
      db.from('agent_absences').select('*'),
      brandId ? db.from('agent_brands').select('agent_id').eq('brand_id', brandId) : Promise.resolve({ data: [] })
    ]);

  let agents: Array<{ id: string; role?: string; is_online?: boolean | null; brand_access_scope?: string | null }> =
    (agentsRes.data as any) ?? [];
  if (agentsRes.error) {
    const fallback = await db.from('agents').select('id, role').in('role', ['admin', 'agent']);
    agents = (fallback.data as any) ?? [];
  }

  const brandHours = (brandRow as { business_hours?: BusinessHours | null; timezone?: string | null } | null)?.business_hours;
  const hours: BusinessHours = (brandHours && typeof brandHours === 'object' && brandHours.weekly)
    ? brandHours
    : ((hoursRow as unknown as BusinessHours | null) ?? {
        timezone: (brandRow as { timezone?: string | null } | null)?.timezone || 'Europe/Paris',
        weekly: {},
        holidays: []
      });

  const orgSettings =
    orgRow?.settings && typeof orgRow.settings === 'object' && !Array.isArray(orgRow.settings)
      ? (orgRow.settings as Record<string, unknown>)
      : {};
  const brandRawBehavior =
    brandHours && typeof brandHours === 'object' && !Array.isArray(brandHours)
      ? (brandHours as unknown as Record<string, unknown>).behavior
      : undefined;
  const behavior = normalizeHoursBehavior(brandRawBehavior ?? orgSettings.hours_behavior);

  const allowedSet = new Set((agentBrands ?? []).map((r: { agent_id: string }) => r.agent_id));
  const open = isOpenNow(hours);
  const agentAbsences = (absences ?? []) as AgentAbsence[];
  const availableAgents = open
    ? agents
        .filter((a) => a.is_online !== false)
        .filter((a) => {
          if (!brandId) return true;
          if (a.role === 'admin') return true;
          if ((a.brand_access_scope ?? 'all') !== 'restricted') return true;
          return allowedSet.has(a.id);
        })
        .map((a) => a.id as string)
        .filter((id) => !isAgentAbsent(agentAbsences.filter((ab) => ab.agent_id === id)))
    : [];

  const state: AvailabilityState = !open ? 'offline' : availableAgents.length > 0 ? 'open' : 'busy';

  return {
    open,
    state,
    availableAgents,
    waitPhrase: offlineWaitPhrase(hours),
    nextOpening: open ? null : nextOpening(hours),
    behavior
  };
}
