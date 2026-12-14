'use client';

/**
 * Hub d'Intégrations & Connecteurs :
 * Quicktalk VoIP, E-commerce (Shopify / Stripe / WooCommerce), Alertes Slack / Discord,
 * Connecteurs CRM (HubSpot, Zapier, Make), Webhooks d'événements.
 */

import { useEffect, useState } from 'react';
import { Card, Field, FormNotice, SaveButton, SectionHeader, SkeletonCard, inputCls } from './parts';
import { Switch } from '@/components/ui';
import { Icon } from '@/components/icons';
import { WebhooksPanel } from './webhooks';
import {
  API_KEY_SCOPES,
  API_KEY_SCOPE_LABELS,
  type ApiKeyScope
} from '@/lib/api-keys-pure';
import {
  DEFAULT_EXTERNAL_VISITOR_CARD,
  type ExternalVisitorCardConfig
} from '@/lib/external-card-pure';

export interface TelephonySettings {
  enabled: boolean;
  phone_number: string;
  quicktalk_url: string;
  button_label: string;
  widget_display: 'header' | 'action_card' | 'both';
  enable_agent_click_to_call: boolean;
  hotline_provider?: 'ringover' | 'aircall' | 'ovh' | 'twilio' | '3cx' | 'generic';
  webhook_secret?: string;
}

export interface SlackIntegrationSettings {
  enabled: boolean;
  webhook_url: string;
  channel_name: string;
  notify_on_escalation: boolean;
  notify_on_new_conversation: boolean;
}

const DEFAULT_TELEPHONY: TelephonySettings = {
  enabled: false,
  phone_number: '',
  quicktalk_url: '',
  button_label: 'Appeler un conseiller',
  widget_display: 'both',
  enable_agent_click_to_call: true,
  hotline_provider: 'ringover',
  webhook_secret: ''
};

const DEFAULT_SLACK: SlackIntegrationSettings = {
  enabled: false,
  webhook_url: '',
  channel_name: '#support-live',
  notify_on_escalation: true,
  notify_on_new_conversation: false
};

export interface InboundEmailSettings {
  enabled: boolean;
  support_address: string;
  provider: 'resend' | 'postmark' | 'mailgun' | 'brevo' | 'generic';
  webhook_secret: string;
}

interface IntegrationBrand {
  id: string;
  name: string;
  slug: string;
}

function generateSecureHexSecret(prefix: string): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const DEFAULT_INBOUND_EMAIL: InboundEmailSettings = {
  enabled: false,
  support_address: 'support@votre-domaine.fr',
  provider: 'resend',
  webhook_secret: ''
};

