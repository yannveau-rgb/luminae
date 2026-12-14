'use client';

/** Gestion de l'équipe : rôles, disponibilité, création et suppression de membres. */

import { useCallback, useEffect, useState } from 'react';
import type { Agent } from '@/lib/types';
import { Card, FormNotice, SectionHeader, SkeletonList, inputCls } from './parts';
import { cn } from '@/lib/utils';
import { Badge, Button, IconButton, Notice } from '@/components/ui';
import { Icon } from '@/components/icons';

function generateSecurePassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#$%&*';
  let pwd = '';
  for (let i = 0; i < 12; i++) {
    pwd += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pwd;
}

export function TeamPanel({ selfId }: { selfId: string }) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [brands, setBrands] = useState<Array<{ id: string; name: string; primary_color: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Modale d'ajout
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<'agent' | 'admin'>('agent');
  const [newBrandScope, setNewBrandScope] = useState<'all' | 'restricted'>('all');
  const [newBrandIds, setNewBrandIds] = useState<string[]>([]);
  const [newPassword, setNewPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  // Modale de confirmation de suppression
  const [agentToDelete, setAgentToDelete] = useState<Agent | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [agRes, brRes] = await Promise.all([
      fetch('/api/admin/agents', { cache: 'no-store' }),
      fetch('/api/admin/brands', { cache: 'no-store' })
    ]);
    if (agRes.ok) {
      const j = await agRes.json();
      setAgents(j.agents ?? []);
    }
    if (brRes.ok) {
      const bj = await brRes.json();
      setBrands(bj.brands ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function patch(id: string, changes: Record<string, unknown>, okText: string) {
    setNotice(null);
    const res = await fetch('/api/admin/agents', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...changes })
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      setAgents((list) => list.map((a) => (a.id === id ? { ...a, ...j.agent } : a)));
      setNotice({ kind: 'ok', text: okText });
    } else {
      setNotice({ kind: 'error', text: j.error ?? 'La mise à jour a échoué.' });
    }
  }

  async function handleCreateAgent(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    setCreating(true);

    const res = await fetch('/api/admin/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: newEmail,
        password: newPassword,
        full_name: newFullName,
        role: newRole,
        brand_access_scope: newRole === 'admin' ? 'all' : newBrandScope,
        brand_ids: newRole === 'admin' || newBrandScope === 'all' ? [] : newBrandIds
      })
    });

    const j = await res.json().catch(() => ({}));
    setCreating(false);

    if (res.ok && j.agent) {
      setAgents((list) => [...list, j.agent]);
      setNotice({ kind: 'ok', text: `Membre ${j.agent.full_name || j.agent.email} créé avec succès.` });
      setAddModalOpen(false);
      setNewFullName('');
      setNewEmail('');
      setNewPassword('');
      setNewRole('agent');
      setNewBrandScope('all');
      setNewBrandIds([]);
    } else {
      setAddError(j.error ?? 'Impossible de créer le membre.');
    }
  }

  async function handleDeleteAgent() {
    if (!agentToDelete) return;
    setDeleteError(null);
    setDeleting(true);

    const res = await fetch(`/api/admin/agents?id=${agentToDelete.id}`, {
      method: 'DELETE'
    });
    const j = await res.json().catch(() => ({}));
    setDeleting(false);

    if (res.ok) {
      setAgents((list) => list.filter((a) => a.id !== agentToDelete.id));
      setNotice({ kind: 'ok', text: `Membre ${agentToDelete.full_name || agentToDelete.email} supprimé.` });
      setAgentToDelete(null);
    } else {
      setDeleteError(j.error ?? 'La suppression a échoué.');
    }
  }

  if (loading) return <p className="text-ui text-ink-500">Chargement…</p>;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <SectionHeader
          title="Équipe"
          description="Création, rôles, disponibilité et suppression des membres de l'équipe."
        />
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={() => {
            setAddError(null);
            setNewPassword(generateSecurePassword());
            setAddModalOpen(true);
          }}
        >
          <Icon name="plus" className="h-3.5 w-3.5" />
          Ajouter un membre
        </Button>
      </div>

      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      {loading && <div className="mt-3"><SkeletonList count={3} /></div>}

      <div className="mt-3 space-y-3">
        {agents.map((a) => (
          <Card key={a.id} className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-ui font-semibold text-ink">
                    {a.full_name ?? a.email}
                    {a.id === selfId && <span className="ml-2 text-xs font-normal text-ink-500">(vous)</span>}
                  </p>
                  <Badge tone={a.role === 'admin' ? 'info' : 'neutral'}>{a.role === 'admin' ? 'Admin' : 'Agent'}</Badge>
                </div>
                <p className="truncate text-xs text-ink-500">{a.email}</p>
              </div>

              <select
                value={a.role}
                onChange={(e) => patch(a.id, { role: e.target.value }, 'Rôle mis à jour.')}
                className="h-8 rounded-lg border border-mist-300 bg-white px-2.5 text-xs text-ink outline-none transition-colors hover:border-mist-400 focus:border-lagoon-500 disabled:cursor-not-allowed disabled:bg-mist-100 disabled:text-ink-500"
                disabled={a.id === selfId}
                title="Modifier le rôle"
              >
                <option value="agent">Agent</option>
                <option value="admin">Admin</option>
              </select>

              <label className="flex items-center gap-2 text-xs text-ink-600" title="Ne reçoit plus de notifications">
                <input
                  type="checkbox"
                  checked={a.silent_mode}
                  onChange={(e) => patch(a.id, { silent_mode: e.target.checked }, 'Mode silencieux mis à jour.')}
                  className="h-4 w-4 accent-lagoon-600"
                />
                Mode silencieux
              </label>

              {a.id !== selfId && (
                <Button
                  type="button"
                  size="sm"
                  variant="dangerGhost"
                  onClick={() => {
                    setDeleteError(null);
                    setAgentToDelete(a);
                  }}
                  title="Supprimer ce membre"
                >
                  <Icon name="trash" className="h-3.5 w-3.5" />
                  Supprimer
                </Button>
              )}
            </div>

            <div className="mt-3 grid gap-3 border-t border-mist-200 pt-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-ink-600">
                Nom affiché
                <input
                  className={cn(inputCls, 'mt-1')}
                  defaultValue={a.full_name ?? ''}
                  placeholder="Prénom Nom"
                  onBlur={(e) => {
                    const value = e.target.value.trim();
                    if (value !== (a.full_name ?? '')) patch(a.id, { full_name: value }, 'Nom mis à jour.');
                  }}
                />
              </label>
              <div className="text-xs font-medium text-ink-600">
                Notifications
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {(
                    [
                      ['assigned', 'Assignations'],
                      ['new_message', 'Nouveaux messages'],
                      ['mention', 'Mentions']
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-mist-300 px-2.5 py-1 font-normal transition-colors hover:bg-mist-100"
                    >
                      <input
                        type="checkbox"
                        checked={a.notification_prefs[key] !== false}
                        onChange={(e) =>
                          patch(
                            a.id,
                            { notification_prefs: { ...a.notification_prefs, [key]: e.target.checked } },
                            'Préférences enregistrées.'
                          )
                        }
                        className="h-3.5 w-3.5 accent-lagoon-600"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {a.role !== 'admin' && brands.length > 0 && (
              <div className="mt-3 border-t border-mist-200 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink-600">Accès aux marques</span>
                  <div className="flex items-center gap-3 text-xs">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name={`brand-scope-${a.id}`}
                        checked={(a.brand_access_scope ?? 'all') === 'all'}
                        onChange={() =>
                          patch(a.id, { brand_access_scope: 'all', brand_ids: [] }, 'Accès élargi à toutes les marques.')
                        }
                        className="accent-lagoon-600"
                      />
                      Toutes les marques
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        name={`brand-scope-${a.id}`}
                        checked={a.brand_access_scope === 'restricted'}
                        onChange={() =>
                          patch(
                            a.id,
                            {
                              brand_access_scope: 'restricted',
                              brand_ids: (a.brand_ids && a.brand_ids.length > 0 ? a.brand_ids : [brands[0].id])
                            },
                            'Accès limité aux marques sélectionnées.'
                          )
                        }
                        className="accent-lagoon-600"
                      />
                      Marques sélectionnées
                    </label>
                  </div>
                </div>
                {a.brand_access_scope === 'restricted' && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {brands.map((br) => {
                      const checked = (a.brand_ids ?? []).includes(br.id);
                      return (
                        <label
                          key={br.id}
                          className={cn(
                            'flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors',
                            checked ? 'border-lagoon-500 bg-lagoon-50 text-ink' : 'border-mist-300 bg-white text-ink-600'
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const prev = a.brand_ids ?? [];
                              const nextIds = e.target.checked
                                ? Array.from(new Set([...prev, br.id]))
                                : prev.filter((id) => id !== br.id);
                              patch(a.id, { brand_access_scope: 'restricted', brand_ids: nextIds }, 'Marques autorisées mises à jour.');
                            }}
                            className="h-3.5 w-3.5 accent-lagoon-600"
                          />
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: br.primary_color || '#0B7A6E' }}
                          />
                          {br.name}
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </Card>
        ))}
      </div>

      {/* Modale d'ajout d'un membre */}
      {addModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-member-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/40 p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !creating) setAddModalOpen(false);
          }}
        >
          <form
            onSubmit={handleCreateAgent}
            className="w-full max-w-md animate-slide-up rounded-2xl border border-mist-300 bg-white p-6 shadow-panel"
          >
            <div className="flex items-center justify-between">
              <h3 id="add-member-title" className="text-sm font-semibold text-ink">
                Ajouter un membre à l&apos;équipe
              </h3>
              <IconButton type="button" label="Fermer" onClick={() => setAddModalOpen(false)} disabled={creating}>
                <Icon name="close" />
              </IconButton>
            </div>

            <p className="mt-1 text-xs text-ink-500">
              Crée le compte d&apos;accès et accorde les permissions d&apos;agent ou d&apos;administrateur.
            </p>

            {addError && (
              <div className="mt-3">
                <Notice kind="error">{addError}</Notice>
              </div>
            )}

            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-700">Nom complet</span>
                <input
                  type="text"
                  required
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  placeholder="Ex. Sophie Martin"
                  className={inputCls}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-700">Adresse e-mail</span>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="sophie@exemple.fr"
                  className={inputCls}
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-700">Rôle</span>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as 'agent' | 'admin')}
                  className={inputCls}
                >
                  <option value="agent">Agent (gestion des conversations, réponses)</option>
                  <option value="admin">Administrateur (accès complet + paramètres et équipe)</option>
                </select>
              </label>

              {newRole === 'agent' && brands.length > 0 && (
                <div>
                  <span className="mb-1 block text-xs font-semibold text-ink-700">Périmètre marques</span>
                  <div className="flex flex-wrap gap-3 text-xs text-ink-600">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        checked={newBrandScope === 'all'}
                        onChange={() => setNewBrandScope('all')}
                        className="accent-lagoon-600"
                      />
                      Toutes les marques
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="radio"
                        checked={newBrandScope === 'restricted'}
                        onChange={() => setNewBrandScope('restricted')}
                        className="accent-lagoon-600"
                      />
                      Marques sélectionnées
                    </label>
                  </div>
                  {newBrandScope === 'restricted' && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {brands.map((br) => {
                        const checked = newBrandIds.includes(br.id);
                        return (
                          <label
                            key={br.id}
                            className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-mist-300 px-2.5 py-1 text-xs"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setNewBrandIds((prev) =>
                                  e.target.checked ? [...prev, br.id] : prev.filter((id) => id !== br.id)
                                )
                              }
                              className="h-3.5 w-3.5 accent-lagoon-600"
                            />
                            {br.name}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink-700">Mot de passe temporaire</span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setNewPassword(generateSecurePassword())}>
                    <Icon name="refresh" className="h-3.5 w-3.5" />
                    Générer
                  </Button>
                </div>
                <input
                  type="text"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={inputCls}
                  placeholder="Au moins 8 caractères"
                />
                <span className="mt-1 block text-2xs text-ink-500">
                  Transmettez ce mot de passe à l&apos;utilisateur. Il pourra le modifier à tout moment.
                </span>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5 border-t border-mist-200 pt-4">
              <Button type="button" onClick={() => setAddModalOpen(false)} disabled={creating}>
                Annuler
              </Button>
              <Button type="submit" variant="primary" loading={creating} disabled={creating}>
                {creating ? 'Création…' : 'Créer le membre'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modale de confirmation de suppression */}
      {agentToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-agent-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/40 p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !deleting) setAgentToDelete(null);
          }}
        >
          <div className="w-full max-w-sm animate-slide-up rounded-2xl border border-mist-300 bg-white p-6 shadow-panel">
            <h3 id="delete-agent-title" className="text-sm font-semibold text-coral-600">
              Supprimer ce membre ?
            </h3>
            <p className="mt-2 text-xs text-ink-600">
              Êtes-vous sûr de vouloir supprimer définitivement{' '}
              <strong>{agentToDelete.full_name || agentToDelete.email}</strong> ({agentToDelete.email}) ?
            </p>
            <p className="mt-1 text-2xs text-ink-500">
              Son accès à la plateforme et son compte d&apos;authentification seront immédiatement révoqués. Les
              conversations passées restent conservées.
            </p>

            {deleteError && (
              <div className="mt-3">
                <Notice kind="error">{deleteError}</Notice>
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <Button type="button" onClick={() => setAgentToDelete(null)} disabled={deleting}>
                Annuler
              </Button>
              <Button type="button" variant="danger" onClick={handleDeleteAgent} loading={deleting} disabled={deleting}>
                {deleting ? 'Suppression…' : 'Confirmer la suppression'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}