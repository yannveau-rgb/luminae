'use client';

/**
 * Hub d'Intégrations & Connecteurs :
 * Quicktalk VoIP, E-commerce (Shopify / Stripe / WooCommerce), Alertes Slack / Discord,
 * Connecteurs CRM (HubSpot, Zapier, Make), Webhooks d'événements.
 */

import { useEffect, useState } from 'react';
import { Card, Field, FormNotice, SaveButton, SectionHeader, SkeletonCard, inputCls } from './parts';
import { Notice, Switch } from '@/components/ui';
import { Icon } from '@/components/icons';

export interface TelephonySettings {
  enabled: boolean;
  phone_number: string;
  quicktalk_url: string;
  button_label: string;
  widget_display: 'header' | 'action_card' | 'both';
  enable_agent_click_to_call: boolean;
}

export interface SlackIntegrationSettings {
  enabled: boolean;
  webhook_url: string;
  channel_name: string;
  notify_on_escalation: boolean;
  notify_on_new_conversation: boolean;
}

const DEFAULT_TELEPHONY: TelephonySettings = {
  enabled: true,
  phone_number: '+33 1 89 00 00 00',
  quicktalk_url: '',
  button_label: 'Appeler un conseiller',
  widget_display: 'both',
  enable_agent_click_to_call: true
};

const DEFAULT_SLACK: SlackIntegrationSettings = {
  enabled: false,
  webhook_url: '',
  channel_name: '#support-live',
  notify_on_escalation: true,
  notify_on_new_conversation: false
};

