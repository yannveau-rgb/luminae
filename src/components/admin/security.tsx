'use client';

/** Paramètres de sécurité, domaines autorisés, rétention et registre des demandes RGPD supervisées. */

import { useEffect, useState } from 'react';
import { Card, Field, FormNotice, SaveButton, SectionHeader, inputCls } from './parts';
import { type RgpdRequest } from '@/lib/rgpd-store';
import { Badge, Button, EmptyState } from '@/components/ui';
import { Icon } from '@/components/icons';
import { timeAgo } from '@/lib/utils';

export interface SecuritySettings {
  retention_days: number;
  allowed_domains: string;
  anonymize_ips: boolean;
  rate_limit_per_minute: number;
  block_disposable_emails: boolean;
}

const DEFAULT_SECURITY: SecuritySettings = {
  retention_days: 90,
  allowed_domains: '*',
  anonymize_ips: true,
  rate_limit_per_minute: 60,
  block_disposable_emails: true
};

export function SecurityPanel() {
  const [settings, setSettings] = useState<SecuritySettings>(DEFAULT_SECURITY);
  const [rgpdRequests, setRgpdRequests] = useState<RgpdRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [purgingId, setPurgingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/admin/advanced-settings?section=security', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .then((j) => {
        if (j.security) setSettings(j.security);
      })
      .catch(() => {});

    fetch('/api/admin/rgpd', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .then((j) => {
        if (Array.isArray(j.requests)) setRgpdRequests(j.requests);
      })
      .catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'security', data: settings })
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Paramètres de sécurité et RGPD enregistrés.' });
    } else {
      setNotice({ kind: 'error', text: 'Impossible d’enregistrer la sécurité.' });
    }
    setBusy(false);
  }

  async function executePurge(req: RgpdRequest, mode: 'anonymize' | 'purge_all' = 'anonymize') {
    const confirmMsg =
      mode === 'purge_all'
        ? `Confirmer la SUPPRESSION TOTALE (fiche, conversations, messages et pièces jointes) du visiteur « ${req.visitor_name} » ? Cette action est irréversible.`
        : `Confirmer l’anonymisation complète des données personnelles du visiteur « ${req.visitor_name} » ?`;
    if (!window.confirm(confirmMsg)) {
      return;
    }
    setPurgingId(req.id);
    try {
      const res = await fetch('/api/admin/rgpd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: req.id,
          visitorId: req.visitor_id,
          conversationId: req.conversation_id,
          mode
        })
      });
      const data = await res.json();
      if (res.ok) {
        setNotice({ kind: 'ok', text: data.message ?? 'Données purgées avec succès.' });
        // Rafraîchir la liste
        const ref = await fetch('/api/admin/rgpd');
        const j = await ref.json();
        if (Array.isArray(j.requests)) setRgpdRequests(j.requests);
      } else {
        setNotice({ kind: 'error', text: data.error ?? 'Erreur lors de la purge.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau.' });
    }
    setPurgingId(null);
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Sécurité, Domaines & Conformité RGPD"
        description="Garantissez la conformité RGPD (Droit à l'oubli supervisé), contrôlez les domaines autorisés et gérez le registre des demandes d'effacement."
      />

      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      {/* ── Registre des demandes RGPD supervisées ─────────────────────────── */}
      <Card className="p-5">
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-mist-200 pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Icon name="lock" className="h-4 w-4 text-ink-400" />
              <span>Registre des Demandes d&apos;Effacement RGPD (Droit à l&apos;Oubli)</span>
            </h2>
            <p className="mt-0.5 text-2xs text-ink-500">
              Demandes soumises par les visiteurs ayant renseigné leurs coordonnées. Chaque suppression doit être validée manuellement par un conseiller.
            </p>
          </div>
          <Badge tone="info" className="shrink-0">
            {rgpdRequests.filter((r) => r.status === 'pending').length} en attente
          </Badge>
        </div>

        {rgpdRequests.length === 0 ? (
          <EmptyState
            icon={<Icon name="shield" className="h-5 w-5" />}
            title="Aucune demande d’effacement RGPD en attente dans le registre."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-mist-200 text-2xs font-semibold uppercase tracking-wider text-ink-500">
                  <th className="pb-2">Visiteur</th>
                  <th className="pb-2">Date demande</th>
                  <th className="pb-2">Statut</th>
                  <th className="pb-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist-200">
                {rgpdRequests.map((r) => (
                  <tr key={r.id} className="hover:bg-mist-50/50">
                    <td className="py-3 font-medium text-ink">
                      <p className="font-semibold">{r.visitor_name || 'Visiteur'}</p>
                      <p className="font-mono text-2xs text-ink-500">{r.visitor_id}</p>
                    </td>
                    <td className="py-3 text-ink-500">
                      {new Date(r.requested_at).toLocaleDateString('fr-FR')} ({timeAgo(r.requested_at)})
                    </td>
                    <td className="py-3">
                      <Badge tone={r.status === 'pending' ? 'warning' : 'success'} dot>
                        {r.status === 'pending' ? 'En attente de purge' : `Purgé par ${r.processed_by ?? 'Agent'}`}
                      </Badge>
                    </td>
                    <td className="py-3 text-right">
                      {r.status === 'pending' ? (
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => executePurge(r, 'anonymize')}
                            disabled={purgingId === r.id}
                          >
                            {purgingId === r.id ? 'En cours…' : 'Anonymiser'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="danger"
                            onClick={() => executePurge(r, 'purge_all')}
                            disabled={purgingId === r.id}
                          >
                            {purgingId !== r.id && <Icon name="trash" className="h-3.5 w-3.5" />}
                            {purgingId === r.id ? 'Purge…' : 'Supprimer tout'}
                          </Button>
                        </div>
                      ) : (
                        <span className="text-2xs font-medium text-ink-500">Traité</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* ── Paramètres de politique de rétention & domaines ──────────────────── */}
      <form onSubmit={submit} className="space-y-5">
        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold text-ink">Politique de Rétention Automatique</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Purge automatique des conversations inactives"
              hint="Délai après lequel les messages et pièces jointes sont définitivement purgés."
            >
              <select
                className={inputCls}
                value={settings.retention_days >= 30 ? settings.retention_days : 365}
                onChange={(e) => setSettings((s) => ({ ...s, retention_days: Number(e.target.value) }))}
              >
                <option value={30}>30 jours (Recommandé DPO strict)</option>
                <option value={90}>90 jours (Standard)</option>
                <option value={180}>180 jours (6 mois)</option>
                <option value={365}>365 jours (1 an — Maximum recommandé CNIL)</option>
                <option value={730}>730 jours (2 ans — Archivage intermédiaire)</option>
              </select>
            </Field>

            <div className="flex flex-col justify-center pt-2">
              <label className="flex items-center gap-2.5 text-xs font-medium text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.anonymize_ips}
                  onChange={(e) => setSettings((s) => ({ ...s, anonymize_ips: e.target.checked }))}
                  className="h-4 w-4 rounded border-mist-300 accent-lagoon-600"
                />
                <span>Anonymiser automatiquement les adresses IP (Masquage du dernier octet)</span>
              </label>
            </div>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="mb-4 text-sm font-semibold text-ink">Contrôle d&apos;Origine & Domaines Autorisés</h2>
          <div className="space-y-4">
            <Field
              label="Liste des domaines autorisés (CORS / Embed Allowlist)"
              hint="Séparez les domaines par des virgules (ex: monsite.fr, app.monsite.fr). Utilisez * pour autoriser tous les domaines."
            >
              <input
                type="text"
                className={inputCls}
                value={settings.allowed_domains}
                onChange={(e) => setSettings((s) => ({ ...s, allowed_domains: e.target.value }))}
                placeholder="monsite.fr, app.monsite.fr"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Limite de requêtes par minute par IP (Anti-Spam)"
                hint="Bloque temporairement les visiteurs abusifs."
              >
                <input
                  type="number"
                  min={10}
                  max={300}
                  className={inputCls}
                  value={settings.rate_limit_per_minute}
                  onChange={(e) => setSettings((s) => ({ ...s, rate_limit_per_minute: Number(e.target.value) || 60 }))}
                />
              </Field>

              <div className="flex flex-col justify-center pt-2">
                <label className="flex items-center gap-2.5 text-xs font-medium text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.block_disposable_emails}
                    onChange={(e) => setSettings((s) => ({ ...s, block_disposable_emails: e.target.checked }))}
                    className="h-4 w-4 rounded border-mist-300 accent-lagoon-600"
                  />
                  <span>Refuser les e-mails jetables et temporaires sur le pré-chat</span>
                </label>
              </div>
            </div>
          </div>
        </Card>

        <div className="flex items-center gap-3">
          <SaveButton busy={busy} label="Enregistrer les paramètres de sécurité" />
        </div>
      </form>
    </div>
  );
}
