'use client';

/**
 * Modale affichant l'historique des modifications (« qui a changé quoi, quand »)
 * pour une règle, un parcours visuel ou un article de la base de connaissances.
 */

import { useEffect, useState } from 'react';
import { Badge, Modal } from '@/components/ui';
import { formatRevisionAction, type RevisionEntityType } from '@/lib/revisions-pure';

interface RevisionItem {
  id: string;
  entity_type: RevisionEntityType;
  entity_id: string;
  entity_name: string;
  action: string;
  actor_name: string;
  summary: string;
  created_at: string;
}

const ACTION_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  publish: 'success',
  create: 'success',
  save_draft: 'warning',
  unpublish: 'warning',
  delete: 'danger',
  update: 'info'
};

export function RevisionHistoryModal({
  target,
  onClose
}: {
  target: { entityType: RevisionEntityType; entityId: string; title: string } | null;
  onClose: () => void;
}) {
  const [state, setState] = useState<{
    key: string;
    items: RevisionItem[];
    error: string | null;
  }>({ key: '', items: [], error: null });

  const currentKey = target ? `${target.entityType}:${target.entityId}` : '';
  const loading = Boolean(target) && state.key !== currentKey;

  useEffect(() => {
    if (!target) return;
    let active = true;
    const key = `${target.entityType}:${target.entityId}`;
    fetch(
      `/api/admin/revisions?entityType=${encodeURIComponent(target.entityType)}&entityId=${encodeURIComponent(target.entityId)}&limit=30`,
      { cache: 'no-store' }
    )
      .then(async (res) => {
        const j = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setState({ key, items: [], error: j.error ?? 'Impossible de charger l’historique.' });
          return;
        }
        setState({ key, items: Array.isArray(j.revisions) ? j.revisions : [], error: null });
      })
      .catch(() => {
        if (!active) return;
        setState({ key, items: [], error: 'Erreur réseau lors du chargement de l’historique.' });
      });

    return () => {
      active = false;
    };
  }, [target]);

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={target ? `Historique — ${target.title}` : 'Historique'}
      description="Journal des créations, brouillons, publications et modifications."
      size="md"
    >
      {loading ? (
        <p className="py-4 text-center text-xs text-ink-500">Chargement de l’historique…</p>
      ) : state.error ? (
        <p className="py-4 text-center text-xs text-coral-600">{state.error}</p>
      ) : state.items.length === 0 ? (
        <p className="py-4 text-center text-xs text-ink-500">
          Aucune révision enregistrée pour cet élément pour le moment.
        </p>
      ) : (
        <ul className="max-h-80 space-y-2 overflow-y-auto pr-1">
          {state.items.map((rev) => (
            <li key={rev.id} className="rounded-lg border border-mist-200 bg-mist-50/70 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone={ACTION_TONE[rev.action] ?? 'neutral'}>
                    {formatRevisionAction(rev.action)}
                  </Badge>
                  <span className="font-semibold text-ink">{rev.actor_name}</span>
                </div>
                <span className="text-2xs tabular-nums text-ink-500">
                  {new Date(rev.created_at).toLocaleString('fr-FR', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </span>
              </div>
              {rev.summary && <p className="mt-1 text-2xs text-ink-600">{rev.summary}</p>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
