'use client';

/**
 * Boîte à outils Support dans le tiroir contexte conseiller :
 * - Référence ticket (#LUM-XXXX) + Priorité + Snooze (mise en attente)
 * - Tags (manuels + auto-tagging IA à la clôture)
 * - Notes permanentes sur la fiche client (multi-dossiers)
 * - Diagnostic technique 1-clic (erreurs console JS + requêtes HTTP 4xx/5xx)
 * - Envoi de transcription par e-mail & fusion de conversations
 */

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { computeSlaStatus, formatTicketRef, SUPPORT_TAG_PRESETS } from '@/lib/support-helpers';
import type { Conversation, ConversationPriority, Visitor } from '@/lib/types';

interface PastConversationSummary {
  id: string;
  status: string;
  created_at: string;
  summary: string | null;
}

export function SupportDrawerTools({
  conv,
  visitor,
  visitorHistory,
  section = 'all',
  onConversationUpdated,
  onVisitorNotesSaved,
  onMerged
}: {
  conv: Conversation;
  visitor: Visitor | null;
  visitorHistory: PastConversationSummary[];
  section?: 'all' | 'overview' | 'support';
  onConversationUpdated: (fresh: Conversation) => void;
  onVisitorNotesSaved: (notes: string | null) => void;
  onMerged: (targetId: string) => void;
}) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [notesDraft, setNotesDraft] = useState(visitor?.notes ?? '');
  const [notesDirty, setNotesDirty] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [copiedRef, setCopiedRef] = useState(false);
  const [quickAssistCode, setQuickAssistCode] = useState('');

  const ticketRef = formatTicketRef(conv.ticket_number, conv.id);
  const priority: ConversationPriority = conv.priority ?? 'normal';
  const tags = Array.isArray(conv.tags) ? conv.tags : [];
  const sla = computeSlaStatus(conv);
  const isSnoozed = Boolean(conv.snoozed_until && new Date(conv.snoozed_until).getTime() > Date.now());
  const diag = conv.diagnostic;

  async function patchConv(payload: Record<string, unknown>, label: string, successMsg?: string) {
    setBusyAction(label);
    setFeedback(null);
    try {
      const res = await fetch(`/api/agent/conversations/${conv.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(j.error ?? 'Action impossible.');
        return null;
      }
      if (j.conversation) onConversationUpdated(j.conversation);
      if (successMsg) setFeedback(successMsg);
      return j;
    } catch {
      setFeedback('Erreur réseau.');
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  async function requestMediaTest() {
    setBusyAction('media_test');
    setFeedback(null);
    try {
      const res = await fetch('/api/agent/media-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: conv.id, action: 'request_media_test' })
      });
      const j = await res.json().catch(() => ({}));
      setFeedback(res.ok ? 'Test Micro & Caméra ouvert chez le visiteur.' : j.error ?? 'Envoi impossible.');
    } catch {
      setFeedback('Erreur réseau.');
    } finally {
      setBusyAction(null);
    }
  }

  async function requestSpeedTest() {
    setBusyAction('speed_test');
    setFeedback(null);
    try {
      const res = await fetch('/api/agent/media-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: conv.id, action: 'request_speed_test' })
      });
      const j = await res.json().catch(() => ({}));
      setFeedback(res.ok ? 'Test de débit lancé dans la fenêtre du visiteur.' : j.error ?? 'Envoi impossible.');
    } catch {
      setFeedback('Erreur réseau.');
    } finally {
      setBusyAction(null);
    }
  }

  async function requestScreenshot() {
    setBusyAction('screenshot');
    setFeedback(null);
    try {
      const res = await fetch('/api/agent/media-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: conv.id, action: 'request_screenshot' })
      });
      const j = await res.json().catch(() => ({}));
      setFeedback(res.ok ? 'Demande de capture d’écran envoyée au visiteur.' : j.error ?? 'Envoi impossible.');
    } catch {
      setFeedback('Erreur réseau.');
    } finally {
      setBusyAction(null);
    }
  }

  async function sendQuickAssist(e: React.FormEvent) {
    e.preventDefault();
    const clean = quickAssistCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (clean.length < 6) {
      setFeedback('Saisissez un code à 6 caractères (généré par Assistance rapide Windows).');
      return;
    }
    setBusyAction('quick_assist');
    setFeedback(null);
    try {
      const res = await fetch('/api/agent/media-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: conv.id, action: 'send_quick_assist', code: clean })
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        setQuickAssistCode('');
        setFeedback(`Carte Assistance rapide (${clean}) envoyée au visiteur.`);
      } else {
        setFeedback(j.error ?? 'Envoi impossible.');
      }
    } catch {
      setFeedback('Erreur réseau.');
    } finally {
      setBusyAction(null);
    }
  }

  async function requestDiagnostic() {
    setBusyAction('diagnostic');
    setFeedback(null);
    try {
      const res = await fetch('/api/agent/diagnostic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: conv.id })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(j.error ?? 'Demande impossible.');
      } else {
        setFeedback('Demande de diagnostic envoyée au visiteur.');
      }
    } catch {
      setFeedback('Erreur réseau.');
    } finally {
      setBusyAction(null);
    }
  }

  async function toggleTag(tag: string) {
    const next = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag].slice(0, 8);
    await patchConv({ action: 'set_tags', tags: next }, 'tags');
  }

  async function addCustomTag(e: React.FormEvent) {
    e.preventDefault();
    const clean = tagInput.trim().toLowerCase();
    if (!clean) return;
    setTagInput('');
    if (!tags.includes(clean)) {
      await patchConv({ action: 'set_tags', tags: [...tags, clean].slice(0, 8) }, 'tags');
    }
  }

  const [customSnoozeDate, setCustomSnoozeDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [customSnoozeTime, setCustomSnoozeTime] = useState('09:00');

  async function applySnooze(hours: number | null) {
    if (hours === null) {
      await patchConv({ action: 'snooze', snoozed_until: null }, 'snooze', 'Mise en pause levée.');
      return;
    }
    const target = new Date();
    if (hours === 24) {
      target.setDate(target.getDate() + 1);
      target.setHours(9, 0, 0, 0);
    } else {
      target.setTime(target.getTime() + hours * 3600 * 1000);
    }
    await patchConv(
      { action: 'snooze', snoozed_until: target.toISOString() },
      'snooze',
      `En pause jusqu’au ${target.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}.`
    );
  }

  async function applyCustomSnooze(e: React.FormEvent) {
    e.preventDefault();
    if (!customSnoozeDate || !customSnoozeTime) return;
    const target = new Date(`${customSnoozeDate}T${customSnoozeTime}`);
    if (Number.isNaN(target.getTime()) || target.getTime() <= Date.now()) {
      setFeedback('Choisissez un jour et une heure dans le futur.');
      return;
    }
    await patchConv(
      { action: 'snooze', snoozed_until: target.toISOString() },
      'snooze',
      `En pause jusqu’au ${target.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}.`
    );
  }

  async function saveVisitorNotes() {
    const j = await patchConv({ action: 'save_visitor_notes', notes: notesDraft }, 'notes', 'Notes client enregistrées.');
    if (j?.ok) {
      setNotesDirty(false);
      onVisitorNotesSaved(j.notes ?? null);
    }
  }

  async function handleMerge() {
    if (!mergeTargetId) return;
    if (!window.confirm('Fusionner tous les messages de cette conversation dans le dossier sélectionné ?')) return;
    const j = await patchConv({ action: 'merge', target_conversation_id: mergeTargetId }, 'merge');
    if (j?.ok && j.merged_into_id) {
      onMerged(j.merged_into_id);
    }
  }

  const showOverview = section === 'all' || section === 'overview';
  const showSupport = section === 'all' || section === 'support';

  return (
    <div className="space-y-3">
      {/* ── Ticket, Priorité, SLA & Snooze ─────────────────────────────────── */}
      {showOverview && (
      <section className="space-y-2.5 rounded-xl border border-mist-200 bg-white p-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(ticketRef).catch(() => {});
              setCopiedRef(true);
              setTimeout(() => setCopiedRef(false), 1500);
            }}
            title="Copier le numéro de dossier"
            className="inline-flex items-center gap-1.5 rounded-md bg-mist-100 px-2 py-0.5 font-mono text-2xs font-semibold text-ink-800 hover:bg-mist-200"
          >
            <span>{ticketRef}</span>
            <Icon name={copiedRef ? 'check' : 'copy'} className="h-3 w-3 text-ink-500" />
          </button>

          {sla && (
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-2xs font-semibold',
                sla.level === 'breach'
                  ? 'bg-coral-50 text-coral-600'
                  : sla.level === 'warn'
                    ? 'bg-sun-50 text-sun-700'
                    : 'bg-lagoon-50 text-lagoon-700'
              )}
            >
              SLA · {sla.label}
            </span>
          )}
        </div>

        {/* Priorité */}
        <div className="space-y-1">
          <p className="text-2xs font-medium text-ink-500">Priorité</p>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                ['low', 'Basse'],
                ['normal', 'Normale'],
                ['urgent', 'Urgente']
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                disabled={busyAction === 'priority'}
                onClick={() => patchConv({ action: 'set_priority', priority: key }, 'priority')}
                className={cn(
                  'h-7 rounded-lg border text-2xs font-medium transition-colors',
                  priority === key
                    ? key === 'urgent'
                      ? 'border-coral-300 bg-coral-50 text-coral-600'
                      : key === 'low'
                        ? 'border-mist-300 bg-mist-100 text-ink-700'
                        : 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
                    : 'border-mist-200 bg-white text-ink-500 hover:bg-mist-50'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Mise en pause (Snooze) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-2xs font-medium text-ink-500">Mise en pause (retour programmé)</p>
            {isSnoozed && (
              <span className="text-[10px] font-semibold text-sun-700">
                Jusqu’au {new Date(conv.snoozed_until!).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              disabled={busyAction === 'snooze'}
              onClick={() => applySnooze(2)}
              className="rounded-md border border-mist-200 bg-mist-50 px-2 py-1 text-2xs font-medium text-ink-700 hover:bg-mist-100"
            >
              +2 h
            </button>
            <button
              type="button"
              disabled={busyAction === 'snooze'}
              onClick={() => applySnooze(24)}
              className="rounded-md border border-mist-200 bg-mist-50 px-2 py-1 text-2xs font-medium text-ink-700 hover:bg-mist-100"
            >
              Demain 9h
            </button>
            {isSnoozed && (
              <button
                type="button"
                disabled={busyAction === 'snooze'}
                onClick={() => applySnooze(null)}
                className="rounded-md border border-sun-300/60 bg-sun-50 px-2 py-1 text-2xs font-medium text-sun-700 hover:bg-sun-100"
              >
                Reprendre
              </button>
            )}
          </div>
          <form onSubmit={applyCustomSnooze} className="grid grid-cols-[1fr_auto_auto] items-center gap-1">
            <input
              type="date"
              value={customSnoozeDate}
              onChange={(e) => setCustomSnoozeDate(e.target.value)}
              aria-label="Jour de retour dans À traiter"
              className="h-7 min-w-0 rounded-md border border-mist-200 bg-mist-50 px-1.5 text-[11px] text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
            <input
              type="time"
              value={customSnoozeTime}
              onChange={(e) => setCustomSnoozeTime(e.target.value)}
              aria-label="Heure de retour dans À traiter"
              className="h-7 rounded-md border border-mist-200 bg-mist-50 px-1.5 text-[11px] text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
            <button
              type="submit"
              disabled={busyAction === 'snooze'}
              className="h-7 rounded-md bg-ink-900 px-2 text-[11px] font-medium text-white hover:bg-ink-800 disabled:opacity-50"
            >
              OK
            </button>
          </form>
        </div>
      </section>
      )}

      {/* ── Tags (manuels + auto-tagging IA) ───────────────────────────────── */}
      {showSupport && (
      <>
      <section className="space-y-2 rounded-xl border border-mist-200 bg-white p-3">
        <div className="flex items-center justify-between">
          <h4 className="text-2xs font-semibold uppercase tracking-wide text-ink-400">Tags du ticket</h4>
          <span className="text-[10px] text-ink-400">Auto-IA à la clôture</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {SUPPORT_TAG_PRESETS.map((preset) => {
            const active = tags.includes(preset);
            return (
              <button
                key={preset}
                type="button"
                disabled={busyAction === 'tags'}
                onClick={() => toggleTag(preset)}
                className={cn(
                  'rounded-full px-2 py-0.5 text-2xs font-medium transition-colors',
                  active
                    ? 'bg-lagoon-600 text-white'
                    : 'border border-mist-200 bg-mist-50 text-ink-600 hover:bg-mist-100'
                )}
              >
                #{preset}
              </button>
            );
          })}
          {tags
            .filter((t) => !(SUPPORT_TAG_PRESETS as readonly string[]).includes(t))
            .map((custom) => (
              <button
                key={custom}
                type="button"
                disabled={busyAction === 'tags'}
                onClick={() => toggleTag(custom)}
                className="rounded-full bg-ink-900 px-2 py-0.5 text-2xs font-medium text-white"
              >
                #{custom} ×
              </button>
            ))}
        </div>
        <form onSubmit={addCustomTag} className="flex gap-1.5">
          <input
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder="Ajouter un tag…"
            maxLength={28}
            className="h-7 min-w-0 flex-1 rounded-lg border border-mist-200 bg-mist-50 px-2 text-2xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
          />
          <button
            type="submit"
            disabled={!tagInput.trim() || busyAction === 'tags'}
            className="h-7 rounded-lg border border-mist-200 bg-white px-2 text-2xs font-medium text-ink-700 hover:bg-mist-50 disabled:opacity-40"
          >
            +
          </button>
        </form>
      </section>

      {/* ── Assistance Micro / Caméra & Assistance rapide Windows ─────────── */}
      <section className="space-y-2.5 rounded-xl border border-lagoon-200/80 bg-white p-3">
        <h4 className="text-2xs font-semibold uppercase tracking-wide text-lagoon-700">
          Dépannage Micro / Caméra &amp; PC
        </h4>
        <button
          type="button"
          disabled={busyAction === 'media_test'}
          onClick={requestMediaTest}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg bg-lagoon-600 px-3 text-xs font-semibold text-white shadow-card transition-colors hover:bg-lagoon-500 disabled:opacity-50"
        >
          <Icon name="mic" className="h-3.5 w-3.5" />
          <span>{busyAction === 'media_test' ? 'Envoi…' : 'Lancer le test Micro & Caméra'}</span>
        </button>

        <button
          type="button"
          disabled={busyAction === 'speed_test'}
          onClick={requestSpeedTest}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-lagoon-200 bg-lagoon-50 px-3 text-xs font-semibold text-lagoon-700 transition-colors hover:bg-lagoon-100 disabled:opacity-50"
        >
          <Icon name="globe" className="h-3.5 w-3.5" />
          <span>{busyAction === 'speed_test' ? 'Envoi…' : 'Lancer le test de débit internet'}</span>
        </button>

        <button
          type="button"
          disabled={busyAction === 'screenshot'}
          onClick={requestScreenshot}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-mist-300 bg-mist-50 px-3 text-xs font-semibold text-ink-700 transition-colors hover:bg-mist-100 disabled:opacity-50"
        >
          <Icon name="camera" className="h-3.5 w-3.5" />
          <span>{busyAction === 'screenshot' ? 'Envoi…' : 'Demander une capture d’écran'}</span>
        </button>

        <form onSubmit={sendQuickAssist} className="space-y-1.5 border-t border-mist-200 pt-2">
          <p className="text-2xs font-medium text-ink-600">Assistance rapide Windows (code 6 car.)</p>
          <p className="text-[10px] leading-snug text-ink-400">
            Le visiteur devra confirmer explicitement qu’il vous autorise à prendre la main sur son PC avant de voir le code.
          </p>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={quickAssistCode}
              onChange={(e) => setQuickAssistCode(e.target.value.toUpperCase().slice(0, 8))}
              placeholder="Ex. A4B9K2"
              className="h-7 min-w-0 flex-1 rounded-lg border border-mist-200 bg-mist-50 px-2 font-mono text-xs tracking-wider text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
            <button
              type="submit"
              disabled={busyAction === 'quick_assist' || quickAssistCode.trim().length < 6}
              className="h-7 rounded-lg bg-ink-900 px-2.5 text-2xs font-semibold text-white hover:bg-ink-800 disabled:opacity-40"
            >
              Envoyer
            </button>
          </div>
        </form>
      </section>

      {/* ── Capture de diagnostic technique 1-clic ─────────────────────────── */}
      <section className="space-y-2 rounded-xl border border-mist-200 bg-white p-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-2xs font-semibold uppercase tracking-wide text-ink-400">Diagnostic technique</h4>
          <button
            type="button"
            disabled={busyAction === 'diagnostic'}
            onClick={requestDiagnostic}
            className="rounded-md bg-lagoon-50 px-2 py-1 text-2xs font-semibold text-lagoon-700 hover:bg-lagoon-100 disabled:opacity-50"
          >
            {busyAction === 'diagnostic' ? 'Envoi…' : 'Demander'}
          </button>
        </div>

        {diag ? (
          <div className="space-y-1.5 text-2xs text-ink-600">
            <div className="flex flex-wrap gap-1.5 text-[10px] text-ink-500">
              {diag.screen && <span className="rounded bg-mist-100 px-1.5 py-0.5">Écran {diag.screen}</span>}
              {diag.viewport && <span className="rounded bg-mist-100 px-1.5 py-0.5">Fenêtre {diag.viewport}</span>}
              {diag.language && <span className="rounded bg-mist-100 px-1.5 py-0.5">{diag.language}</span>}
            </div>
            <div className="rounded-lg bg-mist-50 p-2">
              <p className="font-semibold text-ink-700">
                Console JS : {diag.console_errors?.length ?? 0} erreur(s)
              </p>
              {diag.console_errors && diag.console_errors.length > 0 && (
                <ul className="mt-1 max-h-24 space-y-1 overflow-y-auto font-mono text-[10px] text-coral-600">
                  {diag.console_errors.slice(-5).map((e, i) => (
                    <li key={i} className="truncate" title={e.message}>
                      • {e.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-lg bg-mist-50 p-2">
              <p className="font-semibold text-ink-700">
                Réseau (4xx/5xx) : {diag.network_errors?.length ?? 0} échec(s)
              </p>
              {diag.network_errors && diag.network_errors.length > 0 && (
                <ul className="mt-1 max-h-24 space-y-1 overflow-y-auto font-mono text-[10px] text-coral-600">
                  {diag.network_errors.slice(-5).map((e, i) => (
                    <li key={i} className="truncate" title={`${e.method} ${e.url}`}>
                      • {e.status} {e.method} {e.url}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <p className="text-2xs text-ink-400">
            Remonte en 1 clic les erreurs JS console, requêtes 4xx/5xx et résolution d’écran du visiteur.
          </p>
        )}
      </section>

      {/* ── Notes permanentes sur le client ────────────────────────────────── */}
      <section className="space-y-1.5 rounded-xl border border-mist-200 bg-white p-3">
        <div className="flex items-center justify-between">
          <h4 className="text-2xs font-semibold uppercase tracking-wide text-ink-400">Mémo client permanent</h4>
          {notesDirty && (
            <button
              type="button"
              disabled={busyAction === 'notes'}
              onClick={saveVisitorNotes}
              className="rounded-md bg-lagoon-600 px-2 py-0.5 text-2xs font-semibold text-white hover:bg-lagoon-500 disabled:opacity-50"
            >
              Enregistrer
            </button>
          )}
        </div>
        <textarea
          value={notesDraft}
          onChange={(e) => {
            setNotesDraft(e.target.value);
            setNotesDirty(true);
          }}
          rows={3}
          maxLength={4000}
          placeholder="Notes internes conservées sur tous les futurs dossiers de ce client…"
          className="w-full resize-y rounded-lg border border-mist-200 bg-mist-50 p-2 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
        />
      </section>

      {/* ── Transcription e-mail & Fusion de conversations ─────────────────── */}
      <section className="space-y-2 rounded-xl border border-mist-200 bg-white p-3">
        <h4 className="text-2xs font-semibold uppercase tracking-wide text-ink-400">Actions avancées</h4>
        {visitor?.email && (
          <button
            type="button"
            disabled={busyAction === 'transcript'}
            onClick={() =>
              patchConv({ action: 'send_transcript' }, 'transcript', `Transcription envoyée à ${visitor.email}.`)
            }
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-mist-200 bg-mist-50 px-2.5 py-1.5 text-2xs font-medium text-ink-700 hover:bg-mist-100 disabled:opacity-50"
          >
            <Icon name="send" className="h-3.5 w-3.5" />
            <span>Envoyer la transcription ({visitor.email})</span>
          </button>
        )}

        {visitorHistory.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-2xs text-ink-500">Fusionner ce dossier vers :</p>
            <div className="flex gap-1.5">
              <select
                value={mergeTargetId}
                onChange={(e) => setMergeTargetId(e.target.value)}
                className="h-7 min-w-0 flex-1 rounded-lg border border-mist-200 bg-mist-50 px-2 text-2xs text-ink-700 outline-none"
              >
                <option value="">Choisir un dossier…</option>
                {visitorHistory.map((h) => (
                  <option key={h.id} value={h.id}>
                    {new Date(h.created_at).toLocaleDateString('fr-FR')} · {h.summary?.slice(0, 30) || h.status}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!mergeTargetId || busyAction === 'merge'}
                onClick={handleMerge}
                className="h-7 rounded-lg bg-ink-900 px-2.5 text-2xs font-semibold text-white hover:bg-ink-800 disabled:opacity-40"
              >
                Fusionner
              </button>
            </div>
          </div>
        )}
      </section>
      </>
      )}

      {feedback && (
        <p role="status" className="rounded-lg bg-lagoon-50 px-2.5 py-1.5 text-2xs font-medium text-lagoon-700">
          {feedback}
        </p>
      )}
    </div>
  );
}