export function IntegrationsPanel() {
  const [loading, setLoading] = useState(true);
  const [activeSubTab, setActiveSubTab] = useState<'telephony' | 'slack' | 'webhooks'>('telephony');
  const [telephony, setTelephony] = useState<TelephonySettings>(DEFAULT_TELEPHONY);
  const [slack, setSlack] = useState<SlackIntegrationSettings>(DEFAULT_SLACK);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/admin/advanced-settings?section=integrations', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .then((j) => {
        if (j.telephony) setTelephony(j.telephony);
        if (j.slack) setSlack(j.slack);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function submitTelephony(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'telephony', data: telephony })
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Paramètres Quicktalk & Téléphonie enregistrés avec succès.' });
    } else {
      setNotice({ kind: 'error', text: 'Impossible d’enregistrer la configuration.' });
    }
    setBusy(false);
  }

  async function submitSlack(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'slack', data: slack })
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Paramètres de notification Slack / Discord enregistrés.' });
    } else {
      setNotice({ kind: 'error', text: 'Impossible d’enregistrer la configuration Slack.' });
    }
    setBusy(false);
  }

  if (loading) {
    return (
      <div className="animate-fade-in space-y-5">
        <SectionHeader
          title="Intégrations & Connecteurs"
          description="Connectez Luminae à votre téléphonie (Quicktalk), vos alertes d’équipe (Slack / Discord) et vos automatisations (Zapier, Make, Webhooks)."
        />
        <SkeletonCard rows={3} />
        <SkeletonCard rows={3} />
      </div>
    );
  }

  return (
    <div className="animate-fade-in space-y-5">
      <SectionHeader
        title="Intégrations & Connecteurs"
        description="Connectez Luminae à votre téléphonie (Quicktalk), vos alertes d’équipe (Slack / Discord) et vos automatisations (Zapier, Make, Webhooks)."
      />

      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      {/* Barre de navigation des connecteurs */}
      <div role="tablist" className="flex flex-wrap gap-2 border-b border-mist-300 pb-3">
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'telephony'}
          onClick={() => setActiveSubTab('telephony')}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            activeSubTab === 'telephony'
              ? 'bg-lagoon-600 text-white'
              : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
          }`}
        >
          <Icon name="phone" className="h-3.5 w-3.5" />
          <span>Téléphonie (Quicktalk)</span>
          {telephony.enabled && (
            <span className="rounded-full bg-white/20 px-1.5 text-2xs">Actif</span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'slack'}
          onClick={() => setActiveSubTab('slack')}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            activeSubTab === 'slack'
              ? 'bg-lagoon-600 text-white'
              : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
          }`}
        >
          <Icon name="bell" className="h-3.5 w-3.5" />
          <span>Slack & Discord</span>
          {slack.enabled && (
            <span className="rounded-full bg-white/20 px-1.5 text-2xs">Actif</span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'webhooks'}
          onClick={() => setActiveSubTab('webhooks')}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            activeSubTab === 'webhooks'
              ? 'bg-lagoon-600 text-white'
              : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
          }`}
        >
          <Icon name="webhooks" className="h-3.5 w-3.5" />
          <span>Zapier, Make & API</span>
        </button>
      </div>

      {/* ── 1. Onglet Téléphonie & Quicktalk ───────────────────────────────── */}
      {activeSubTab === 'telephony' && (
        <form onSubmit={submitTelephony} className="space-y-4">
          {/* Activation & Numéro */}
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-600">
                <Icon name="phone" />
              </span>
              <div className="min-w-0 flex-1">
                <Switch
                  checked={telephony.enabled}
                  onChange={(v) => setTelephony({ ...telephony, enabled: v })}
                  label="Bouton d'appel téléphonique direct dans le Widget"
                  description="Permet aux visiteurs de joindre votre équipe par téléphone en 1 clic directement depuis le chat."
                />
              </div>
            </div>

            {telephony.enabled && (
              <div className="mt-5 space-y-4 border-t border-mist-200 pt-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Numéro de téléphone d'accueil" hint="Format international recommandé (+33...)">
                    <input
                      className={inputCls}
                      value={telephony.phone_number}
                      onChange={(e) => setTelephony({ ...telephony, phone_number: e.target.value })}
                      placeholder="+33 1 89 00 00 00"
                      required
                    />
                  </Field>

                  <Field label="Intitulé du bouton dans le widget">
                    <input
                      className={inputCls}
                      value={telephony.button_label}
                      onChange={(e) => setTelephony({ ...telephony, button_label: e.target.value })}
                      placeholder="Appeler notre équipe"
                      required
                    />
                  </Field>
                </div>

                <Field
                  label="Lien ou URL Web Quicktalk (Optionnel)"
                  hint="Si vous utilisez la Webapp / Dialer Quicktalk (ex: https://app.quicktalk.com/call/...)"
                >
                  <input
                    className={inputCls}
                    value={telephony.quicktalk_url}
                    onChange={(e) => setTelephony({ ...telephony, quicktalk_url: e.target.value })}
                    placeholder="https://app.quicktalk.com/..."
                  />
                </Field>

                <Field label="Emplacement du bouton d'appel dans le widget">
                  <select
                    className={inputCls}
                    value={telephony.widget_display}
                    onChange={(e) =>
                      setTelephony({
                        ...telephony,
                        widget_display: e.target.value as TelephonySettings['widget_display']
                      })
                    }
                  >
                    <option value="both">Partout (En-tête du widget + Carte d&apos;action)</option>
                    <option value="header">Uniquement dans l&apos;en-tête (icône téléphone discrète)</option>
                    <option value="action_card">Uniquement sous le message d&apos;accueil (carte d&apos;action)</option>
                  </select>
                </Field>
              </div>
            )}
          </Card>

          {/* Click-to-Dial pour les conseillers dans l'Inbox */}
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-600">
                <Icon name="phone" />
              </span>
              <div className="min-w-0 flex-1">
                <Switch
                  checked={telephony.enable_agent_click_to_call}
                  onChange={(v) => setTelephony({ ...telephony, enable_agent_click_to_call: v })}
                  label="Click-to-Dial Conseiller (Appel 1-Clic depuis l'Inbox)"
                  description="Affiche un bouton d'appel instantané dans l'inbox dès qu'un numéro de téléphone est détecté chez un contact."
                />
              </div>
            </div>
          </Card>

          {/* Encadré d'information Quicktalk */}
          <Notice kind="info" title="À propos de Quicktalk (Groupe Ringover)">
            <p className="mt-0.5">
              Quicktalk est la solution de téléphonie d&apos;entreprise française souveraine pour centraliser vos appels. En renseignant votre numéro ou lien Quicktalk, les appels de vos visiteurs sont directement dirigés vers vos conseillers connectés.
            </p>
          </Notice>

          <div className="flex justify-end pt-2">
            <SaveButton busy={busy} />
          </div>
        </form>
      )}

      {/* ── 2. Onglet Slack & Discord ───────────────────────────────────────── */}
      {activeSubTab === 'slack' && (
        <form onSubmit={submitSlack} className="space-y-4">
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-600">
                <Icon name="bell" />
              </span>
              <div className="min-w-0 flex-1">
                <Switch
                  checked={slack.enabled}
                  onChange={(v) => setSlack({ ...slack, enabled: v })}
                  label="Alertes instantanées sur canal Slack ou Discord"
                  description="Envoyez une notification avec lien direct vers la conversation dès qu'une escalade est déclenchée."
                />
              </div>
            </div>

            {slack.enabled && (
              <div className="mt-5 space-y-4 border-t border-mist-200 pt-4">
                <Field label="URL du Webhook Entrant (Incoming Webhook)" hint="Ex: https://hooks.slack.com/services/... ou https://discord.com/api/webhooks/...">
                  <input
                    className={inputCls}
                    value={slack.webhook_url}
                    onChange={(e) => setSlack({ ...slack, webhook_url: e.target.value })}
                    placeholder="https://hooks.slack.com/services/..."
                    required
                  />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Nom du canal d'affichage (Optionnel)">
                    <input
                      className={inputCls}
                      value={slack.channel_name}
                      onChange={(e) => setSlack({ ...slack, channel_name: e.target.value })}
                      placeholder="#support-live"
                    />
                  </Field>

                  <div className="flex flex-col justify-center space-y-2 pt-2">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                      <input
                        type="checkbox"
                        checked={slack.notify_on_escalation}
                        onChange={(e) => setSlack({ ...slack, notify_on_escalation: e.target.checked })}
                        className="rounded border-mist-300 text-lagoon-600"
                      />
                      <span>Alerter lors d&apos;une escalade vers un humain</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                      <input
                        type="checkbox"
                        checked={slack.notify_on_new_conversation}
                        onChange={(e) => setSlack({ ...slack, notify_on_new_conversation: e.target.checked })}
                        className="rounded border-mist-300 text-lagoon-600"
                      />
                      <span>Alerter à chaque nouvelle conversation</span>
                    </label>
                  </div>
                </div>
              </div>
            )}
          </Card>

          <div className="flex justify-end pt-2">
            <SaveButton busy={busy} />
          </div>
        </form>
      )}

      {/* ── 3. Onglet Zapier, Make & Webhooks ────────────────────────────────── */}
      {activeSubTab === 'webhooks' && (
        <Card className="space-y-3 p-5">
          <div className="flex items-start gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-600">
              <Icon name="webhooks" />
            </span>
            <div>
              <h4 className="text-sm font-semibold text-ink">Automatisation Zapier, Make & Webhooks Sortants</h4>
              <p className="mt-0.5 text-xs text-ink-500">
                Reliez Luminae à vos outils tiers via un webhook HTTPS signé (HMAC-SHA256) déclenché lors des escalades.
              </p>
            </div>
          </div>

          <p className="rounded-lg border border-mist-200 bg-mist-50 p-3 text-xs leading-relaxed text-ink-600">
            Configurez votre URL de webhook HTTPS et votre clé secrète HMAC dans l&apos;onglet dédié{' '}
            <strong className="font-semibold">« Webhooks & API »</strong> du menu de gauche.
          </p>
        </Card>
      )}
    </div>
  );
}

// Export de rétrocompatibilité
export const TelephonyPanel = IntegrationsPanel;
