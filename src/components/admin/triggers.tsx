'use client';

/** Gestionnaire des messages proactifs et déclencheurs ciblés (Freshchat / Intercom style). */

import { useEffect, useState } from 'react';
import { Card, Field, FormNotice, SaveButton, SectionHeader, inputCls } from './parts';
import { Button, IconButton } from '@/components/ui';
import { Icon } from '@/components/icons';

export interface ProactiveTrigger {
  id: string;
  name: string;
  url_pattern: string;
  delay_seconds: number;
  message: string;
  enabled: boolean;
}

const DEFAULT_TRIGGERS: ProactiveTrigger[] = [
  {
    id: 'trg_pricing',
    name: 'Assistance Page Tarifs',
    url_pattern: '/tarifs',
    delay_seconds: 12,
    message: 'Bonjour ! Avez-vous une question sur nos forfaits ou sur le déploiement sur-mesure ?',
    enabled: true
  },
  {
    id: 'trg_demo',
    name: 'Aide à la réservation de démo',
    url_pattern: '/demo',
    delay_seconds: 8,
    message: 'Besoin d’aide pour planifier votre créneau avec notre équipe d’experts ?',
    enabled: true
  }
];

export function TriggersPanel({ botId }: { botId?: string | null } = {}) {
  const [triggers, setTriggers] = useState<ProactiveTrigger[]>(DEFAULT_TRIGGERS);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setNotice(null);
    const qs = botId ? `&botId=${encodeURIComponent(botId)}` : '';
    fetch(`/api/admin/advanced-settings?section=triggers${qs}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .then((j) => {
        setTriggers(Array.isArray(j.triggers) ? j.triggers : DEFAULT_TRIGGERS);
      })
      .catch(() => {
        setNotice({ kind: 'error', text: 'Impossible de charger les messages proactifs.' });
      });
  }, [botId]);

  function addTrigger() {
    const newTrg: ProactiveTrigger = {
      id: `trg_${Date.now()}`,
      name: 'Nouveau message proactif',
      url_pattern: '/',
      delay_seconds: 10,
      message: 'Bonjour ! Comment pouvons-nous vous aider aujourd’hui ?',
      enabled: true
    };
    setTriggers((prev) => [...prev, newTrg]);
  }

  function removeTrigger(id: string) {
    setTriggers((prev) => prev.filter((t) => t.id !== id));
  }

  function updateTrigger(id: string, patch: Partial<ProactiveTrigger>) {
    setTriggers((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch('/api/admin/advanced-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'triggers', data: triggers, ...(botId ? { botId } : {}) })
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Campagnes proactives enregistrées avec succès.' });
    } else {
      setNotice({ kind: 'error', text: 'Impossible d’enregistrer les déclencheurs.' });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit}>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <SectionHeader
          title="Messages Proactifs & Campagnes"
          description="Engagez automatiquement vos visiteurs avec un message contextualisé selon la page qu'ils consultent et leur temps passé."
        />
        <Button type="button" variant="primary" size="sm" onClick={addTrigger} className="self-start">
          <Icon name="plus" className="h-3.5 w-3.5" />
          Ajouter une règle
        </Button>
      </div>

      <div className="space-y-4">
        {triggers.map((t, idx) => (
          <Card key={t.id} className="relative">
            <div className="flex items-center justify-between border-b border-mist-200 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-mist-100 text-xs font-semibold tabular-nums text-ink">
                  {idx + 1}
                </span>
                <input
                  type="text"
                  value={t.name}
                  onChange={(e) => updateTrigger(t.id, { name: e.target.value })}
                  placeholder="Nom de la campagne"
                  className="border-b border-transparent bg-transparent text-xs font-semibold text-ink outline-none focus:border-lagoon-500"
                />
              </div>
              <div className="flex items-center gap-3">
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-600">
                  <input
                    type="checkbox"
                    checked={t.enabled}
                    onChange={(e) => updateTrigger(t.id, { enabled: e.target.checked })}
                    className="h-4 w-4 rounded border-mist-300 accent-lagoon-600"
                  />
                  <span>{t.enabled ? 'Actif' : 'Désactivé'}</span>
                </label>
                <IconButton
                  type="button"
                  onClick={() => removeTrigger(t.id)}
                  className="hover:bg-coral-50 hover:text-coral-600"
                  title="Supprimer cette campagne"
                  label="Supprimer cette campagne"
                >
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </IconButton>
              </div>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field
                label="Page cible (URL ou chemin)"
                hint="Ex: /tarifs, /contact ou * pour toutes les pages."
              >
                <input
                  type="text"
                  className={inputCls}
                  value={t.url_pattern}
                  onChange={(e) => updateTrigger(t.id, { url_pattern: e.target.value })}
                  placeholder="/tarifs"
                />
              </Field>

              <Field
                label="Délai d'apparition (secondes)"
                hint="Temps d'attente sur la page avant d'ouvrir la bulle."
              >
                <input
                  type="number"
                  min={1}
                  max={300}
                  className={inputCls}
                  value={t.delay_seconds}
                  onChange={(e) => updateTrigger(t.id, { delay_seconds: Number(e.target.value) || 5 })}
                />
              </Field>

              <div className="sm:col-span-2">
                <Field
                  label="Message proactif envoyé par l’assistant"
                  hint="Le visiteur recevra ce message dans le widget de façon engageante."
                >
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={t.message}
                    onChange={(e) => updateTrigger(t.id, { message: e.target.value })}
                    placeholder="Bonjour ! Comment puis-je vous aider ?"
                  />
                </Field>
              </div>
            </div>
          </Card>
        ))}

        {triggers.length === 0 && (
          <Card className="py-8 text-center">
            <p className="text-xs text-ink-500">Aucune campagne proactive configurée.</p>
            <Button type="button" variant="primary" size="sm" onClick={addTrigger} className="mt-3">
              <Icon name="plus" className="h-3.5 w-3.5" />
              Créer votre premier message proactif
            </Button>
          </Card>
        )}
      </div>

      <div className="mt-5 flex items-center gap-3">
        <SaveButton busy={busy} />
        <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />
      </div>
    </form>
  );
}
