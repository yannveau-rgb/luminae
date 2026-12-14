'use client';

/** Gestionnaire des webhooks sortants et intégrations (Zapier, Slack, Make, HubSpot). */

import { useEffect, useState } from 'react';
import { Card, Field, FormNotice, SaveButton, SectionHeader, inputCls } from './parts';
import { Button } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';

export interface WebhookSettings {
  url: string;
  secret: string;
  enabled: boolean;
  events: string[];
}

const AVAILABLE_EVENTS = [
  { id: 'conversation.created', label: 'Nouvelle conversation initiée par un visiteur' },
  { id: 'conversation.escalated', label: 'Escalade vers un agent humain demandée' },
  { id: 'conversation.resolved', label: 'Conversation clôturée / résolue' },
  { id: 'message.visitor', label: 'Nouveau message envoyé par le visiteur' },
  { id: 'feedback.submitted', label: 'Évaluation satisfaction (Pouce haut / bas) reçue' }
];

function generateWebhookSecret(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return 'whsec_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const DEFAULT_WEBHOOK: WebhookSettings = {
  url: '',
  secret: '',
  enabled: false,
  events: ['conversation.escalated', 'conversation.resolved']
};

export function WebhooksPanel({ brandId }: { brandId?: string } = {}) {
  const [settings, setSettings] = useState<WebhookSettings>(() => ({
    ...DEFAULT_WEBHOOK,
    secret: generateWebhookSecret()
  }));
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{ success: boolean; status?: number; message: string } | null>(null);

  useEffect(() => {
    setNotice(null);
    setTestResult(null);
    const qs = brandId ? `&brandId=${encodeURIComponent(brandId)}` : '';
    fetch(`/api/admin/advanced-settings?section=webhooks${qs}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .then((j) => {
        if (j.webhooks) {
          setSettings({
            ...DEFAULT_WEBHOOK,
            ...j.webhooks,
            secret: j.webhooks.secret || generateWebhookSecret()
          });
        } else {
          setSettings({ ...DEFAULT_WEBHOOK, secret: generateWebhookSecret() });
        }
      })
      .catch(() => {});
  }, [brandId]);

  function toggleEvent(evtId: string) {
    setSettings((s) => {
      const exists = s.events.includes(evtId);
      return {
        ...s,
        events: exists ? s.events.filter((e) => e !== evtId) : [...s.events, evtId]
      };
    });
  }

  async function testWebhook() {
    if (!settings.url) {
      setTestResult({ success: false, message: 'Veuillez saisir une URL de webhook valide.' });
      return;
    }
    setTestBusy(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/admin/webhooks/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: settings.url, secret: settings.secret })
      });
      const j = await res.json();
      if (res.ok && j.success) {
        setTestResult({ success: true, status: j.status, message: `Ping réussi ! Code HTTP ${j.status}` });
      } else {
        setTestResult({ success: false, status: j.status, message: j.error || 'Échec de la transmission du ping.' });
      }
    } catch {
      setTestResult({ success: false, message: 'Erreur réseau lors de l’envoi du test.' });
    }
    setTestBusy(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (settings.url.trim() && settings.secret.trim().length < 16) {
      setNotice({
        kind: 'error',
        text: 'Un secret de signature d’au moins 16 caractères est requis : sans lui, les appels partent sans signature vérifiable.'
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'webhooks', data: settings, ...(brandId ? { brandId } : {}) })
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Paramètres du webhook enregistrés avec succès.' });
    } else {
      setNotice({ kind: 'error', text: j.error ?? 'Impossible d’enregistrer le webhook.' });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit}>
      <SectionHeader
        title="Webhooks & Intégrations API"
        description="Connectez Luminae à vos outils métiers (Zapier, Make, Slack, CRM, bases de données) en recevant des événements HTTP POST en temps réel."
      />

      <div className="space-y-5">
        <Card>
          <div className="flex items-center justify-between border-b border-mist-200 pb-4">
            <div>
              <h2 className="text-sm font-semibold text-ink">Statut du Webhook Sortant</h2>
              <p className="text-xs text-ink-500">Transmettre les événements vers votre serveur ou plateforme d’automatisation.</p>
            </div>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(e) => setSettings((s) => ({ ...s, enabled: e.target.checked }))}
                className="h-4 w-4 rounded border-mist-300 accent-lagoon-600"
              />
              <span className="text-xs font-semibold text-ink">
                {settings.enabled ? 'Actif' : 'Inactif'}
              </span>
            </label>
          </div>

          <div className="mt-4 space-y-4">
            <Field
              label="URL Endpoint (HTTPS)"
              hint="L'adresse qui recevra les requêtes POST JSON signées."
            >
              <input
                type="url"
                className={inputCls}
                placeholder="https://hooks.zapier.com/hooks/catch/..."
                value={settings.url}
                onChange={(e) => setSettings((s) => ({ ...s, url: e.target.value }))}
              />
            </Field>

            <Field
              label="Clé Secrète de Signature (HMAC SHA-256)"
              hint="Incluse dans l'en-tête X-Luminae-Signature pour authentifier l'expéditeur."
            >
              <div className="flex gap-2">
                <input
                  type="text"
                  className={inputCls}
                  value={settings.secret}
                  onChange={(e) => setSettings((s) => ({ ...s, secret: e.target.value }))}
                />
                <Button
                  type="button"
                  onClick={() =>
                    setSettings((s) => ({
                      ...s,
                      secret: generateWebhookSecret()
                    }))
                  }
                  className="shrink-0 self-start"
                >
                  <Icon name="refresh" className="h-3.5 w-3.5" />
                  Régénérer
                </Button>
              </div>
            </Field>
          </div>

          <div className="mt-4 flex items-center gap-3">
            <Button type="button" size="sm" onClick={testWebhook} loading={testBusy} disabled={testBusy || !settings.url}>
              {!testBusy && <Icon name="send" className="h-3.5 w-3.5" />}
              {testBusy ? 'Envoi du ping…' : 'Envoyer un payload de test'}
            </Button>
            {testResult && (
              <span
                className={cn('text-xs font-medium', testResult.success ? 'text-lagoon-700' : 'text-coral-600')}
              >
                {testResult.message}
              </span>
            )}
          </div>
        </Card>

        <Card>
          <h2 className="mb-4 text-sm font-semibold text-ink">Événements Déclencheurs</h2>
          <div className="space-y-2.5">
            {AVAILABLE_EVENTS.map((evt) => {
              const active = settings.events.includes(evt.id);
              return (
                <label
                  key={evt.id}
                  className={cn(
                    'flex cursor-pointer items-center justify-between rounded-lg border p-3 transition-colors',
                    active ? 'border-lagoon-200/80 bg-lagoon-50' : 'border-mist-200 bg-white hover:bg-mist-50'
                  )}
                >
                  <div>
                    <p className="font-mono text-xs font-semibold text-ink">{evt.id}</p>
                    <p className="text-2xs text-ink-500">{evt.label}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={() => toggleEvent(evt.id)}
                    className="h-4 w-4 rounded border-mist-300 accent-lagoon-600"
                  />
                </label>
              );
            })}
          </div>
        </Card>
      </div>

      <div className="mt-5 flex items-center gap-3">
        <SaveButton busy={busy} />
        <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />
      </div>
    </form>
  );
}