export function IntegrationsPanel({ initialTab = 'telephony' }: { initialTab?: 'telephony' | 'email' | 'slack' | 'webhooks' | 'api' } = {}) {
  const [loading, setLoading] = useState(true);
  const [brands, setBrands] = useState<IntegrationBrand[]>([]);
  const [brandId, setBrandId] = useState<string>('');
  const [activeSubTab, setActiveSubTab] = useState<'telephony' | 'email' | 'slack' | 'webhooks' | 'api'>(initialTab);
  const [telephony, setTelephony] = useState<TelephonySettings>(DEFAULT_TELEPHONY);
  const [inboundEmail, setInboundEmail] = useState<InboundEmailSettings>(DEFAULT_INBOUND_EMAIL);
  const [slack, setSlack] = useState<SlackIntegrationSettings>(DEFAULT_SLACK);
  const [externalCard, setExternalCard] = useState<ExternalVisitorCardConfig>(DEFAULT_EXTERNAL_VISITOR_CARD);

  const [apiKeys, setApiKeys] = useState<Array<{
    id: string;
    name: string;
    key_prefix: string;
    brand_id: string | null;
    scopes: string[];
    last_used_at: string | null;
    revoked_at: string | null;
    created_at: string;
  }>>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyScopes, setNewKeyScopes] = useState<ApiKeyScope[]>(['conversations:read', 'notes:write', 'visitors:write']);
  const [newKeyBrandScoped, setNewKeyBrandScoped] = useState(false);
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [keyBusy, setKeyBusy] = useState(false);

  const [busy, setBusy] = useState(false);
  const [simulatingCall, setSimulatingCall] = useState(false);
  const [simulatingEmail, setSimulatingEmail] = useState(false);
  const [testingSlack, setTestingSlack] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/admin/brands', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const list: IntegrationBrand[] = (j?.brands ?? []).map((b: any) => ({
          id: b.id,
          name: b.name,
          slug: b.slug
        }));
        setBrands(list);
        if (list.length > 0) setBrandId((prev) => prev || list[0].id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setLoading(true);
    const qs = brandId ? `&brandId=${encodeURIComponent(brandId)}` : '';
    fetch(`/api/admin/advanced-settings?section=integrations${qs}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .then((j) => {
        setTelephony(j.telephony ? { ...DEFAULT_TELEPHONY, ...j.telephony } : DEFAULT_TELEPHONY);
        setInboundEmail(j.inbound_email ? { ...DEFAULT_INBOUND_EMAIL, ...j.inbound_email } : DEFAULT_INBOUND_EMAIL);
        setSlack(j.slack ? { ...DEFAULT_SLACK, ...j.slack } : DEFAULT_SLACK);
        setExternalCard(
          j.external_visitor_card
            ? { ...DEFAULT_EXTERNAL_VISITOR_CARD, ...j.external_visitor_card }
            : DEFAULT_EXTERNAL_VISITOR_CARD
        );
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [brandId]);

  useEffect(() => {
    if (activeSubTab !== 'api') return;
    fetch('/api/admin/api-keys', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Array.isArray(j?.keys)) setApiKeys(j.keys);
      })
      .catch(() => {});
  }, [activeSubTab]);

  const activeBrand = brands.find((b) => b.id === brandId) ?? null;
  const brandQuery = activeBrand?.slug ? `?brand=${encodeURIComponent(activeBrand.slug)}` : '';

  async function submitTelephony(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'telephony', data: telephony, ...(brandId ? { brandId } : {}) })
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Paramètres de téléphonie enregistrés avec succès.' });
    } else {
      setNotice({ kind: 'error', text: 'Impossible d’enregistrer la configuration.' });
    }
    setBusy(false);
  }

  function generateWebhookSecret() {
    setTelephony((prev) => ({ ...prev, webhook_secret: generateSecureHexSecret('lum_tel_') }));
  }

  async function simulateIncomingCall() {
    if (!telephony.webhook_secret?.trim()) {
      setNotice({
        kind: 'error',
        text: 'Générez ou saisissez d’abord un secret webhook et cliquez sur Enregistrer avant de simuler un appel.'
      });
      return;
    }
    setSimulatingCall(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/webhooks/telephony${brandQuery}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telephony-Secret': telephony.webhook_secret.trim()
        },
        body: JSON.stringify({
          provider: telephony.hotline_provider || 'hotline',
          direction: 'inbound',
          status: 'answered',
          caller_number: '+33612345678',
          caller_name: 'Appel test Hotline',
          agent_name: 'Conseiller Support',
          duration_seconds: 145,
          wait_seconds: 12
        })
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.ok) {
        setNotice({
          kind: 'ok',
          text: 'Appel test enregistré (2 min 25 s) ! Rendez-vous dans « Statistiques & Appels » pour le visualiser.'
        });
      } else {
        setNotice({ kind: 'error', text: j.error || 'Échec de la simulation d’appel.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors du test hotline.' });
    } finally {
      setSimulatingCall(false);
    }
  }

  async function submitInboundEmail(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'inbound_email', data: inboundEmail, ...(brandId ? { brandId } : {}) })
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Configuration de la boîte e-mail entrante enregistrée.' });
    } else {
      setNotice({ kind: 'error', text: 'Impossible d’enregistrer la boîte e-mail.' });
    }
    setBusy(false);
  }

  function generateEmailSecret() {
    setInboundEmail((prev) => ({ ...prev, webhook_secret: generateSecureHexSecret('lum_mail_') }));
  }

  async function simulateInboundEmail() {
    if (!inboundEmail.webhook_secret.trim()) {
      setNotice({ kind: 'error', text: 'Générez d’abord un secret et cliquez sur Enregistrer avant de simuler un e-mail.' });
      return;
    }
    setSimulatingEmail(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/webhooks/inbound-email${brandQuery}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Email-Secret': inboundEmail.webhook_secret.trim()
        },
        body: JSON.stringify({
          from: 'Camille Martin <camille.martin@exemple.fr>',
          subject: 'Question sur ma convocation d’examen',
          text: 'Bonjour, je n’arrive pas à télécharger ma convocation pour l’épreuve de demain matin. Pouvez-vous m’aider ?'
        })
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.ok) {
        setNotice({
          kind: 'ok',
          text: 'E-mail entrant simulé ! Un nouveau ticket #email est arrivé dans votre Boîte de réception.'
        });
      } else {
        setNotice({ kind: 'error', text: j.error || 'Échec de la simulation.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors du test e-mail.' });
    } finally {
      setSimulatingEmail(false);
    }
  }

  async function submitSlack(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'slack', data: slack, ...(brandId ? { brandId } : {}) })
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Paramètres de notification Slack / Discord enregistrés.' });
    } else {
      setNotice({ kind: 'error', text: 'Impossible d’enregistrer la configuration Slack.' });
    }
    setBusy(false);
  }

  async function testSlackWebhook() {
    if (!slack.webhook_url.trim()) {
      setNotice({ kind: 'error', text: 'Saisissez une URL Slack ou Discord valide avant de tester.' });
      return;
    }
    setTestingSlack(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/webhooks/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: slack.webhook_url.trim(), mode: 'slack' })
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.success) {
        setNotice({ kind: 'ok', text: `Notification de test envoyée sur Slack / Discord (HTTP ${j.status}).` });
      } else {
        setNotice({ kind: 'error', text: j.error ?? 'Échec de l’envoi vers Slack / Discord.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors du test Slack / Discord.' });
    } finally {
      setTestingSlack(false);
    }
  }

  async function submitExternalCard(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        section: 'external_visitor_card',
        data: externalCard,
        ...(brandId ? { brandId } : {})
      })
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      if (j.external_visitor_card) setExternalCard(j.external_visitor_card);
      setNotice({ kind: 'ok', text: 'Carte externe de la fiche visiteur enregistrée.' });
    } else {
      setNotice({ kind: 'error', text: j.error || 'Impossible d’enregistrer la carte externe.' });
    }
    setBusy(false);
  }

  async function createApiKey(e: React.FormEvent) {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setKeyBusy(true);
    setNotice(null);
    setCreatedRawKey(null);
    try {
      const res = await fetch('/api/admin/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newKeyName.trim(),
          scopes: newKeyScopes,
          ...(newKeyBrandScoped && brandId ? { brand_id: brandId } : {})
        })
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.key) {
        setApiKeys((prev) => [j.key, ...prev]);
        setCreatedRawKey(j.raw_key ?? null);
        setNewKeyName('');
        setNotice({ kind: 'ok', text: 'Clé API créée. Copiez-la maintenant : elle ne sera plus affichée.' });
      } else {
        setNotice({ kind: 'error', text: j.error || 'Création de clé impossible.' });
      }
    } finally {
      setKeyBusy(false);
    }
  }

  async function revokeApiKey(id: string) {
    setKeyBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        setApiKeys((prev) => prev.map((k) => (k.id === id ? { ...k, revoked_at: j.revoked_at || new Date().toISOString() } : k)));
        setNotice({ kind: 'ok', text: 'Clé API révoquée.' });
      } else {
        setNotice({ kind: 'error', text: j.error || 'Révocation impossible.' });
      }
    } finally {
      setKeyBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="animate-fade-in space-y-5">
        <SectionHeader
          title="Intégrations & Connecteurs"
          description="Connectez Luminae à votre téléphonie (appel direct), vos alertes d’équipe (Slack / Discord) et vos automatisations (Zapier, Make, Webhooks)."
        />
        <SkeletonCard rows={3} />
        <SkeletonCard rows={3} />
      </div>
    );
  }

  return (
    <div className="animate-fade-in space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SectionHeader
          title="Intégrations & Connecteurs"
          description="Connectez Luminae à votre téléphonie (appel direct), vos alertes d’équipe (Slack / Discord) et vos automatisations (Zapier, Make, Webhooks)."
        />
        {brands.length > 0 && (
          <div className="flex items-center gap-2 rounded-xl border border-mist-200 bg-white px-3 py-1.5 shadow-card">
            <span className="text-2xs font-semibold text-ink-500">Marque :</span>
            <select
              aria-label="Marque pour les intégrations"
              value={brandId}
              onChange={(e) => {
                setBrandId(e.target.value);
                setNotice(null);
              }}
              className="rounded-lg border border-mist-300 bg-white px-2.5 py-1 text-xs font-medium text-ink outline-none focus:border-lagoon-500"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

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
          <span>Téléphonie &amp; Appel</span>
          {telephony.enabled && (
            <span className="rounded-full bg-white/20 px-1.5 text-2xs">Actif</span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'email'}
          onClick={() => setActiveSubTab('email')}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            activeSubTab === 'email'
              ? 'bg-lagoon-600 text-white'
              : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
          }`}
        >
          <Icon name="mail" className="h-3.5 w-3.5" />
          <span>Boîte e-mail entrante</span>
          {inboundEmail.enabled && (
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
          <span>Zapier, Make & Webhooks</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'api'}
          onClick={() => setActiveSubTab('api')}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            activeSubTab === 'api'
              ? 'bg-lagoon-600 text-white'
              : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
          }`}
        >
          <Icon name="integrations" className="h-3.5 w-3.5" />
          <span>API REST &amp; Fiche visiteur</span>
          {externalCard.enabled && (
            <span className="rounded-full bg-white/20 px-1.5 text-2xs">Actif</span>
          )}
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
                  label="Lien d’appel web ou page de rappel (Optionnel)"
                  hint="URL de votre standard web ou page de prise de rendez-vous téléphonique (ex: https://...)"
                >
                  <input
                    className={inputCls}
                    value={telephony.quicktalk_url}
                    onChange={(e) => setTelephony({ ...telephony, quicktalk_url: e.target.value })}
                    placeholder="https://..."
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

          {/* Connecteur Hotline existante (Webhook entrant → Statistiques d'appels) */}
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h4 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <Icon name="phone" className="h-4 w-4 text-lagoon-600" />
                  <span>Connecteur Hotline existante (Suivi &amp; Statistiques d’appels)</span>
                </h4>
                <p className="mt-0.5 text-xs text-ink-500">
                  Branchez votre standard téléphonique actuel (Ringover, Quicktalk, Aircall, OVH Télécom, Twilio, 3CX…) pour
                  remonter automatiquement chaque appel, qui a répondu, la durée et le temps d’attente dans Luminae.
                </p>
              </div>
              <button
                type="button"
                disabled={simulatingCall}
                onClick={simulateIncomingCall}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-lagoon-300 bg-lagoon-50 px-3 text-xs font-semibold text-lagoon-700 hover:bg-lagoon-100 disabled:opacity-50"
              >
                <Icon name="play" className="h-3.5 w-3.5" />
                <span>{simulatingCall ? 'Envoi…' : 'Simuler un appel test'}</span>
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Solution téléphonique / Hotline">
                <select
                  value={telephony.hotline_provider ?? 'ringover'}
                  onChange={(e) =>
                    setTelephony({
                      ...telephony,
                      hotline_provider: e.target.value as TelephonySettings['hotline_provider']
                    })
                  }
                  className={inputCls}
                >
                  <option value="ringover">Ringover / Quicktalk</option>
                  <option value="aircall">Aircall</option>
                  <option value="ovh">OVH Télécom</option>
                  <option value="twilio">Twilio</option>
                  <option value="3cx">3CX</option>
                  <option value="generic">Autre standard (Webhook JSON générique)</option>
                </select>
              </Field>

              <Field
                label="URL de réception Webhook (à coller dans votre hotline)"
                hint="Méthode POST — accepte JSON ou form-urlencoded (Twilio)"
              >
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={
                      typeof window !== 'undefined'
                        ? `${window.location.origin}/api/webhooks/telephony${brandQuery}`
                        : `https://luminae.vercel.app/api/webhooks/telephony${brandQuery}`
                    }
                    className={`${inputCls} font-mono text-2xs`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const url =
                        typeof window !== 'undefined'
                          ? `${window.location.origin}/api/webhooks/telephony${brandQuery}`
                          : `https://luminae.vercel.app/api/webhooks/telephony${brandQuery}`;
                      navigator.clipboard?.writeText(url).catch(() => {});
                      setNotice({ kind: 'ok', text: 'URL du webhook téléphonie copiée.' });
                    }}
                    className="shrink-0 rounded-lg border border-mist-300 bg-white px-2.5 text-xs font-medium text-ink-700 hover:bg-mist-50"
                  >
                    Copier
                  </button>
                </div>
              </Field>
            </div>

            <Field
              label="Secret d’authentification (en-tête X-Telephony-Secret ou Authorization: Bearer …)"
              hint="Cliquez sur « Enregistrer » juste en dessous après avoir généré le secret."
            >
              <div className="flex gap-2">
                <input
                  type="text"
                  value={telephony.webhook_secret ?? ''}
                  onChange={(e) => setTelephony({ ...telephony, webhook_secret: e.target.value })}
                  placeholder="lum_tel_..."
                  className={`${inputCls} font-mono text-xs`}
                />
                <button
                  type="button"
                  onClick={generateWebhookSecret}
                  className="shrink-0 rounded-lg border border-mist-300 bg-mist-50 px-3 text-xs font-semibold text-ink-700 hover:bg-mist-100"
                >
                  Générer
                </button>
              </div>
            </Field>

            <div className="rounded-xl border border-mist-200 bg-mist-50/70 p-3 text-[11px] text-ink-600">
              <p className="font-semibold text-ink">Champs JSON reconnus automatiquement :</p>
              <code className="mt-1 block font-mono text-[10px] text-ink-700">
                {'{ "direction": "inbound", "status": "answered|missed", "caller_number": "+336...", "agent_email": "alice@ecole.fr", "agent_name": "Alice", "duration_seconds": 180, "wait_seconds": 14 }'}
              </code>
            </div>
          </Card>

          <div className="flex justify-end pt-2">
            <SaveButton busy={busy} />
          </div>
        </form>
      )}

      {/* ── 1b. Onglet Boîte e-mail entrante ──────────────────────────────── */}
      {activeSubTab === 'email' && (
        <form onSubmit={submitInboundEmail} className="space-y-4">
          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h4 className="flex items-center gap-2 text-sm font-bold text-ink">
                  <Icon name="mail" className="h-4 w-4 text-lagoon-600" />
                  <span>Boîte e-mail entrante (E-mails → Tickets Inbox)</span>
                </h4>
                <p className="mt-0.5 text-xs text-ink-500">
                  Recevez vos e-mails clients (ex. <code>support@votre-domaine.fr</code>) directement dans la Boîte de
                  réception Luminae. Quand un conseiller répond, la réponse repart automatiquement par e-mail.
                </p>
              </div>
              <button
                type="button"
                disabled={simulatingEmail}
                onClick={simulateInboundEmail}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-lagoon-300 bg-lagoon-50 px-3 text-xs font-semibold text-lagoon-700 hover:bg-lagoon-100 disabled:opacity-50"
              >
                <Icon name="play" className="h-3.5 w-3.5" />
                <span>{simulatingEmail ? 'Envoi…' : 'Simuler un e-mail entrant'}</span>
              </button>
            </div>

            <Switch
              checked={inboundEmail.enabled}
              onChange={(v) => setInboundEmail({ ...inboundEmail, enabled: v })}
              label="Activer la réception d’e-mails dans l’Inbox"
              description="Crée ou rattache automatiquement chaque e-mail entrant au contact correspondant avec le tag #email."
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Adresse de support affichée" hint="Ex. support@votre-ecole.fr">
                <input
                  type="email"
                  value={inboundEmail.support_address}
                  onChange={(e) => setInboundEmail({ ...inboundEmail, support_address: e.target.value })}
                  className={inputCls}
                />
              </Field>
              <Field label="Passerelle e-mail entrante">
                <select
                  value={inboundEmail.provider}
                  onChange={(e) =>
                    setInboundEmail({ ...inboundEmail, provider: e.target.value as InboundEmailSettings['provider'] })
                  }
                  className={inputCls}
                >
                  <option value="resend">Resend Inbound</option>
                  <option value="postmark">Postmark Inbound</option>
                  <option value="mailgun">Mailgun Routes</option>
                  <option value="brevo">Brevo Inbound</option>
                  <option value="generic">Zapier / Make / Webhook JSON</option>
                </select>
              </Field>
            </div>

            <Field
              label="URL de réception Webhook (à configurer chez votre fournisseur e-mail)"
              hint="Méthode POST — accepte JSON, multipart ou form-urlencoded"
            >
              <div className="flex gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/api/webhooks/inbound-email${brandQuery}`
                      : `https://luminae.vercel.app/api/webhooks/inbound-email${brandQuery}`
                  }
                  className={`${inputCls} font-mono text-2xs`}
                />
                <button
                  type="button"
                  onClick={() => {
                    const url =
                      typeof window !== 'undefined'
                        ? `${window.location.origin}/api/webhooks/inbound-email${brandQuery}`
                        : `https://luminae.vercel.app/api/webhooks/inbound-email${brandQuery}`;
                    navigator.clipboard?.writeText(url).catch(() => {});
                    setNotice({ kind: 'ok', text: 'URL du webhook e-mail copiée.' });
                  }}
                  className="shrink-0 rounded-lg border border-mist-300 bg-white px-2.5 text-xs font-medium text-ink-700 hover:bg-mist-50"
                >
                  Copier
                </button>
              </div>
            </Field>

            <Field
              label="Secret d’authentification (en-tête X-Email-Secret ou Authorization: Bearer …)"
              hint="Cliquez sur « Enregistrer » ci-dessous après avoir généré le secret."
            >
              <div className="flex gap-2">
                <input
                  type="text"
                  value={inboundEmail.webhook_secret}
                  onChange={(e) => setInboundEmail({ ...inboundEmail, webhook_secret: e.target.value })}
                  placeholder="lum_mail_..."
                  className={`${inputCls} font-mono text-xs`}
                />
                <button
                  type="button"
                  onClick={generateEmailSecret}
                  className="shrink-0 rounded-lg border border-mist-300 bg-mist-50 px-3 text-xs font-semibold text-ink-700 hover:bg-mist-100"
                >
                  Générer
                </button>
              </div>
            </Field>
          </Card>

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

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            {slack.webhook_url.trim() && (
              <button
                type="button"
                disabled={testingSlack}
                onClick={testSlackWebhook}
                className="btn-moment btn-moment-secondary inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
              >
                <Icon name="send" className="h-3.5 w-3.5" />
                <span>{testingSlack ? 'Test en cours…' : 'Tester l’alerte Slack / Discord'}</span>
              </button>
            )}
            <SaveButton busy={busy} />
          </div>
        </form>
      )}

      {/* ── 3. Onglet Zapier, Make & Webhooks ────────────────────────────────── */}
      {activeSubTab === 'webhooks' && <WebhooksPanel brandId={brandId || undefined} />}

      {/* ── 4. Onglet API REST & Carte externe fiche visiteur ──────────────────── */}
      {activeSubTab === 'api' && (
        <div className="space-y-6">
          <Card className="space-y-4 p-5">
            <div>
              <h3 className="text-sm font-semibold text-ink">Clés API REST externes (<code className="font-mono text-xs">/api/v1/*</code>)</h3>
              <p className="mt-0.5 text-xs text-ink-500">
                Authentifiez vos outils internes (CRM, ERP, scripts) via <code className="rounded bg-mist-100 px-1 font-mono text-[11px]">Authorization: Bearer lum_sk_...</code> pour lire les conversations, écrire des notes internes ou mettre à jour un visiteur.
              </p>
            </div>

            {createdRawKey && (
              <div className="rounded-xl border border-lagoon-300 bg-lagoon-50 p-3.5">
                <p className="text-xs font-semibold text-lagoon-700">
                  Nouvelle clé générée (copiez-la maintenant, elle ne pourra plus être affichée) :
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <code className="flex-1 break-all rounded-lg border border-lagoon-200 bg-white px-2.5 py-1.5 font-mono text-xs text-ink">
                    {createdRawKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(createdRawKey);
                      setNotice({ kind: 'ok', text: 'Clé copiée dans le presse-papiers.' });
                    }}
                    className="rounded-lg bg-lagoon-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-lagoon-700"
                  >
                    Copier
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={createApiKey} className="space-y-3 rounded-xl border border-mist-200 bg-mist-50/70 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nom de la clé">
                  <input
                    className={inputCls}
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="Ex. Back-office CRM, Script facturation…"
                    maxLength={80}
                    required
                  />
                </Field>
                <div className="flex items-end pb-1.5">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                    <input
                      type="checkbox"
                      checked={newKeyBrandScoped}
                      onChange={(e) => setNewKeyBrandScoped(e.target.checked)}
                      className="rounded border-mist-300 text-lagoon-600"
                    />
                    <span>Restreindre à la marque sélectionnée</span>
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                {API_KEY_SCOPES.map((sc) => {
                  const checked = newKeyScopes.includes(sc);
                  return (
                    <label key={sc} className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-700">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setNewKeyScopes((prev) => Array.from(new Set([...prev, sc])));
                          } else {
                            setNewKeyScopes((prev) => {
                              const next = prev.filter((x) => x !== sc);
                              return next.length > 0 ? next : prev;
                            });
                          }
                        }}
                        className="rounded border-mist-300 text-lagoon-600"
                      />
                      <span>{API_KEY_SCOPE_LABELS[sc]}</span>
                    </label>
                  );
                })}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={keyBusy || !newKeyName.trim()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-lagoon-600 px-3.5 text-xs font-semibold text-white hover:bg-lagoon-700 disabled:opacity-50"
                >
                  <Icon name="plus" className="h-3.5 w-3.5" />
                  <span>Générer une clé API</span>
                </button>
              </div>
            </form>

            {apiKeys.length > 0 && (
              <div className="divide-y divide-mist-200 rounded-xl border border-mist-200 bg-white">
                {apiKeys.map((k) => (
                  <div key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{k.name}</span>
                        <code className="rounded bg-mist-100 px-1.5 py-0.5 font-mono text-[11px] text-ink-600">
                          {k.key_prefix}…
                        </code>
                        {k.revoked_at && (
                          <span className="rounded-md border border-coral-300 bg-coral-50 px-1.5 py-0.5 text-[10px] font-semibold text-coral-600">
                            Révoquée
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-ink-500">
                        Droits : {(k.scopes ?? []).join(', ')} ·{' '}
                        {k.last_used_at
                          ? `Dernier appel : ${new Date(k.last_used_at).toLocaleString('fr-FR')}`
                          : 'Jamais utilisée'}
                      </p>
                    </div>
                    {!k.revoked_at && (
                      <button
                        type="button"
                        disabled={keyBusy}
                        onClick={() => revokeApiKey(k.id)}
                        className="rounded-lg border border-coral-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-coral-600 hover:bg-coral-50 disabled:opacity-50"
                      >
                        Révoquer
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-mist-200 bg-mist-50 p-3 text-[11px] text-ink-600">
              <p className="font-semibold text-ink">Endpoints disponibles :</p>
              <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                <li>GET /api/v1/conversations?status=waiting&amp;external_id=...</li>
                <li>GET /api/v1/conversations/:id</li>
                <li>POST /api/v1/conversations/:id/notes &#123; &quot;content&quot;: &quot;...&quot; &#125;</li>
                <li>PATCH /api/v1/visitors/:id &#123; &quot;email&quot;, &quot;external_id&quot;, &quot;custom_data&quot; &#125;</li>
              </ul>
            </div>
          </Card>

          <form onSubmit={submitExternalCard} className="space-y-4">
            <Card className="space-y-4 p-5">
              <Switch
                checked={externalCard.enabled}
                onChange={(v) => setExternalCard((prev) => ({ ...prev, enabled: v }))}
                label="Carte métier externe dans la fiche visiteur (iframe)"
                description="Affiche une page HTTPS de votre back-office directement dans le panneau latéral du conseiller."
              />

              {externalCard.enabled && (
                <div className="grid gap-3 border-t border-mist-200 pt-4 sm:grid-cols-2">
                  <Field label="Titre de la carte">
                    <input
                      className={inputCls}
                      value={externalCard.title}
                      onChange={(e) => setExternalCard((prev) => ({ ...prev, title: e.target.value }))}
                      placeholder="Fiche client CRM"
                      maxLength={80}
                    />
                  </Field>
                  <Field label="Hauteur d’affichage (px)" hint="Entre 160 et 600 px">
                    <input
                      type="number"
                      min={160}
                      max={600}
                      className={inputCls}
                      value={externalCard.height}
                      onChange={(e) =>
                        setExternalCard((prev) => ({
                          ...prev,
                          height: Math.max(160, Math.min(600, Number(e.target.value) || 280))
                        }))
                      }
                    />
                  </Field>
                  <div className="sm:col-span-2">
                    <Field
                      label="URL HTTPS modèle"
                      hint="Variables disponibles : {{visitor_id}}, {{external_id}}, {{email}}, {{conversation_id}}"
                    >
                      <input
                        type="url"
                        className={inputCls}
                        value={externalCard.url_template}
                        onChange={(e) => setExternalCard((prev) => ({ ...prev, url_template: e.target.value }))}
                        placeholder="https://backoffice.votre-site.fr/support/carte?email={{email}}&uid={{external_id}}"
                        required
                      />
                    </Field>
                  </div>
                </div>
              )}
            </Card>
            <div className="flex justify-end">
              <SaveButton busy={busy} />
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// Export de rétrocompatibilité
export const TelephonyPanel = IntegrationsPanel;
