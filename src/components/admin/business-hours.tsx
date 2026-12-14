'use client';

/**
 * Horaires d'ouverture & Réactions du chat :
 * - Statut en direct (ouvert / occupé / fermé) dans le fuseau configuré
 * - Créneaux hebdomadaires avec préréglages rapides
 * - Réactions exactes du chat selon les 3 états (ouvert, occupé, fermé) avec
 *   aperçu interactif en temps réel et variables dynamiques
 * - Jours fériés avec import automatique des 11 jours fériés légaux français
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, Field, FormNotice, SaveButton, SectionHeader, SkeletonCard, inputCls } from './parts';
import { cn } from '@/lib/utils';
import { Badge, Button, IconButton } from '@/components/ui';
import { Icon, type IconName } from '@/components/icons';
import {
  DEFAULT_HOURS_BEHAVIOR,
  getFrenchPublicHolidays,
  interpolateHoursMessage,
  normalizeHoursBehavior,
  type AvailabilityState,
  type BusyMode,
  type HoursBehaviorConfig,
  type OfflineMode
} from '@/lib/hours-behavior';

type Weekly = Record<string, [string, string][]>;

interface LiveStatus {
  open: boolean;
  state: AvailabilityState;
  availableAgentsCount: number;
  waitPhrase: string;
  nextOpening: { dayLabel: string; time: string } | null;
}

const DAYS = [
  ['monday', 'Lundi'],
  ['tuesday', 'Mardi'],
  ['wednesday', 'Mercredi'],
  ['thursday', 'Jeudi'],
  ['friday', 'Vendredi'],
  ['saturday', 'Samedi'],
  ['sunday', 'Dimanche']
] as const;

const TIMEZONES = [
  'Europe/Paris',
  'Europe/Brussels',
  'Europe/London',
  'Europe/Lisbon',
  'Europe/Madrid',
  'Europe/Zurich',
  'Africa/Casablanca',
  'America/Montreal',
  'America/New_York',
  'UTC'
];

const SCHEDULE_PRESETS: Array<{ id: string; label: string; weekly: Weekly }> = [
  {
    id: 'std',
    label: 'Lun–Ven 9h–18h',
    weekly: {
      monday: [['09:00', '18:00']],
      tuesday: [['09:00', '18:00']],
      wednesday: [['09:00', '18:00']],
      thursday: [['09:00', '18:00']],
      friday: [['09:00', '18:00']],
      saturday: [],
      sunday: []
    }
  },
  {
    id: 'split',
    label: 'Lun–Ven 9h–12h / 14h–18h',
    weekly: {
      monday: [['09:00', '12:00'], ['14:00', '18:00']],
      tuesday: [['09:00', '12:00'], ['14:00', '18:00']],
      wednesday: [['09:00', '12:00'], ['14:00', '18:00']],
      thursday: [['09:00', '12:00'], ['14:00', '18:00']],
      friday: [['09:00', '12:00'], ['14:00', '18:00']],
      saturday: [],
      sunday: []
    }
  },
  {
    id: 'sat',
    label: 'Lun–Sam 9h–19h',
    weekly: {
      monday: [['09:00', '19:00']],
      tuesday: [['09:00', '19:00']],
      wednesday: [['09:00', '19:00']],
      thursday: [['09:00', '19:00']],
      friday: [['09:00', '19:00']],
      saturday: [['09:00', '19:00']],
      sunday: []
    }
  },
  {
    id: '247',
    label: '24h/24 – 7j/7',
    weekly: {
      monday: [['00:00', '23:59']],
      tuesday: [['00:00', '23:59']],
      wednesday: [['00:00', '23:59']],
      thursday: [['00:00', '23:59']],
      friday: [['00:00', '23:59']],
      saturday: [['00:00', '23:59']],
      sunday: [['00:00', '23:59']]
    }
  }
];

const OFFLINE_STRATEGIES: Array<{
  id: OfflineMode;
  title: string;
  badge?: string;
  icon: IconName;
  desc: string;
}> = [
  {
    id: 'bot_and_queue',
    title: 'Bot IA + file d’attente',
    badge: 'Recommandé',
    icon: 'bot',
    desc: 'L’assistant répond en continu ; si un transfert est demandé, la conversation passe en file avec l’heure de réouverture.'
  },
  {
    id: 'capture_email',
    title: 'Collecte e-mail + ticket',
    icon: 'mail',
    desc: 'Affiche l’horaire de retour et demande l’e-mail du visiteur afin que l’équipe réponde dès son arrivée.'
  },
  {
    id: 'bot_only',
    title: 'Assistant IA uniquement',
    icon: 'sparkles',
    desc: 'Le bot répond au mieux sans créer de file d’attente ni solliciter les conseillers hors horaires.'
  },
  {
    id: 'pause_chat',
    title: 'Mettre le chat en pause',
    icon: 'pause',
    desc: 'Désactive l’envoi de nouveaux messages hors horaires et affiche le bandeau de réouverture.'
  }
];

const BUSY_STRATEGIES: Array<{ id: BusyMode; title: string; badge?: string; desc: string }> = [
  {
    id: 'queue_with_eta',
    title: 'Mettre en file prioritaire',
    badge: 'Recommandé',
    desc: 'Envoie le message d’attente et place la conversation en file pour le prochain conseiller disponible.'
  },
  {
    id: 'bot_continue',
    title: 'Continuer avec le bot IA',
    desc: 'Informe le visiteur que l’équipe est occupée tout en gardant la conversation gérée par le bot.'
  }
];

export function BusinessHoursForm() {
  const [loading, setLoading] = useState(true);
  const [timezone, setTimezone] = useState('Europe/Paris');
  const [weekly, setWeekly] = useState<Weekly>({});
  const [holidays, setHolidays] = useState<{ date: string; name: string }[]>([]);
  const [behavior, setBehavior] = useState<HoursBehaviorConfig>(DEFAULT_HOURS_BEHAVIOR);
  const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
  const [scenario, setScenario] = useState<AvailabilityState>('open');
  const [localClock, setLocalClock] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [hDate, setHDate] = useState('');
  const [hName, setHName] = useState('');
  const [holidayYear, setHolidayYear] = useState<number>(2026);

  const openMsgRef = useRef<HTMLTextAreaElement | null>(null);
  const busyMsgRef = useRef<HTMLTextAreaElement | null>(null);
  const offlineMsgRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    fetch('/api/admin/business-hours', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .then((j) => {
        setTimezone(j.hours?.timezone || 'Europe/Paris');
        setWeekly((j.hours?.weekly as Weekly) ?? {});
        setHolidays((j.hours?.holidays as { date: string; name: string }[]) ?? []);
        setBehavior(normalizeHoursBehavior(j.behavior));
        if (j.liveStatus) setLiveStatus(j.liveStatus);
      })
      .catch(() => setNotice({ kind: 'error', text: 'Impossible de charger les horaires.' }))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setHolidayYear((prev) => (prev === 2026 ? now.getFullYear() : prev));
      try {
        setLocalClock(
          new Intl.DateTimeFormat('fr-FR', {
            timeZone: timezone,
            weekday: 'long',
            hour: '2-digit',
            minute: '2-digit'
          }).format(now)
        );
      } catch {
        setLocalClock('');
      }
    };
    updateClock();
    const timer = setInterval(updateClock, 30_000);
    return () => clearInterval(timer);
  }, [timezone]);

  function setSlots(day: string, slots: [string, string][]) {
    setWeekly((w) => ({ ...w, [day]: slots }));
  }

  function applyMondayToWeekdays() {
    const monSlots = weekly.monday ?? [];
    setWeekly((w) => ({
      ...w,
      tuesday: monSlots.map((s) => [...s] as [string, string]),
      wednesday: monSlots.map((s) => [...s] as [string, string]),
      thursday: monSlots.map((s) => [...s] as [string, string]),
      friday: monSlots.map((s) => [...s] as [string, string])
    }));
  }

  function addHoliday() {
    if (!hDate) return;
    setHolidays((list) =>
      [...list.filter((h) => h.date !== hDate), { date: hDate, name: hName.trim() || 'Jour férié' }].sort((a, b) =>
        a.date.localeCompare(b.date)
      )
    );
    setHDate('');
    setHName('');
  }

  function importFrenchHolidays() {
    const fr = getFrenchPublicHolidays(holidayYear);
    setHolidays((prev) => {
      const map = new Map<string, string>();
      for (const h of prev) map.set(h.date, h.name);
      for (const h of fr) if (!map.has(h.date)) map.set(h.date, h.name);
      return Array.from(map.entries())
        .map(([date, name]) => ({ date, name }))
        .sort((a, b) => a.date.localeCompare(b.date));
    });
  }

  function insertToken(
    field: 'open_transfer_message' | 'busy_transfer_message' | 'offline_transfer_message',
    token: string,
    ref: React.RefObject<HTMLTextAreaElement | null>
  ) {
    const el = ref.current;
    const current = behavior[field];
    if (!el) {
      setBehavior((b) => ({ ...b, [field]: `${current}${current && !current.endsWith(' ') ? ' ' : ''}${token}` }));
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${token}${current.slice(end)}`;
    setBehavior((b) => ({ ...b, [field]: next }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  const previewData = useMemo(() => {
    const sampleWait = liveStatus?.waitPhrase || 'L’équipe sera de retour lundi à 09:00.';
    const nextDay = liveStatus?.nextOpening?.dayLabel || 'lundi';
    const nextTime = liveStatus?.nextOpening?.time || '09:00';
    const vars = {
      waitPhrase: sampleWait,
      expectedReplyTime: behavior.expected_reply_time || 'moins de 5 min',
      nextDay,
      nextTime
    };

    if (scenario === 'open') {
      return {
        headerSub: `Répond en ${vars.expectedReplyTime}`,
        banner: '',
        bubble: interpolateHoursMessage(behavior.open_transfer_message, vars),
        queueLabel: 'Assignée automatiquement / file active · Équipe notifiée'
      };
    }
    if (scenario === 'busy') {
      return {
        headerSub: 'Conseillers occupés · Bot disponible',
        banner: '',
        bubble: interpolateHoursMessage(behavior.busy_transfer_message, vars),
        queueLabel:
          behavior.busy_mode === 'bot_continue'
            ? 'Le bot poursuit l’échange sans attente bloquante'
            : 'Conversation placée en file d’attente prioritaire'
      };
    }
    return {
      headerSub: behavior.show_next_opening_in_widget ? sampleWait : 'Équipe actuellement fermée',
      banner: interpolateHoursMessage(behavior.offline_banner_message, vars),
      bubble:
        behavior.offline_mode === 'pause_chat'
          ? 'Saisie de nouveaux messages désactivée (mode pause hors horaires).'
          : interpolateHoursMessage(behavior.offline_transfer_message, vars),
      queueLabel:
        behavior.offline_mode === 'bot_only'
          ? 'Bot uniquement · aucune alerte équipe'
          : behavior.offline_mode === 'pause_chat'
            ? 'Chat en pause jusqu’à la prochaine ouverture'
            : behavior.notify_agents_offline
              ? 'File d’attente ouverte · équipe notifiée'
              : 'File d’attente silencieuse · reprise à la réouverture'
    };
  }, [behavior, liveStatus, scenario]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/business-hours', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timezone, weekly, holidays, behavior })
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      if (j.behavior) setBehavior(normalizeHoursBehavior(j.behavior));
      if (j.liveStatus) setLiveStatus(j.liveStatus);
      setNotice({ kind: 'ok', text: 'Horaires et réactions du chat enregistrés.' });
    } else {
      setNotice({ kind: 'error', text: j.error ?? 'La sauvegarde a échoué.' });
    }
    setBusy(false);
  }

  if (loading) {
    return (
      <div className="space-y-5 animate-fade-in">
        <SectionHeader
          title="Horaires d’ouverture & Réactions"
          description="Définissez vos plages d’ouverture et la façon dont le chat réagit selon la disponibilité de l’équipe."
        />
        <SkeletonCard rows={2} />
        <SkeletonCard rows={7} />
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5 animate-fade-in">
      <SectionHeader
        title="Horaires d’ouverture & Réactions"
        description="Définissez vos plages d’ouverture et la façon dont le chat réagit selon la disponibilité de l’équipe."
      />

      {/* ── Bandeau état temps réel ────────────────────────────────────────── */}
      <Card className="flex flex-wrap items-center justify-between gap-4 bg-white">
        <div className="flex items-center gap-3">
          <span
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
              liveStatus?.state === 'open'
                ? 'bg-lagoon-50 text-lagoon-600'
                : liveStatus?.state === 'busy'
                  ? 'bg-sun-50 text-sun-700'
                  : 'bg-mist-100 text-ink-600'
            )}
          >
            <Icon name={liveStatus?.state === 'offline' ? 'moon' : 'clock'} className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-ink">Statut actuel du support</span>
              {liveStatus?.state === 'open' ? (
                <Badge tone="success">
                  Ouvert · {liveStatus.availableAgentsCount} conseiller{liveStatus.availableAgentsCount > 1 ? 's' : ''} en ligne
                </Badge>
              ) : liveStatus?.state === 'busy' ? (
                <Badge tone="warning">Plage ouverte · aucun conseiller en ligne</Badge>
              ) : (
                <Badge tone="neutral">Fermé · hors horaires</Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-ink-500">
              {localClock ? <span className="capitalize">{localClock}</span> : timezone} ({timezone})
              {liveStatus?.state === 'offline' && liveStatus.waitPhrase ? ` · ${liveStatus.waitPhrase}` : ''}
            </p>
          </div>
        </div>
        <Button type="button" size="sm" onClick={() => setScenario(liveStatus?.state ?? 'open')}>
          <Icon name="eye" className="h-3.5 w-3.5" />
          Tester la réaction actuelle
        </Button>
      </Card>

      {/* ── Réactions du chat selon les horaires + Aperçu en direct ────────── */}
      <Card className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Réactions du chat selon les horaires</h2>
            <p className="mt-0.5 text-xs text-ink-500">
              Configurez exactement ce que voit le visiteur et ce que le chat répond lorsqu’il passe la main à un agent.
            </p>
          </div>
          <div className="grid w-full grid-cols-1 gap-1 rounded-xl border border-mist-200 bg-mist-50 p-1 sm:inline-flex sm:w-auto sm:flex-wrap">
            {[
              { id: 'open' as const, label: 'Pendant les horaires', icon: 'check' as const },
              { id: 'busy' as const, label: 'Équipe occupée', icon: 'team' as const },
              { id: 'offline' as const, label: 'Hors horaires & fériés', icon: 'moon' as const }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScenario(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  scenario === tab.id ? 'bg-white text-ink shadow-card' : 'text-ink-500 hover:text-ink'
                )}
              >
                <Icon name={tab.icon} className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-[1.25fr_0.95fr]">
          {/* Colonne gauche : règles et messages du scénario */}
          <div className="space-y-4">
            {scenario === 'open' && (
              <>
                <Field
                  label="Délai de réponse habituel affiché au visiteur"
                  hint="Visible dans l’en-tête du widget pendant les heures d’ouverture (ex. moins de 5 min, ~15 min)."
                >
                  <input
                    className={inputCls}
                    value={behavior.expected_reply_time}
                    maxLength={60}
                    onChange={(e) => setBehavior((b) => ({ ...b, expected_reply_time: e.target.value }))}
                    placeholder="moins de 5 min"
                  />
                </Field>

                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="open-transfer-msg" className="text-xs font-semibold text-ink">
                      Message envoyé lors du transfert à un conseiller
                    </label>
                    <button
                      type="button"
                      onClick={() => insertToken('open_transfer_message', '{{delai}}', openMsgRef)}
                      className="rounded-md border border-mist-300 bg-mist-50 px-2 py-0.5 text-[11px] font-medium text-ink-700 hover:bg-mist-100"
                    >
                      + Insérer {'{{delai}}'}
                    </button>
                  </div>
                  <textarea
                    id="open-transfer-msg"
                    ref={openMsgRef}
                    rows={3}
                    maxLength={500}
                    value={behavior.open_transfer_message}
                    onChange={(e) => setBehavior((b) => ({ ...b, open_transfer_message: e.target.value }))}
                    className={cn(inputCls, 'h-auto py-2 leading-relaxed')}
                  />
                  <p className="mt-1 text-[11px] text-ink-500">
                    Affiché automatiquement quand un visiteur clique sur « Parler à un conseiller » ou quand le bot escalade la demande.
                  </p>
                </div>
              </>
            )}

            {scenario === 'busy' && (
              <>
                <div>
                  <p className="mb-2 text-xs font-semibold text-ink">
                    Si nous sommes en horaires d’ouverture mais qu’aucun conseiller n’est disponible
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {BUSY_STRATEGIES.map((st) => {
                      const active = behavior.busy_mode === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setBehavior((b) => ({ ...b, busy_mode: st.id }))}
                          className={cn(
                            'rounded-xl border p-3 text-left transition',
                            active
                              ? 'border-lagoon-600 bg-lagoon-50 ring-2 ring-lagoon-500/20'
                              : 'border-mist-200 bg-white hover:border-mist-300 hover:bg-mist-50'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-ink">{st.title}</span>
                            {st.badge && <Badge tone="success">{st.badge}</Badge>}
                          </div>
                          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-500">{st.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="busy-transfer-msg" className="text-xs font-semibold text-ink">
                      Message envoyé si tous les conseillers sont occupés / absents
                    </label>
                    <button
                      type="button"
                      onClick={() => insertToken('busy_transfer_message', '{{delai}}', busyMsgRef)}
                      className="rounded-md border border-mist-300 bg-mist-50 px-2 py-0.5 text-[11px] font-medium text-ink-700 hover:bg-mist-100"
                    >
                      + Insérer {'{{delai}}'}
                    </button>
                  </div>
                  <textarea
                    id="busy-transfer-msg"
                    ref={busyMsgRef}
                    rows={3}
                    maxLength={500}
                    value={behavior.busy_transfer_message}
                    onChange={(e) => setBehavior((b) => ({ ...b, busy_transfer_message: e.target.value }))}
                    className={cn(inputCls, 'h-auto py-2 leading-relaxed')}
                  />
                </div>
              </>
            )}

            {scenario === 'offline' && (
              <>
                <div>
                  <p className="mb-2 text-xs font-semibold text-ink">Stratégie hors horaires & jours fériés</p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {OFFLINE_STRATEGIES.map((st) => {
                      const active = behavior.offline_mode === st.id;
                      return (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => setBehavior((b) => ({ ...b, offline_mode: st.id }))}
                          className={cn(
                            'rounded-xl border p-3 text-left transition',
                            active
                              ? 'border-lagoon-600 bg-lagoon-50 ring-2 ring-lagoon-500/20'
                              : 'border-mist-200 bg-white hover:border-mist-300 hover:bg-mist-50'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                              <Icon name={st.icon} className="h-3.5 w-3.5 text-lagoon-600" />
                              <span>{st.title}</span>
                            </span>
                            {st.badge && <Badge tone="success">{st.badge}</Badge>}
                          </div>
                          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-500">{st.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="offline-transfer-msg" className="text-xs font-semibold text-ink">
                      Message lors d’un transfert hors horaires
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {['{{reouverture}}', '{{jour}}', '{{heure}}'].map((tok) => (
                        <button
                          key={tok}
                          type="button"
                          onClick={() => insertToken('offline_transfer_message', tok, offlineMsgRef)}
                          className="rounded-md border border-mist-300 bg-mist-50 px-2 py-0.5 text-[11px] font-medium text-ink-700 hover:bg-mist-100"
                        >
                          + {tok}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    id="offline-transfer-msg"
                    ref={offlineMsgRef}
                    rows={3}
                    maxLength={500}
                    value={behavior.offline_transfer_message}
                    onChange={(e) => setBehavior((b) => ({ ...b, offline_transfer_message: e.target.value }))}
                    className={cn(inputCls, 'h-auto py-2 leading-relaxed')}
                  />
                </div>

                <Field
                  label="Bandeau affiché en haut du widget quand l’équipe est fermée"
                  hint="Laissez vide pour masquer ce bandeau. Supporte {{reouverture}}, {{jour}}, {{heure}}."
                >
                  <input
                    className={inputCls}
                    maxLength={180}
                    value={behavior.offline_banner_message}
                    onChange={(e) => setBehavior((b) => ({ ...b, offline_banner_message: e.target.value }))}
                  />
                </Field>

                <div className="space-y-2 rounded-xl border border-mist-200 bg-mist-50/70 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Options automatiques</p>
                  <label className="flex items-start gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={behavior.collect_email_offline}
                      onChange={(e) => setBehavior((b) => ({ ...b, collect_email_offline: e.target.checked }))}
                      className="mt-0.5 h-4 w-4 rounded border-mist-300 accent-lagoon-600"
                    />
                    <span>Demander l’adresse e-mail au visiteur s’il écrit hors horaires</span>
                  </label>
                  <label className="flex items-start gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={behavior.show_next_opening_in_widget}
                      onChange={(e) => setBehavior((b) => ({ ...b, show_next_opening_in_widget: e.target.checked }))}
                      className="mt-0.5 h-4 w-4 rounded border-mist-300 accent-lagoon-600"
                    />
                    <span>Afficher la prochaine heure de réouverture dans l’en-tête du chat</span>
                  </label>
                  <label className="flex items-start gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={behavior.hide_human_button_offline}
                      onChange={(e) => setBehavior((b) => ({ ...b, hide_human_button_offline: e.target.checked }))}
                      className="mt-0.5 h-4 w-4 rounded border-mist-300 accent-lagoon-600"
                    />
                    <span>Masquer le bouton « Parler à un conseiller » hors horaires d’ouverture</span>
                  </label>
                  <label className="flex items-start gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={behavior.notify_agents_offline}
                      onChange={(e) => setBehavior((b) => ({ ...b, notify_agents_offline: e.target.checked }))}
                      className="mt-0.5 h-4 w-4 rounded border-mist-300 accent-lagoon-600"
                    />
                    <span>Continuer d’envoyer les alertes équipe (Slack / push) même en dehors des horaires</span>
                  </label>
                </div>
              </>
            )}
          </div>

          {/* Colonne droite : Aperçu en direct du widget visiteur */}
          <div className="flex flex-col justify-between rounded-2xl border border-mist-200 bg-mist-50 p-4">
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-500">
                  <Icon name="message" className="h-3.5 w-3.5 text-lagoon-600" />
                  <span>Aperçu côté visiteur</span>
                </span>
                <Badge tone={scenario === 'open' ? 'success' : scenario === 'busy' ? 'warning' : 'neutral'}>
                  {scenario === 'open' ? 'Ouvert' : scenario === 'busy' ? 'Occupé' : 'Fermé'}
                </Badge>
              </div>

              <div className="overflow-hidden rounded-2xl border border-mist-200 bg-white shadow-card">
                <div className="flex items-center gap-2.5 bg-ink-900 px-3.5 py-2.5 text-white">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-lagoon-600 text-xs font-bold">
                    L
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold">Assistant Luminae</p>
                    <p className="truncate text-[10px] text-white/80">{previewData.headerSub}</p>
                  </div>
                </div>

                {previewData.banner && (
                  <div className="flex items-center gap-1.5 border-b border-mist-200 bg-mist-50 px-3 py-1.5 text-[11px] font-medium text-ink-600">
                    <Icon name="clock" className="h-3 w-3 shrink-0 text-ink-500" />
                    <span className="truncate">{previewData.banner}</span>
                  </div>
                )}

                <div className="space-y-2.5 p-3">
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-lagoon-600 px-3 py-2 text-xs text-white">
                      Puis-je parler à un conseiller ?
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-mist-200 bg-mist-50 px-3 py-2 text-xs leading-relaxed text-ink">
                      {previewData.bubble || '—'}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-2 rounded-xl border border-mist-200 bg-white px-3 py-2 text-[11px] text-ink-600">
              <Icon name="routing" className="h-3.5 w-3.5 shrink-0 text-lagoon-600" />
              <span>{previewData.queueLabel}</span>
            </div>
          </div>
        </div>
      </Card>

      {/* ── Fuseau horaire & Créneaux hebdomadaires ────────────────────────── */}
      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <Card>
          <Field label="Fuseau horaire" hint="Format IANA, ex. Europe/Paris.">
            <input className={inputCls} list="tz-list" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
            <datalist id="tz-list">
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz} />
              ))}
            </datalist>
          </Field>
          <div className="mt-4 space-y-1.5">
            <p className="text-[11px] font-semibold text-ink-500">Préréglages rapides</p>
            <div className="flex flex-wrap gap-1.5">
              {SCHEDULE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setWeekly(p.weekly)}
                  className="rounded-lg border border-mist-200 bg-mist-50 px-2.5 py-1 text-[11px] font-medium text-ink-700 transition hover:border-lagoon-300 hover:bg-lagoon-50 hover:text-lagoon-700"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </Card>

        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink">Créneaux hebdomadaires</h2>
            <Button type="button" size="sm" onClick={applyMondayToWeekdays}>
              <Icon name="copy" className="h-3.5 w-3.5" />
              Appliquer Lundi à Lun–Ven
            </Button>
          </div>
          <div className="space-y-3">
            {DAYS.map(([key, label]) => {
              const slots = weekly[key] ?? [];
              const open = slots.length > 0;
              return (
                <div key={key} className="flex flex-wrap items-center gap-2 border-b border-mist-300/60 pb-3 last:border-0 last:pb-0">
                  <label className="flex w-28 items-center gap-2 text-ui">
                    <input
                      type="checkbox"
                      checked={open}
                      onChange={(e) => setSlots(key, e.target.checked ? [['09:00', '18:00']] : [])}
                      className="h-4 w-4 accent-lagoon-600"
                    />
                    <span className={cn(open ? 'font-medium text-ink' : 'text-ink-500')}>{label}</span>
                  </label>
                  {open ? (
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      {slots.map(([start, end], i) => (
                        <div key={i} className="flex items-center gap-1">
                          <input
                            type="time"
                            value={start}
                            onChange={(e) => setSlots(key, slots.map((s, j) => (j === i ? [e.target.value, s[1]] : s)))}
                            className="rounded-lg border border-mist-300 bg-white px-2 py-1.5 text-ui text-ink outline-none transition-colors hover:border-mist-400 focus:border-lagoon-500"
                          />
                          <span className="text-ink-500">–</span>
                          <input
                            type="time"
                            value={end}
                            onChange={(e) => setSlots(key, slots.map((s, j) => (j === i ? [s[0], e.target.value] : s)))}
                            className="rounded-lg border border-mist-300 bg-white px-2 py-1.5 text-ui text-ink outline-none transition-colors hover:border-mist-400 focus:border-lagoon-500"
                          />
                          <IconButton
                            type="button"
                            onClick={() => setSlots(key, slots.filter((_, j) => j !== i))}
                            className="ml-1 hover:bg-coral-50 hover:text-coral-600"
                            title="Retirer ce créneau"
                            aria-label="Retirer ce créneau"
                            label="Retirer ce créneau"
                          >
                            <Icon name="close" className="h-3.5 w-3.5" />
                          </IconButton>
                        </div>
                      ))}
                      <Button type="button" size="sm" onClick={() => setSlots(key, [...slots, ['14:00', '18:00']])}>
                        <Icon name="plus" className="h-3.5 w-3.5" />
                        Créneau
                      </Button>
                    </div>
                  ) : (
                    <span className="text-xs text-ink-400">Fermé toute la journée</span>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {/* ── Jours fériés & Fermetures exceptionnelles ──────────────────────── */}
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink">Jours fériés &amp; fermetures exceptionnelles</h2>
            <p className="text-xs text-ink-500">
              Les conversations reçues à ces dates déclenchent automatiquement le scénario « Hors horaires ».
            </p>
          </div>
          <Button type="button" size="sm" onClick={importFrenchHolidays}>
            <Icon name="calendar" className="h-3.5 w-3.5" />
            Importer les jours fériés FR ({holidayYear})
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Date">
            <input type="date" className={inputCls} value={hDate} onChange={(e) => setHDate(e.target.value)} />
          </Field>
          <Field label="Nom (optionnel)">
            <input className={inputCls} value={hName} onChange={(e) => setHName(e.target.value)} placeholder="Noël" />
          </Field>
          <Button type="button" onClick={addHoliday} disabled={!hDate} className="shrink-0">
            <Icon name="plus" className="h-3.5 w-3.5" />
            Ajouter
          </Button>
        </div>
        {holidays.length > 0 && (
          <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {holidays.map((h) => (
              <li
                key={h.date}
                className="flex items-center justify-between rounded-lg border border-mist-200 bg-mist-50 px-3 py-2 text-ui"
              >
                <span className="min-w-0 truncate">
                  <span className="font-mono text-xs font-semibold text-ink">{h.date}</span>
                  <span className="ml-2 text-xs text-ink-600">{h.name}</span>
                </span>
                <IconButton
                  type="button"
                  onClick={() => setHolidays((list) => list.filter((x) => x.date !== h.date))}
                  className="ml-2 shrink-0 hover:bg-coral-50 hover:text-coral-600"
                  title="Retirer"
                  aria-label="Retirer ce jour férié"
                  label="Retirer ce jour férié"
                >
                  <Icon name="close" className="h-3.5 w-3.5" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="flex items-center gap-3">
        <SaveButton busy={busy} label="Enregistrer horaires et réactions" />
        <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />
      </div>
    </form>
  );
}
