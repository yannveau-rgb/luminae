'use client';

/**
 * Vue grille Collections × Bots :
 * - Crée, renomme et supprime les collections (par marque ou partagées par attribution)
 * - Pilote en 1 clic les abonnements de chaque assistant (`bot_collections`)
 * - Règle la visibilité sur le centre d'aide public `/aide` par collection
 */

import { useState } from 'react';
import { Badge, Button, IconButton } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { Card, Field, FormNotice, inputCls } from './parts';
import type { LinkedBotSummary, ScopeBrandOption } from './bot-scope-selector';

export interface CollectionRow {
  id: string;
  organization_id: string;
  brand_id: string | null;
  brand_name: string | null;
  brand_color: string | null;
  name: string;
  description: string;
  is_public_help_center: boolean;
  bot_ids: string[];
  bots: LinkedBotSummary[];
  article_count: number;
}

export function CollectionsMatrix({
  collections,
  brands,
  onUpdated,
  onViewArticles
}: {
  collections: CollectionRow[];
  brands: ScopeBrandOption[];
  onUpdated: () => void;
  onViewArticles?: (collectionId: string) => void;
}) {
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newBrandId, setNewBrandId] = useState<string>('');
  const [newPublic, setNewPublic] = useState(true);
  const [newBotIds, setNewBotIds] = useState<string[]>([]);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ col: CollectionRow; reassignTo: string } | null>(null);

  const allBots = brands.flatMap((br) =>
    br.bots.map((bt) => ({
      ...bt,
      brandId: br.id,
      brandName: br.name,
      brandColor: br.primary_color || '#0B7A6E'
    }))
  );

  function toggleNewBot(botId: string) {
    setNewBotIds((prev) => (prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId]));
  }

  function handleBrandSelect(brandId: string) {
    setNewBrandId(brandId);
    if (brandId) {
      const br = brands.find((b) => b.id === brandId);
      setNewBotIds(br ? br.bots.map((bt) => bt.id) : []);
    }
  }

  async function createCollection(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = newName.trim();
    if (!cleanName) return;
    setBusyKey('create');
    setNotice(null);
    try {
      const res = await fetch('/api/admin/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          description: newDesc.trim(),
          brand_id: newBrandId || null,
          is_public_help_center: newPublic,
          bot_ids: newBotIds
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'Impossible de créer la collection.' });
        return;
      }
      setNewName('');
      setNewDesc('');
      setNewBrandId('');
      setNewPublic(true);
      setNewBotIds([]);
      setCreateOpen(false);
      setNotice({ kind: 'ok', text: `Collection « ${cleanName} » créée.` });
      onUpdated();
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors de la création.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function toggleBotSubscription(col: CollectionRow, botId: string) {
    const key = `sub:${col.id}:${botId}`;
    setBusyKey(key);
    setNotice(null);
    const has = col.bot_ids.includes(botId);
    const nextBotIds = has ? col.bot_ids.filter((id) => id !== botId) : [...col.bot_ids, botId];
    try {
      const res = await fetch(`/api/admin/collections/${col.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bot_ids: nextBotIds })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'Mise à jour impossible.' });
        return;
      }
      onUpdated();
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors de la mise à jour.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function togglePublicHelpCenter(col: CollectionRow) {
    const key = `pub:${col.id}`;
    setBusyKey(key);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/collections/${col.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_public_help_center: !col.is_public_help_center })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'Mise à jour impossible.' });
        return;
      }
      onUpdated();
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors de la mise à jour.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function submitRename(e: React.FormEvent) {
    e.preventDefault();
    if (!renaming) return;
    const clean = renaming.name.trim();
    if (!clean) return;
    setBusyKey(`ren:${renaming.id}`);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/collections/${renaming.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'Renommage impossible.' });
        return;
      }
      setRenaming(null);
      setNotice({ kind: 'ok', text: `Collection renommée en « ${clean} ».` });
      onUpdated();
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors du renommage.' });
    } finally {
      setBusyKey(null);
    }
  }

  async function confirmDelete() {
    if (!deleteConfirm) return;
    const { col, reassignTo } = deleteConfirm;
    setBusyKey(`del:${col.id}`);
    setNotice(null);
    try {
      const qs = col.article_count > 0 && reassignTo ? `?reassignTo=${encodeURIComponent(reassignTo)}` : '';
      const res = await fetch(`/api/admin/collections/${col.id}${qs}`, { method: 'DELETE' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'Suppression impossible.' });
        return;
      }
      setDeleteConfirm(null);
      setNotice({ kind: 'ok', text: `Collection « ${col.name} » supprimée.` });
      onUpdated();
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors de la suppression.' });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-4">
      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      <div className="flex flex-col gap-2 rounded-xl border border-mist-200 bg-white px-4 py-3 shadow-card sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-ink">Grille Collections × Assistants</h3>
          <p className="text-xs text-ink-500">
            Cochez quelles collections chaque bot lit, et décidez si la collection apparaît dans le centre d&apos;aide public <code>/aide</code>.
          </p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setCreateOpen((v) => !v)}>
          <Icon name="plus" className="h-3.5 w-3.5" />
          Nouvelle collection
        </Button>
      </div>

      {createOpen && (
        <Card>
          <div className="mb-4">
            <h4 className="text-sm font-semibold text-ink">Créer une collection</h4>
            <p className="text-xs text-ink-500">Regroupez les articles par produit, par marque ou en tronc commun partagé.</p>
          </div>
          <form onSubmit={createCollection} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nom de la collection *">
                <input
                  required
                  className={inputCls}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="ex. Tronc commun, Produit A, Gestionnaires…"
                />
              </Field>
              <Field label="Marque associée" hint="Facultatif : laissez « Partagée » pour l'attribuer entre plusieurs marques.">
                <select
                  className={inputCls}
                  value={newBrandId}
                  onChange={(e) => handleBrandSelect(e.target.value)}
                >
                  <option value="">Partagée (multi-marques par attribution)</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="Description">
              <input
                className={inputCls}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Ce que contient cette base documentaire…"
              />
            </Field>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-ink-700">
              <input
                type="checkbox"
                checked={newPublic}
                onChange={(e) => setNewPublic(e.target.checked)}
                className="h-4 w-4 accent-lagoon-600"
              />
              <span>Visible publiquement dans le centre d&apos;aide <code>/aide</code></span>
            </label>

            {allBots.length > 0 && (
              <div>
                <p className="mb-2 text-xs font-semibold text-ink-700">Assistants abonnés</p>
                <div className="flex flex-wrap gap-1.5">
                  {allBots.map((bt) => {
                    const active = newBotIds.includes(bt.id);
                    return (
                      <button
                        key={bt.id}
                        type="button"
                        onClick={() => toggleNewBot(bt.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-2xs font-semibold transition',
                          active
                            ? 'border-lagoon-600 bg-lagoon-600 text-white'
                            : 'border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                        )}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: active ? '#ffffff' : bt.brandColor }}
                        />
                        <span>{bt.brandName} · {bt.display_name || bt.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-mist-200 pt-3">
              <Button type="button" size="sm" onClick={() => setCreateOpen(false)}>
                Annuler
              </Button>
              <Button type="submit" size="sm" variant="primary" disabled={!newName.trim() || busyKey === 'create'}>
                {busyKey === 'create' ? 'Création…' : 'Créer la collection'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {deleteConfirm && (
        <div className="rounded-xl border border-coral-300 bg-coral-50 p-4 shadow-card">
          <p className="text-xs font-semibold text-ink">
            Supprimer la collection « {deleteConfirm.col.name} » ?
          </p>
          {deleteConfirm.col.article_count > 0 ? (
            <div className="mt-2 space-y-2">
              <p className="text-xs text-ink-600">
                Elle contient {deleteConfirm.col.article_count} article(s). Choisissez vers quelle collection les déplacer avant suppression :
              </p>
              <select
                className={inputCls}
                value={deleteConfirm.reassignTo}
                onChange={(e) => setDeleteConfirm({ ...deleteConfirm, reassignTo: e.target.value })}
              >
                <option value="">— Sélectionner une collection cible —</option>
                {collections
                  .filter((c) => c.id !== deleteConfirm.col.id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.article_count} art.)
                    </option>
                  ))}
              </select>
            </div>
          ) : (
            <p className="mt-1 text-xs text-ink-600">Cette collection est vide.</p>
          )}
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button type="button" size="sm" onClick={() => setDeleteConfirm(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              size="sm"
              variant="danger"
              disabled={
                busyKey === `del:${deleteConfirm.col.id}` ||
                (deleteConfirm.col.article_count > 0 && !deleteConfirm.reassignTo)
              }
              onClick={confirmDelete}
            >
              Confirmer la suppression
            </Button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-mist-200 bg-white shadow-card">
        <table className="w-full min-w-[640px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-mist-200 bg-mist-50 text-2xs uppercase tracking-wider text-ink-500">
              <th className="px-4 py-3 font-semibold">Collection</th>
              <th className="px-3 py-3 font-semibold text-center">Public /aide</th>
              {allBots.map((bt) => (
                <th key={bt.id} className="px-3 py-3 text-center font-semibold">
                  <div className="inline-flex flex-col items-center gap-0.5">
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-ink-500">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: bt.brandColor }} />
                      {bt.brandName}
                    </span>
                    <span className="text-xs font-semibold normal-case text-ink">
                      {bt.display_name || bt.name}
                    </span>
                  </div>
                </th>
              ))}
              <th className="px-3 py-3 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-mist-200">
            {collections.length === 0 ? (
              <tr>
                <td colSpan={3 + allBots.length} className="px-4 py-8 text-center text-xs text-ink-500">
                  Aucune collection créée pour le moment. Créez votre première collection ci-dessus.
                </td>
              </tr>
            ) : (
              collections.map((col) => {
                const isRenaming = renaming?.id === col.id;
                return (
                  <tr key={col.id} className="transition-colors hover:bg-mist-50/70">
                    <td className="px-4 py-3">
                      {isRenaming ? (
                        <form onSubmit={submitRename} className="flex items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={renaming.name}
                            onChange={(e) => setRenaming({ id: col.id, name: e.target.value })}
                            className="h-7 min-w-[160px] rounded border border-lagoon-400 bg-white px-2 text-xs text-ink outline-none"
                          />
                          <Button type="submit" size="sm" variant="primary" className="h-7 px-2">
                            OK
                          </Button>
                          <Button type="button" size="sm" onClick={() => setRenaming(null)} className="h-7 px-2">
                            Annuler
                          </Button>
                        </form>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-ink">{col.name}</span>
                            {col.brand_name ? (
                              <Badge>{col.brand_name}</Badge>
                            ) : (
                              <Badge tone="info">Partagée</Badge>
                            )}
                            {onViewArticles ? (
                              <button
                                type="button"
                                onClick={() => onViewArticles(col.id)}
                                className="text-2xs font-medium text-lagoon-700 hover:underline"
                              >
                                {col.article_count} article{col.article_count > 1 ? 's' : ''}
                              </button>
                            ) : (
                              <span className="text-2xs text-ink-500">
                                {col.article_count} article{col.article_count > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                          {col.description && <p className="text-2xs text-ink-500">{col.description}</p>}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-3 text-center">
                      <button
                        type="button"
                        disabled={busyKey === `pub:${col.id}`}
                        onClick={() => togglePublicHelpCenter(col)}
                        aria-pressed={col.is_public_help_center}
                        title={
                          col.is_public_help_center
                            ? 'Visible dans /aide (cliquer pour masquer)'
                            : 'Masquée de /aide (cliquer pour rendre publique)'
                        }
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-2xs font-semibold transition',
                          col.is_public_help_center
                            ? 'border-lagoon-300 bg-lagoon-50 text-lagoon-700 hover:bg-lagoon-100'
                            : 'border-mist-300 bg-mist-100 text-ink-600 hover:bg-mist-200'
                        )}
                      >
                        <Icon name={col.is_public_help_center ? 'check' : 'lock'} className="h-3 w-3" />
                        <span>{col.is_public_help_center ? 'Publique' : 'Privée'}</span>
                      </button>
                    </td>

                    {allBots.map((bt) => {
                      const subscribed = col.bot_ids.includes(bt.id);
                      const cellBusy = busyKey === `sub:${col.id}:${bt.id}`;
                      return (
                        <td key={bt.id} className="px-3 py-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Abonner ${bt.display_name || bt.name} à ${col.name}`}
                            checked={subscribed}
                            disabled={cellBusy}
                            onChange={() => toggleBotSubscription(col, bt.id)}
                            className="h-4 w-4 cursor-pointer accent-lagoon-600 disabled:opacity-50"
                          />
                        </td>
                      );
                    })}

                    <td className="px-3 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <IconButton
                          label={`Renommer ${col.name}`}
                          onClick={() => setRenaming({ id: col.id, name: col.name })}
                        >
                          <Icon name="edit" className="h-3.5 w-3.5" />
                        </IconButton>
                        <IconButton
                          label={`Supprimer ${col.name}`}
                          onClick={() =>
                            setDeleteConfirm({
                              col,
                              reassignTo: collections.find((c) => c.id !== col.id)?.id ?? ''
                            })
                          }
                          className="hover:bg-coral-50 hover:text-coral-600"
                        >
                          <Icon name="trash" className="h-3.5 w-3.5" />
                        </IconButton>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
