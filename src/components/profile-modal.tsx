'use client';

/**
 * Modale « Mon profil, Disponibilité & Notifications » accessible à tous les conseillers :
 * - Statut 1-clic En ligne / Hors ligne (impacte routage, hotline & notifications)
 * - Préférences individuelles de notifications (silence auto quand Hors ligne, son, push mobile/navigateur, événements)
 * - Test de notification sur cet appareil + aide à l'installation en app mobile (PWA)
 * - Modification du nom affiché et du mot de passe personnel
 */

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import {
  getNotificationPermission,
  notificationSupported,
  playAgentNotificationSound,
  requestNotificationPermission,
  showBrowserNotification
} from '@/lib/browser-notify';
import type { Agent } from '@/lib/types';

export interface AgentNotificationPrefs {
  mute_when_offline: boolean;
  browser: boolean;
  sound: boolean;
  escalation: boolean;
  visitor_message: boolean;
  assigned: boolean;
}

const DEFAULT_PREFS: AgentNotificationPrefs = {
  mute_when_offline: true,
  browser: true,
  sound: true,
  escalation: true,
  visitor_message: true,
  assigned: true
};

export function ProfileModal({
  agent,
  isOnline,
  onToggleOnline,
  onClose
}: {
  agent: Agent;
  isOnline: boolean;
  onToggleOnline: (next: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [fullName, setFullName] = useState(agent.full_name ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [silentMode, setSilentMode] = useState(false);
  const [prefs, setPrefs] = useState<AgentNotificationPrefs>(DEFAULT_PREFS);
  const [perm, setPerm] = useState<NotificationPermission | null>(() => getNotificationPermission());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/agent/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled || !j?.agent) return;
        setSilentMode(Boolean(j.agent.silent_mode));
        if (j.agent.notification_prefs) {
          setPrefs({ ...DEFAULT_PREFS, ...j.agent.notification_prefs });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function enableAndTestNotification() {
    if (!notificationSupported()) {
      setNotice({
        kind: 'error',
        text: 'Sur iPhone, ajoutez d’abord Luminae à l’écran d’accueil (Partager → Sur l’écran d’accueil) pour activer les notifications.'
      });
      return;
    }
    const nextPerm = await requestNotificationPermission();
    setPerm(nextPerm);
    if (nextPerm === 'granted') {
      playAgentNotificationSound();
      showBrowserNotification({
        title: 'Luminae · Notifications actives ✓',
        body: 'Vous recevrez les alertes de support directement sur cet appareil.',
        url: '/inbox'
      });
      setNotice({ kind: 'ok', text: 'Notification de test envoyée sur cet appareil.' });
    } else {
      setNotice({
        kind: 'error',
        text: 'Permission refusée : autorisez les notifications pour ce site dans les réglages de votre navigateur.'
      });
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    if (password && password !== confirmPassword) {
      setNotice({ kind: 'error', text: 'Les deux mots de passe ne correspondent pas.' });
      return;
    }
    if (password && password.length < 8) {
      setNotice({ kind: 'error', text: 'Le mot de passe doit contenir au moins 8 caractères.' });
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/agent/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim() || undefined,
          silent_mode: silentMode,
          notification_prefs: prefs,
          password: password || undefined
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error || 'Échec de la mise à jour.' });
      } else {
        setPassword('');
        setConfirmPassword('');
        window.dispatchEvent(
          new CustomEvent('luminae:agent-prefs', {
            detail: { is_online: isOnline, silent_mode: silentMode, notification_prefs: prefs }
          })
        );
        setNotice({
          kind: 'ok',
          text: j.password_updated
            ? 'Profil, notifications et mot de passe enregistrés.'
            : 'Profil et préférences de notifications enregistrés.'
        });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mon profil, disponibilité et notifications"
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-mist-200 bg-white shadow-pop sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-mist-200 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-bold text-ink">Mon profil &amp; Notifications</h2>
            <p className="text-2xs text-ink-500">{agent.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-400 hover:bg-mist-100 hover:text-ink"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={save} className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* 1. Statut En ligne / Hors ligne */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-mist-200 bg-mist-50/70 p-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-ink">
                Statut :{' '}
                <span className={isOnline ? 'text-lagoon-700' : 'text-ink-500'}>
                  {isOnline ? '🟢 En ligne' : '⚪ Hors ligne'}
                </span>
              </p>
              <p className="mt-0.5 text-[11px] text-ink-500">
                {isOnline
                  ? 'Vous recevez les tickets assignés automatiquement et les alertes.'
                  : 'Pause : aucun nouveau ticket auto' + (prefs.mute_when_offline ? ' et notifications coupées.' : '.')}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await onToggleOnline(!isOnline);
                window.dispatchEvent(
                  new CustomEvent('luminae:agent-prefs', {
                    detail: { is_online: !isOnline, silent_mode: silentMode, notification_prefs: prefs }
                  })
                );
              }}
              className={cn(
                'shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold transition',
                isOnline
                  ? 'border border-mist-300 bg-white text-ink-700 hover:bg-mist-100'
                  : 'bg-lagoon-600 text-white hover:bg-lagoon-500'
              )}
            >
              {isOnline ? 'Passer hors ligne' : 'Passer en ligne'}
            </button>
          </div>

          {/* 2. Préférences individuelles de notifications */}
          <div className="space-y-2.5 rounded-xl border border-mist-200 bg-white p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-ink">🔔 Mes notifications</p>
              <button
                type="button"
                onClick={enableAndTestNotification}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-lagoon-300 bg-lagoon-50 px-2.5 text-[11px] font-semibold text-lagoon-700 hover:bg-lagoon-100"
              >
                <Icon name="bell" className="h-3 w-3" />
                <span>{perm === 'granted' ? 'Tester sur cet appareil' : 'Activer sur cet appareil'}</span>
              </button>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-mist-50/80 p-2.5">
              <input
                type="checkbox"
                checked={prefs.mute_when_offline}
                onChange={(e) => setPrefs((p) => ({ ...p, mute_when_offline: e.target.checked }))}
                className="mt-0.5 h-4 w-4 accent-lagoon-600"
              />
              <div>
                <p className="text-xs font-semibold text-ink">Ne rien recevoir quand je suis Hors ligne</p>
                <p className="text-[11px] text-ink-500">
                  Coupe automatiquement les alertes navigateur, mobile et sonores dès que vous passez Hors ligne.
                </p>
              </div>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 px-1 text-xs text-ink-700">
              <input
                type="checkbox"
                checked={silentMode}
                onChange={(e) => setSilentMode(e.target.checked)}
                className="h-4 w-4 accent-lagoon-600"
              />
              <span>Mode Ne pas déranger (couper toutes les notifications même en ligne)</span>
            </label>

            <div className="grid gap-1.5 border-t border-mist-100 pt-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                <input
                  type="checkbox"
                  checked={prefs.browser}
                  onChange={(e) => setPrefs((p) => ({ ...p, browser: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-lagoon-600"
                />
                <span>Alertes navigateur / téléphone</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                <input
                  type="checkbox"
                  checked={prefs.sound}
                  onChange={(e) => setPrefs((p) => ({ ...p, sound: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-lagoon-600"
                />
                <span>Carillon sonore</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                <input
                  type="checkbox"
                  checked={prefs.escalation}
                  onChange={(e) => setPrefs((p) => ({ ...p, escalation: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-lagoon-600"
                />
                <span>Demandes d’escalade</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                <input
                  type="checkbox"
                  checked={prefs.visitor_message}
                  onChange={(e) => setPrefs((p) => ({ ...p, visitor_message: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-lagoon-600"
                />
                <span>Nouveaux messages</span>
              </label>
            </div>
          </div>

          {/* 3. Identité & Mot de passe */}
          <label className="block">
            <span className="mb-1 block text-2xs font-semibold text-ink-600">Nom affiché aux correspondants</span>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
          </label>

          <div className="space-y-2 border-t border-mist-200 pt-3">
            <p className="text-2xs font-bold uppercase tracking-wide text-ink-500">
              Changer mon mot de passe (facultatif)
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Nouveau mot de passe (8 car. min.)"
                className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
              />
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Confirmer le mot de passe"
                className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
              />
            </div>
          </div>

          {notice && (
            <div
              role="status"
              className={cn(
                'rounded-xl border px-3 py-2 text-xs font-medium',
                notice.kind === 'ok'
                  ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
                  : 'border-coral-300 bg-coral-50 text-coral-600'
              )}
            >
              {notice.text}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl border border-mist-300 bg-white px-4 text-xs font-semibold text-ink-600 hover:bg-mist-50"
            >
              Fermer
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-xl bg-lagoon-600 px-4 text-xs font-semibold text-white hover:bg-lagoon-500 disabled:opacity-50"
            >
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
