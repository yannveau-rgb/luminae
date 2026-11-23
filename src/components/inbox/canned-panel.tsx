'use client';

/**
 * Gestion des réponses prédéfinies : bibliothèque insérable via « / » dans le
 * composeur. Un agent gère ses réponses personnelles ; un admin peut aussi
 * créer/éditer/supprimer les réponses partagées (visibles par toute l'équipe).
 * Utilisé en modale depuis l'inbox et en page pleine depuis l'admin.
 */

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { Badge, Button, IconButton, Notice, Input, Select, Textarea } from '@/components/ui';
import { Icon } from '@/components/icons';
import type { Agent, CannedResponse } from '@/lib/types';

interface FormState {
  id: string | null;
  title: string;
  shortcode: string;
  folder: string;
  content: string;
  visibility: 'personal' | 'shared';
}

const EMPTY = (isAdmin: boolean): FormState => ({
  id: null,
  title: '',
  shortcode: '',
  folder: 'Général',
  content: '',
  visibility: isAdmin ? 'shared' : 'personal'
});

export function CannedPanel({
  agent,
  variant = 'inline',
  onClose
}: {
  agent: Agent;
  variant?: 'inline' | 'modal';
  onClose?: () => void;
}) {
  const isAdmin = agent.role === 'admin';
  const [items, setItems] = useState<CannedResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/agent/canned', { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      setItems(j.canned ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (variant !== 'modal' || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variant, onClose]);

  function canEdit(c: CannedResponse): boolean {
    return c.visibility === 'shared' ? isAdmin : c.agent_id === agent.id;
  }

  function startEdit(c: CannedResponse) {
    setForm({
      id: c.id,
      title: c.title,
      shortcode: c.shortcode,
      folder: c.folder,
      content: c.content,
      visibility: c.visibility
    });
    setError(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError(null);
    const payload = {
      title: form.title,
      shortcode: form.shortcode,
      folder: form.folder,
      content: form.content,
      visibility: form.visibility
    };
    const res = await fetch(form.id ? `/api/agent/canned/${form.id}` : '/api/agent/canned', {
      method: form.id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      setForm(null);
      load();
    } else {
      setError(j.error ?? 'L’enregistrement a échoué.');
    }
    setBusy(false);
  }

  async function remove(id: string) {
    const res = await fetch(`/api/agent/canned/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setItems((list) => list.filter((c) => c.id !== id));
    } else {
      setError('La suppression a échoué.');
    }
  }

  const grouped = items.reduce<Record<string, CannedResponse[]>>((acc, c) => {
    (acc[c.folder] ??= []).push(c);
    return acc;
  }, {});

  const body = (
    <div>
      {!form ? (
        <>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-ui text-ink-500">
              {loading ? 'Chargement…' : `${items.length} réponse${items.length > 1 ? 's' : ''}`}
            </p>
            <Button type="button" variant="primary" size="sm" onClick={() => setForm(EMPTY(isAdmin))}>
              <Icon name="plus" className="h-3.5 w-3.5" />
              Nouvelle réponse
            </Button>
          </div>
          {error && (
            <div className="mb-3">
              <Notice kind="error">{error}</Notice>
            </div>
          )}

          {!loading && items.length === 0 && (
            <p className="rounded-xl border border-mist-300/70 bg-white p-6 text-center text-ui text-ink-500 shadow-card">
              Aucune réponse prédéfinie. Créez-en une pour l’insérer avec « / » dans le composeur.
            </p>
          )}

          <div className="space-y-5">
            {Object.entries(grouped).map(([folder, list]) => (
              <div key={folder}>
                <h4 className="mb-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-500">{folder}</h4>
                <ul className="space-y-1.5">
                  {list.map((c) => (
                    <li key={c.id} className="flex items-center gap-3 rounded-xl border border-mist-300/70 bg-white px-3.5 py-2.5 shadow-card">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="rounded-md bg-lagoon-50 px-1.5 py-0.5 font-mono text-2xs text-lagoon-700">
                            /{c.shortcode}
                          </span>
                          <p className="truncate text-ui font-medium text-ink">{c.title}</p>
                          <Badge tone={c.visibility === 'shared' ? 'info' : 'neutral'} className="shrink-0">
                            {c.visibility === 'shared' ? 'Partagée' : 'Personnelle'}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-ink-500">{c.content}</p>
                      </div>
                      {canEdit(c) && (
                        <div className="flex shrink-0 items-center gap-1">
                          <Button type="button" size="sm" variant="ghost" onClick={() => startEdit(c)}>
                            <Icon name="edit" className="h-3.5 w-3.5" />
                            Modifier
                          </Button>
                          <Button type="button" size="sm" variant="dangerGhost" onClick={() => remove(c.id)}>
                            <Icon name="trash" className="h-3.5 w-3.5" />
                            Supprimer
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      ) : (
        <form onSubmit={save}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-700">Titre</span>
                <Input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  required
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-700">Raccourci (après « / »)</span>
                <Input
                  className="font-mono"
                  value={form.shortcode}
                  onChange={(e) => setForm({ ...form, shortcode: e.target.value })}
                  placeholder="bienvenue"
                  required
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-700">Dossier</span>
                <Input
                  value={form.folder}
                  onChange={(e) => setForm({ ...form, folder: e.target.value })}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-700">Visibilité</span>
                <Select
                  value={form.visibility}
                  onChange={(e) => setForm({ ...form, visibility: e.target.value as 'personal' | 'shared' })}
                >
                  <option value="personal">Personnelle (moi uniquement)</option>
                  {isAdmin && <option value="shared">Partagée (toute l’équipe)</option>}
                </Select>
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink-700">
                Contenu — variables : <code className="rounded bg-mist-100 px-1 font-mono">{'{{contact}}'}</code>{' '}
                <code className="rounded bg-mist-100 px-1 font-mono">{'{{agent}}'}</code>
              </span>
              <Textarea
                rows={5}
                value={form.content}
                onChange={(e) => setForm({ ...form, content: e.target.value })}
                required
              />
            </label>
          </div>
          {error && (
            <div className="mt-3">
              <Notice kind="error">{error}</Notice>
            </div>
          )}
          <div className="mt-4 flex items-center gap-2">
            <Button type="submit" variant="primary" loading={busy} disabled={busy}>
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
            <Button type="button" onClick={() => setForm(null)}>
              Annuler
            </Button>
          </div>
        </form>
      )}
    </div>
  );

  if (variant === 'inline') {
    return (
      <div>
        <h3 className="mb-1 text-sm font-semibold text-ink">Réponses rapides</h3>
        <p className="mb-4 text-ui text-ink-500">
          Insérables dans le composeur avec « / » suivi du raccourci. Les réponses partagées sont visibles par toute
          l’équipe.
        </p>
        {body}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="canned-modal-title"
      className="fixed inset-0 z-50 flex items-start justify-end bg-ink-950/40 p-4"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose?.();
      }}
    >
      <div className="flex h-full w-full max-w-md flex-col overflow-hidden rounded-2xl border border-mist-300 bg-mist-100 shadow-panel">
        <div className="flex items-center justify-between border-b border-mist-300 bg-white px-5 py-4">
          <h3 id="canned-modal-title" className="text-sm font-semibold text-ink">
            Réponses rapides
          </h3>
          <IconButton type="button" onClick={onClose} aria-label="Fermer" label="Fermer">
            <Icon name="close" />
          </IconButton>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{body}</div>
      </div>
    </div>
  );
}
