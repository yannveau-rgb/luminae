'use client';

/**
 * Modale « Mon profil, Disponibilité & Notifications » accessible à tous les conseillers :
 * - Montée via `createPortal` sur `document.body` pour ne jamais être confinée
 *   dans la largeur de la barre latérale (`transform` / `backdrop-filter` parent).
 * - Statut 1-clic En ligne / Hors ligne (impacte routage, hotline & notifications).
 * - Préférences individuelles de notifications (silence auto quand Hors ligne,
 *   Ne pas déranger, canaux et événements) + test sur cet appareil.
 * - Modification du nom affiché et du mot de passe personnel.
 */

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/components/icons';
import { Badge, Button, Field, IconButton, Input, Notice, Switch, Tabs } from '@/components/ui';
import { Avatar } from '@/components/inbox/parts';
import { cn } from '@/lib/utils';
import {
  getNotificationPermission,
  getPushDeviceStatus,
  isIosDevice,
  isStandalonePwa,
  notificationSupported,
  playAgentNotificationSound,
  requestNotificationPermission,
  sendServerPushTest,
  showBrowserNotification,
  syncPushSubscription,
  type PushDeviceStatus
} from '@/lib/browser-notify';
import type { Agent } from '@/lib/types';

export interface AgentNotificationPrefs {
  mute_when_offline: boolean;
  browser: boolean;
  sound: boolean;
  escalation: boolean;
  visitor_message: boolean;
  new_message?: boolean;
  assigned: boolean;
  mention: boolean;
}

const DEFAULT_PREFS: AgentNotificationPrefs = {
  mute_when_offline: true,
  browser: true,
  sound: true,
  escalation: true,
  visitor_message: true,
  new_message: true,
  assigned: true,
  mention: true
};

