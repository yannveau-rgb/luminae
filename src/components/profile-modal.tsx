'use client';

/**
 * Modale « Mon profil & Disponibilité » accessible à tous les conseillers et admins :
 * - Basculer En ligne / Hors ligne (impacte l'attribution des tickets et la hotline)
 * - Modifier son nom affiché
 * - Changer son mot de passe personnel
 */

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import type { Agent } from '@/lib/types';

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
  const [fullName, setFullName] = useState(agent.full_name ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    if (password && password !== confirmPassword) {
      setNotice({ kind: 'error', text: 'Les deux mots de passe ne correspondent pas.' });
      return;
    }
    if (password && password.length < 8) {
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
          password: password || undefined
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error || 'Échec de la mise à jour.' });
      } else {
        setPassword('');
        setConfirmPassword('');
        setNotice({
          kind: 'ok',
          text: j.password_updated
            ? 'Profil et mot de passe mis à jour avec succès.'
            : 'Profil mis à jour.'
        });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/60 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mon profil et disponibilité"
        className="w-full max-w-md overflow-hidden rounded-2xl border border-mist-200 bg-white shadow-pop"
      >
        <div className="flex items-center justify-between border-b border-mist-200 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-bold text-ink">Mon profil &amp; Disponibilité</h2>
            <p className="text-2xs text-ink-500">{agent.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-400 hover:bg-mist-100 hover:text-ink"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={save} className="space-y-4 p-5">
          {/* Statut En ligne / Hors ligne */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-mist-200 bg-mist-50/70 p-3">
            <div>
              <p className="text-xs font-bold text-ink">
                Statut actuel :{' '}
                <span className={isOnline ? 'text-lagoon-700' : 'text-ink-500'}>
                  {isOnline ? '🟢 En ligne' : '⚪ Hors ligne'}
                </span>
              </p>
              <p className="mt-0.5 text-[11px] text-ink-500">
                {isOnline
                  ? 'Vous recevez les nouveaux tickets assignés automatiquement et les appels.'
                  : 'Pause : aucun nouveau ticket ne vous est attribué automatiquement.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onToggleOnline(!isOnline)}
              className={cn(
                'shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold transition',
                isOnline
                  ? 'border border-mist-300 bg-white text-ink-700 hover:bg-mist-100'
                  : 'bg-lagoon-600 text-white hover:bg-lagoon-500'
              )}
            >
              {isOnline ? 'Passer hors ligne' : 'Passer en ligne'}
            </button>
          </div>

          <label className="block">
            <span className="mb-1 block text-2xs font-semibold text-ink-600">Nom affiché aux correspondants</span>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
          </label>

          <div className="space-y-2.5 border-t border-mist-200 pt-3">
            <p className="text-2xs font-bold uppercase tracking-wide text-ink-500">
              Changer mon mot de passe (facultatif)
            </p>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="Nouveau mot de passe (8 caractères min.)"
              className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              placeholder="Confirmer le nouveau mot de passe"
              className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
          </div>

          {notice && (
            <div
              role="status"
              className={cn(
                'rounded-xl border px-3 py-2 text-xs font-medium',
                notice.kind === 'ok'
                  ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
                  : 'border-coral-300 bg-coral-50 text-coral-600'
              )}
            >
              {notice.text}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-xl border border-mist-300 bg-white px-4 text-xs font-semibold text-ink-600 hover:bg-mist-50"
            >
              Fermer
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-xl bg-lagoon-600 px-4 text-xs font-semibold text-white hover:bg-lagoon-500 disabled:opacity-50"
            >
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
