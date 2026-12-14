'use client';

/**
 * Sélecteur de mise en pause (Snooze) d'une conversation :
 * - Raccourcis rapides (+1h, +3h, Demain 9h, Lundi 9h)
 * - Sélection libre d'une date (jour) et d'une heure de retour dans « À traiter »
 * - Bouton de reprise immédiate si déjà en pause.
 */

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';

function toLocalDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toLocalTimeInput(d: Date): string {
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

function defaultTomorrow9(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d;
}

function nextMonday9(): Date {
  const d = new Date();
  const day = d.getDay();
  const addDays = day === 0 ? 1 : 8 - day;
  d.setDate(d.getDate() + addDays);
  d.setHours(9, 0, 0, 0);
  return d;
}

export function SnoozePopover({
  snoozedUntil,
  busy = false,
  compact = false,
  onSnooze
}: {
  snoozedUntil?: string | null;
  busy?: boolean;
  compact?: boolean;
  onSnooze: (isoOrNull: string | null) => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [dateStr, setDateStr] = useState(() => toLocalDateInput(defaultTomorrow9()));
  const [timeStr, setTimeStr] = useState('09:00');
  const [err, setErr] = useState<string | null>(null);

  const isSnoozed = Boolean(snoozedUntil && new Date(snoozedUntil).getTime() > Date.now());

  useEffect(() => {
    if (!open) return;
    setErr(null);
    if (isSnoozed && snoozedUntil) {
      const existing = new Date(snoozedUntil);
      setDateStr(toLocalDateInput(existing));
      setTimeStr(toLocalTimeInput(existing));
    } else {
      const def = defaultTomorrow9();
      setDateStr(toLocalDateInput(def));
      setTimeStr('09:00');
    }
  }, [open, isSnoozed, snoozedUntil]);

  async function applyDate(target: Date | null) {
    setErr(null);
    if (target && target.getTime() <= Date.now()) {
      setErr('Choisissez une date et une heure dans le futur.');
      return;
    }
    await onSnooze(target ? target.toISOString() : null);
    setOpen(false);
  }

  async function submitCustom(e: React.FormEvent) {
    e.preventDefault();
    if (!dateStr || !timeStr) {
      setErr('Renseignez le jour et l’heure de retour.');
      return;
    }
    const parsed = new Date(`${dateStr}T${timeStr}`);
    if (Number.isNaN(parsed.getTime())) {
      setErr('Date ou heure invalide.');
      return;
    }
    await applyDate(parsed);
  }

  const shortResumeLabel =
    isSnoozed && snoozedUntil
      ? new Date(snoozedUntil).toLocaleString('fr-FR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit'
        })
      : '';

  return (
    <div className="relative">
      <button
        type="button"
        disabled={busy}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title={
          isSnoozed
            ? `Conversation en pause jusqu’au ${shortResumeLabel} — cliquer pour modifier`
            : 'Mettre la conversation en pause et programmer son retour dans « À traiter »'
        }
        className={cn(
          'flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium shadow-card transition-colors disabled:opacity-50',
          isSnoozed
            ? 'border-sun-300 bg-sun-50 text-sun-700 hover:bg-sun-100'
            : 'border-mist-300 bg-white text-ink-700 hover:border-mist-400 hover:bg-mist-50'
        )}
      >
        <Icon name="pause" className="h-3.5 w-3.5 shrink-0" />
        <span className={compact ? 'hidden 2xl:inline' : 'hidden xl:inline'}>
          {isSnoozed ? `Pause · ${shortResumeLabel}` : 'Pause'}
        </span>
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-ink-950/35 backdrop-blur-[2px] sm:bg-ink-950/15 sm:backdrop-blur-none"
            onClick={() => setOpen(false)}
            aria-hidden
          />
          <div
            role="dialog"
            aria-label="Programmer la mise en pause"
            className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+3.75rem)] z-50 max-h-[75dvh] overflow-y-auto animate-pop-in rounded-2xl border border-mist-300 bg-white p-3.5 shadow-panel ring-1 ring-ink/10 sm:absolute sm:inset-x-auto sm:right-0 sm:top-10 sm:max-h-none sm:w-72"
          >
            <div className="flex items-center justify-between gap-2 pb-2">
              <div className="flex items-center gap-1.5">
                <Icon name="pause" className="h-3.5 w-3.5 text-sun-600" />
                <p className="text-xs font-bold text-ink">Mettre en pause</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Fermer"
                className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 hover:bg-mist-100 hover:text-ink"
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-[11px] leading-snug text-ink-500">
              Sort du fil « À traiter » jusqu’à l’échéance choisie ou dès qu’un nouveau message arrive.
            </p>

            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyDate(new Date(Date.now() + 3600 * 1000))}
                className="rounded-lg border border-mist-200 bg-mist-50 px-2.5 py-1.5 text-left text-2xs font-medium text-ink-700 hover:bg-mist-100"
              >
                Dans 1 heure
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyDate(new Date(Date.now() + 3 * 3600 * 1000))}
                className="rounded-lg border border-mist-200 bg-mist-50 px-2.5 py-1.5 text-left text-2xs font-medium text-ink-700 hover:bg-mist-100"
              >
                Dans 3 heures
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyDate(defaultTomorrow9())}
                className="rounded-lg border border-mist-200 bg-mist-50 px-2.5 py-1.5 text-left text-2xs font-medium text-ink-700 hover:bg-mist-100"
              >
                Demain · 09h00
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyDate(nextMonday9())}
                className="rounded-lg border border-mist-200 bg-mist-50 px-2.5 py-1.5 text-left text-2xs font-medium text-ink-700 hover:bg-mist-100"
              >
                Lundi · 09h00
              </button>
            </div>

            <form onSubmit={submitCustom} className="mt-3 space-y-2 border-t border-mist-200 pt-2.5">
              <p className="text-[11px] font-semibold text-ink-600">Choisir un jour et une heure exacte</p>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="date"
                  required
                  min={toLocalDateInput(new Date())}
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                  aria-label="Jour de retour"
                  className="h-8 rounded-lg border border-mist-300 bg-white px-2 text-2xs text-ink outline-none focus:border-lagoon-500"
                />
                <input
                  type="time"
                  required
                  value={timeStr}
                  onChange={(e) => setTimeStr(e.target.value)}
                  aria-label="Heure de retour"
                  className="h-8 rounded-lg border border-mist-300 bg-white px-2 text-2xs text-ink outline-none focus:border-lagoon-500"
                />
              </div>
              {err && <p className="text-[11px] font-medium text-coral-600">{err}</p>}
              <button
                type="submit"
                disabled={busy}
                className="btn-moment btn-moment-primary flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-semibold disabled:opacity-50"
              >
                <Icon name="clock" className="h-3.5 w-3.5" />
                <span>Mettre en pause</span>
              </button>
            </form>

            {isSnoozed && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void applyDate(null)}
                className="mt-2 flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border border-sun-300 bg-sun-50 text-2xs font-semibold text-sun-700 hover:bg-sun-100"
              >
                <Icon name="play" className="h-3 w-3" />
                <span>Reprendre maintenant</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