type ProfileTab = 'presence' | 'account';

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
  const [tab, setTab] = useState<ProfileTab>('presence');
  const [fullName, setFullName] = useState(agent.full_name ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [silentMode, setSilentMode] = useState(false);
  const [prefs, setPrefs] = useState<AgentNotificationPrefs>(DEFAULT_PREFS);
  const [perm, setPerm] = useState<NotificationPermission | null>(() => getNotificationPermission());
  const [pushStatus, setPushStatus] = useState<PushDeviceStatus | null>(null);
  const [testingPush, setTestingPush] = useState(false);
  const [busy, setBusy] = useState(false);
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) onClose();
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [busy, onClose]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/agent/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (cancelled || !j?.agent) return;
        setSilentMode(Boolean(j.agent.silent_mode));
        if (j.agent.notification_prefs) {
          const p = j.agent.notification_prefs as Partial<AgentNotificationPrefs>;
          const visitorMsg = p.visitor_message !== false && p.new_message !== false;
          setPrefs({
            ...DEFAULT_PREFS,
            ...p,
            visitor_message: visitorMsg,
            new_message: visitorMsg,
            mention: p.mention !== false
          });
        }
      })
      .catch(() => {});

    getPushDeviceStatus()
      .then((st) => {
        if (!cancelled && st) setPushStatus(st);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  async function enableAndTestNotification() {
    if (isIosDevice() && !isStandalonePwa()) {
      setNotice({
        kind: 'error',
        text: 'Sur iPhone, ajoutez d’abord Luminae à l’écran d’accueil (Partager → Sur l’écran d’accueil) pour activer les notifications.'
      });
      return;
    }
    if (!notificationSupported()) {
      setNotice({
        kind: 'error',
        text: 'Les notifications ne sont pas prises en charge par ce navigateur.'
      });
      return;
    }

    setTestingPush(true);
    setNotice(null);
    try {
      const nextPerm = await requestNotificationPermission();
      setPerm(nextPerm);
      if (nextPerm !== 'granted') {
        setNotice({
          kind: 'error',
          text: 'Permission refusée : autorisez les notifications pour ce site dans les réglages de votre navigateur ou téléphone.'
        });
        return;
      }

      playAgentNotificationSound();
      const syncRes = await syncPushSubscription();
      const refreshedStatus = await getPushDeviceStatus();
      if (refreshedStatus) setPushStatus(refreshedStatus);

      if (syncRes.synced) {
        const testRes = await sendServerPushTest(syncRes.endpoint);
        if (testRes.ok) {
          setNotice({
            kind: 'ok',
            text: 'Notification Push envoyée depuis le serveur : les alertes en arrière-plan sont actives sur cet appareil.'
          });
          return;
        }
        await showBrowserNotification({
          title: 'Luminae · Notifications actives',
          body: 'Alertes locales actives (le relais Push serveur a renvoyé une erreur : ' + (testRes.error || 'inconnue') + ').',
          url: '/inbox'
        });
        setNotice({
          kind: 'error',
          text: testRes.error || 'L’abonnement est enregistré mais le test serveur Push a échoué.'
        });
        return;
      }

      await showBrowserNotification({
        title: 'Luminae · Notifications actives',
        body: 'Vous recevrez les alertes tant que l’application est ouverte.',
        url: '/inbox'
      });

      if (syncRes.reason === 'not_configured') {
        setNotice({
          kind: 'ok',
          text: 'Notification locale envoyée. Pour recevoir les alertes app fermée (Push mobile), configurez VAPID_PUBLIC_KEY et VAPID_PRIVATE_KEY sur le serveur.'
        });
      } else if (syncRes.reason === 'migration_pending') {
        setNotice({
          kind: 'ok',
          text: 'Notification locale envoyée. Appliquez la migration 0026_push_subscriptions.sql pour activer le Push en arrière-plan.'
        });
      } else {
        setNotice({ kind: 'ok', text: 'Notification de test envoyée sur cet appareil.' });
      }
    } finally {
      setTestingPush(false);
    }
  }

  async function handleToggleOnline() {
    if (togglingOnline) return;
    setTogglingOnline(true);
    try {
      const next = !isOnline;
      await onToggleOnline(next);
      window.dispatchEvent(
        new CustomEvent('luminae:agent-prefs', {
          detail: { is_online: next, silent_mode: silentMode, notification_prefs: prefs }
        })
      );
    } finally {
      setTogglingOnline(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    if (password && !currentPassword) {
      setTab('account');
      setNotice({ kind: 'error', text: 'Veuillez saisir votre mot de passe actuel pour confirmer ce changement.' });
      return;
    }
    if (password && password !== confirmPassword) {
      setTab('account');
      setNotice({ kind: 'error', text: 'Les deux mots de passe ne correspondent pas.' });
      return;
    }
    if (password && password.length < 8) {
      setTab('account');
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
          current_password: password ? currentPassword : undefined,
          password: password || undefined
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error || 'Échec de la mise à jour.' });
      } else {
        setCurrentPassword('');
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

  if (typeof document === 'undefined') return null;

  const displayName = fullName.trim() || agent.full_name || agent.email;

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-[80] flex items-end justify-center bg-ink-950/55 p-0 backdrop-blur-[3px] animate-fade-in sm:items-center sm:p-6"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mon profil, disponibilité et notifications"
        className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-mist-300/80 bg-white shadow-panel animate-slide-up sm:max-w-xl sm:rounded-2xl"
      >
        {/* En-tête identité + statut */}
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-mist-200 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative shrink-0">
              <Avatar name={displayName} size={38} />
              <span
                aria-hidden
                className={cn(
                  'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white transition-colors',
                  isOnline ? 'bg-lagoon-500' : 'bg-mist-400'
                )}
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-semibold tracking-tight text-ink">Mon profil</h2>
                <Badge tone={isOnline ? 'success' : 'neutral'} dot>
                  {isOnline ? 'En ligne' : 'Hors ligne'}
                </Badge>
              </div>
              <p className="mt-0.5 truncate text-xs text-ink-500">{agent.email}</p>
            </div>
          </div>
          <IconButton label="Fermer" onClick={onClose} disabled={busy}>
            <Icon name="close" className="h-4 w-4" />
          </IconButton>
        </div>

        {/* Navigation par onglets pour garder la modale aérée et sans surcharge */}
        <div className="shrink-0 border-b border-mist-200 bg-mist-50/70 px-5 py-2.5">
          <Tabs<ProfileTab>
            value={tab}
            onChange={setTab}
            className="grid w-full grid-cols-2 sm:inline-flex sm:w-auto"
            tabs={[
              { key: 'presence', label: 'Disponibilité & alertes' },
              { key: 'account', label: 'Compte & mot de passe' }
            ]}
          />
        </div>

        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {tab === 'presence' ? (
              <>
                {/* 1. Statut En ligne / Hors ligne */}
                <div
                  className={cn(
                    'flex flex-col gap-3 rounded-xl border p-4 transition-colors sm:flex-row sm:items-center sm:justify-between',
                    isOnline ? 'border-lagoon-200/80 bg-lagoon-50/70' : 'border-mist-200 bg-mist-50'
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-ui font-semibold text-ink">
                      {isOnline ? 'Vous êtes disponible' : 'Vous êtes hors ligne'}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-ink-500">
                      {isOnline
                        ? 'Vous recevez les tickets assignés automatiquement et les alertes en temps réel.'
                        : 'Pause active : aucun nouveau ticket auto' +
                          (prefs.mute_when_offline ? ' et notifications coupées.' : '.')}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={isOnline ? 'secondary' : 'primary'}
                    loading={togglingOnline}
                    onClick={handleToggleOnline}
                    className="shrink-0 self-start sm:self-center"
                  >
                    {isOnline ? 'Passer hors ligne' : 'Passer en ligne'}
                  </Button>
                </div>

                {/* 2. Notifications de l'appareil */}
                <div className="rounded-xl border border-mist-200 bg-white p-4">
                  <div className="flex flex-col gap-2.5 border-b border-mist-100 pb-3.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-700">
                        <Icon name="bell" className="h-4 w-4" />
                      </span>
                      <div>
                        <h3 className="text-ui font-semibold text-ink">Notifications sur cet appareil</h3>
                        <p className="text-2xs text-ink-500">
                          {isIosDevice() && !isStandalonePwa()
                            ? 'Ajoutez l’app à l’écran d’accueil (Partager → Sur l’écran d’accueil)'
                            : perm === 'denied'
                              ? 'Bloquées dans les réglages du navigateur / téléphone'
                              : perm === 'granted' && pushStatus?.deviceSubscribed
                                ? `Push arrière-plan actif (${pushStatus.deviceCount} appareil${pushStatus.deviceCount > 1 ? 's' : ''})`
                                : perm === 'granted' && pushStatus && !pushStatus.configured
                                  ? 'Actives app ouverte (clés VAPID serveur requises pour l’arrière-plan)'
                                  : perm === 'granted'
                                    ? 'Autorisées — testez pour enregistrer cet appareil'
                                    : 'Non encore activées sur cet appareil'}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      loading={testingPush}
                      onClick={enableAndTestNotification}
                      className="shrink-0 self-start sm:self-center"
                    >
                      <Icon name="bell" className="h-3.5 w-3.5" />
                      <span>{perm === 'granted' ? 'Tester sur cet appareil' : 'Activer'}</span>
                    </Button>
                  </div>

                  <div className="divide-y divide-mist-100 pt-2">
                    <div className="py-2">
                      <Switch
                        checked={prefs.mute_when_offline}
                        onChange={(checked) => setPrefs((p) => ({ ...p, mute_when_offline: checked }))}
                        label="Silence automatique hors ligne"
                        description="Coupe les alertes navigateur, mobile et sonores dès que vous passez hors ligne."
                      />
                    </div>
                    <div className="py-2">
                      <Switch
                        checked={silentMode}
                        onChange={setSilentMode}
                        label="Mode Ne pas déranger"
                        description="Suspend toutes les notifications même lorsque vous êtes en ligne."
                      />
                    </div>
                  </div>
                </div>

                {/* 3. Canaux & événements */}
                <div className="rounded-xl border border-mist-200 bg-white p-4">
                  <p className="mb-3 text-2xs font-semibold uppercase tracking-wider text-ink-500">
                    Canaux &amp; événements suivis
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <PrefToggleCard
                      checked={prefs.browser}
                      onChange={(checked) => setPrefs((p) => ({ ...p, browser: checked }))}
                      label="Alertes navigateur"
                      hint="Bureau & mobile"
                    />
                    <PrefToggleCard
                      checked={prefs.sound}
                      onChange={(checked) => setPrefs((p) => ({ ...p, sound: checked }))}
                      label="Carillon sonore"
                      hint="Signal discret"
                    />
                    <PrefToggleCard
                      checked={prefs.escalation}
                      onChange={(checked) => setPrefs((p) => ({ ...p, escalation: checked }))}
                      label="Demandes d’escalade"
                      hint="Priorité élevée"
                    />
                    <PrefToggleCard
                      checked={prefs.visitor_message}
                      onChange={(checked) =>
                        setPrefs((p) => ({ ...p, visitor_message: checked, new_message: checked }))
                      }
                      label="Nouveaux messages"
                      hint="Réponses visiteurs"
                    />
                    <PrefToggleCard
                      checked={prefs.mention}
                      onChange={(checked) => setPrefs((p) => ({ ...p, mention: checked }))}
                      label="Mentions @collègue"
                      hint="Notes internes"
                    />
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* Identité */}
                <div className="rounded-xl border border-mist-200 bg-white p-4">
                  <Field
                    label="Nom affiché aux correspondants"
                    htmlFor="profile-full-name"
                    hint="Visible dans la conversation lorsqu’un visiteur échange avec vous."
                  >
                    <Input
                      id="profile-full-name"
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Prénom Nom"
                    />
                  </Field>
                </div>

                {/* Mot de passe */}
                <div className="space-y-3 rounded-xl border border-mist-200 bg-white p-4">
                  <div className="flex items-center gap-2">
                    <Icon name="lock" className="h-4 w-4 text-ink-400" />
                    <h3 className="text-ui font-semibold text-ink">Changer mon mot de passe</h3>
                    <Badge tone="neutral">Facultatif</Badge>
                  </div>
                  <Field label="Mot de passe actuel" htmlFor="profile-current-pwd">
                    <Input
                      id="profile-current-pwd"
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder="Requis pour valider le changement"
                    />
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Nouveau mot de passe" htmlFor="profile-new-pwd">
                      <Input
                        id="profile-new-pwd"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="new-password"
                        placeholder="8 caractères minimum"
                      />
                    </Field>
                    <Field label="Confirmation" htmlFor="profile-confirm-pwd">
                      <Input
                        id="profile-confirm-pwd"
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                        placeholder="Répéter le mot de passe"
                      />
                    </Field>
                  </div>
                </div>
              </>
            )}

            {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}
          </div>

          {/* Pied de modale fixe */}
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-mist-200 bg-mist-50/70 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
            <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={busy}>
              Fermer
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={busy}>
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

function PrefToggleCard({
  checked,
  onChange,
  label,
  hint
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn(
        'flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
        checked
          ? 'border-lagoon-200 bg-lagoon-50/60 text-ink'
          : 'border-mist-200 bg-mist-50/50 text-ink-600 hover:border-mist-300 hover:bg-mist-50'
      )}
    >
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold text-ink">{label}</span>
        <span className="block truncate text-2xs text-ink-500">{hint}</span>
      </span>
      <span
        aria-hidden
        className={cn(
          'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors',
          checked
            ? 'border-lagoon-600 bg-lagoon-600 text-white'
            : 'border-mist-300 bg-white text-transparent'
        )}
      >
        <Icon name="check" className="h-3 w-3" strokeWidth={2.5} />
      </span>
    </button>
  );
}
