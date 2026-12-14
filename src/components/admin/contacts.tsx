'use client';

/**
 * Annuaire CRM complet des contacts (correspondants) :
 * - Recherche instantanée (nom, e-mail, notes, données perso) + filtre par profil
 * - Fiche 360° éditable (nom, e-mail, profil, notes permanentes)
 * - Historique cliquable de toutes les conversations du contact
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { cn, timeAgo } from '@/lib/utils';
import { PROFILE_KEYS, PROFILE_META, type ProfileKey } from '@/lib/profiles';
import { formatTicketRef } from '@/lib/support-helpers';

interface ContactConv {
  id: string;
  status: string;
  priority?: string;
  ticket_number?: number | null;
  source_url?: string | null;
  created_at: string;
  updated_at: string;
}

interface ContactItem {
  id: string;
  brand_id?: string | null;
  brand_name?: string | null;
  brand_color?: string | null;
  bot_id?: string | null;
  bot_name?: string | null;
  display_name: string | null;
  email: string | null;
  profile: ProfileKey;
  notes: string;
  custom_data: Record<string, unknown>;
  last_seen_at: string;
  created_at: string;
  conversations_count: number;
  open_count: number;
  conversations: ContactConv[];
}

export function ContactsPanel() {
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [brands, setBrands] = useState<Array<{ id: string; name: string; primary_color: string }>>([]);
  const [bots, setBots] = useState<Array<{ id: string; brand_id: string; name: string; display_name: string }>>([]);
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [botFilter, setBotFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [selected, setSelected] = useState<ContactItem | null>(null);

  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editProfile, setEditProfile] = useState<ProfileKey>('visiteur');
  const [editNotes, setEditNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (profileFilter !== 'all') params.set('profile', profileFilter);
      if (botFilter !== 'all') params.set('botId', botFilter);
      else if (brandFilter !== 'all') params.set('brandId', brandFilter);
      const res = await fetch(`/api/admin/contacts?${params.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        setContacts(j.contacts ?? []);
        if (Array.isArray(j.brands)) setBrands(j.brands);
        if (Array.isArray(j.bots)) setBots(j.bots);
      }
    } finally {
      setLoading(false);
    }
  }, [query, profileFilter, brandFilter, botFilter]);

  useEffect(() => {
    const t = setTimeout(load, 180);
    return () => clearTimeout(t);
  }, [load]);

  function openContact(c: ContactItem) {
    setSelected(c);
    setEditName(c.display_name ?? '');
    setEditEmail(c.email ?? '');
    setEditProfile(c.profile);
    setEditNotes(c.notes ?? '');
    setNotice(null);
  }

  async function saveContact(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/contacts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selected.id,
          display_name: editName,
          email: editEmail,
          profile: editProfile,
          notes: editNotes
        })
      });
      if (res.ok) {
        setNotice('Fiche contact enregistrée.');
        const updated: ContactItem = {
          ...selected,
          display_name: editName.trim() || null,
          email: editEmail.trim() || null,
          profile: editProfile,
          notes: editNotes
        };
        setSelected(updated);
        setContacts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      {/* Liste CRM */}
      <div className="space-y-3 rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un nom, e-mail, note…"
              className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 pl-9 pr-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {(['all', ...PROFILE_KEYS] as const).map((pk) => {
              const active = profileFilter === pk;
              return (
                <button
                  key={pk}
                  type="button"
                  onClick={() => setProfileFilter(pk)}
                  className={cn(
                    'rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition',
                    active
                      ? 'border-ink-900 bg-ink-900 text-white'
                      : 'border-mist-200 bg-mist-50 text-ink-600 hover:bg-mist-100'
                  )}
                >
                  {pk === 'all' ? 'Tous' : `${PROFILE_META[pk].emoji} ${PROFILE_META[pk].short}`}
                </button>
              );
            })}
          </div>
          {brands.length > 0 && (
            <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
              <select
                aria-label="Filtrer les contacts par marque"
                value={brandFilter}
                onChange={(e) => {
                  setBrandFilter(e.target.value);
                  setBotFilter('all');
                }}
                className="h-8 max-w-full min-w-0 flex-1 rounded-lg border border-mist-300 bg-mist-50 px-2 text-xs font-medium text-ink outline-none focus:border-lagoon-500 sm:flex-none"
              >
                <option value="all">Toutes les marques</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filtrer les contacts par assistant"
                value={botFilter}
                onChange={(e) => setBotFilter(e.target.value)}
                className="h-8 max-w-full min-w-0 flex-1 rounded-lg border border-mist-300 bg-mist-50 px-2 text-xs font-medium text-ink outline-none focus:border-lagoon-500 sm:flex-none"
              >
                <option value="all">Tous les bots</option>
                {(brandFilter === 'all' ? bots : bots.filter((bt) => bt.brand_id === brandFilter)).map((bt) => (
                  <option key={bt.id} value={bt.id}>
                    {bt.display_name || bt.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {loading ? (
          <p className="py-10 text-center text-xs text-ink-400">Chargement de l’annuaire CRM…</p>
        ) : contacts.length === 0 ? (
          <p className="py-10 text-center text-xs text-ink-500">Aucun contact trouvé.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-mist-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-mist-200 bg-mist-50 text-2xs uppercase text-ink-500">
                <tr>
                  <th className="px-3 py-2">Contact</th>
                  <th className="hidden px-3 py-2 sm:table-cell">Profil</th>
                  <th className="px-3 py-2 text-center">Tickets</th>
                  <th className="px-3 py-2 text-right">Dernière activité</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist-100">
                {contacts.map((c) => {
                  const meta = PROFILE_META[c.profile];
                  const isSel = selected?.id === c.id;
                  return (
                    <tr
                      key={c.id}
                      tabIndex={0}
                      role="button"
                      aria-label={`Ouvrir la fiche de ${c.display_name || c.email || 'Visiteur anonyme'}`}
                      onClick={() => openContact(c)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openContact(c);
                        }
                      }}
                      className={cn(
                        'cursor-pointer transition focus:outline-none focus:ring-2 focus:ring-inset focus:ring-lagoon-500',
                        isSel ? 'bg-lagoon-50/70' : 'hover:bg-mist-50/70'
                      )}
                    >
                      <td className="px-3 py-2.5">
                        <p className="font-semibold text-ink">{c.display_name || 'Visiteur anonyme'}</p>
                        <p className="text-[11px] text-ink-500">{c.email || 'Aucun e-mail'}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold sm:hidden', meta.badgeClass)}>
                            <span>{meta.emoji}</span>
                            <span>{meta.short}</span>
                          </span>
                          {(c.brand_name || c.bot_name) && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-mist-200 bg-mist-50 px-1.5 py-0.5 text-[10px] font-medium text-ink-600">
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: c.brand_color || '#0B7A6E' }}
                              />
                              <span>{[c.brand_name, c.bot_name].filter(Boolean).join(' · ')}</span>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="hidden px-3 py-2.5 sm:table-cell">
                        <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold', meta.badgeClass)}>
                          <span>{meta.emoji}</span>
                          <span>{meta.short}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center tabular-nums">
                        <span className="font-semibold text-ink">{c.conversations_count}</span>
                        {c.open_count > 0 && (
                          <span className="ml-1 rounded-full bg-sun-100 px-1.5 py-0.5 text-[10px] font-semibold text-sun-700">
                            {c.open_count} ouv.
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right text-[11px] tabular-nums text-ink-500">
                        {timeAgo(c.last_seen_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Fiche Contact 360° */}
      <aside className="rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
        {!selected ? (
          <div className="py-12 text-center text-xs text-ink-500">
            Sélectionnez un contact dans l’annuaire pour voir sa fiche 360° et l’historique de ses tickets.
          </div>
        ) : (
          <form onSubmit={saveContact} className="space-y-3.5">
            <div className="flex items-start justify-between gap-2 border-b border-mist-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-ink">{selected.display_name || 'Visiteur anonyme'}</h3>
                <p className="text-2xs text-ink-500">Client depuis {timeAgo(selected.created_at)}</p>
              </div>
              <span className="rounded-full bg-mist-100 px-2 py-0.5 text-2xs font-semibold text-ink-600">
                {selected.conversations_count} ticket{selected.conversations_count > 1 ? 's' : ''}
              </span>
            </div>

            <label className="block">
              <span className="mb-1 block text-2xs font-semibold text-ink-600">Nom</span>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="h-8 w-full rounded-lg border border-mist-300 bg-mist-50/50 px-2.5 text-xs text-ink"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-2xs font-semibold text-ink-600">Adresse e-mail</span>
              <input
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                className="h-8 w-full rounded-lg border border-mist-300 bg-mist-50/50 px-2.5 text-xs text-ink"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-2xs font-semibold text-ink-600">Profil</span>
              <select
                value={editProfile}
                onChange={(e) => setEditProfile(e.target.value as ProfileKey)}
                className="h-8 w-full rounded-lg border border-mist-300 bg-white px-2 text-xs text-ink"
              >
                {PROFILE_KEYS.map((pk) => (
                  <option key={pk} value={pk}>
                    {PROFILE_META[pk].emoji} {PROFILE_META[pk].label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-2xs font-semibold text-ink-600">Notes permanentes (CRM)</span>
              <textarea
                rows={3}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Notes internes visibles par toute l’équipe…"
                className="w-full rounded-lg border border-mist-300 bg-mist-50/50 p-2 text-xs text-ink"
              />
            </label>

            {notice && (
              <p className="inline-flex items-center gap-1.5 text-xs font-medium text-lagoon-700">
                <Icon name="check" className="h-3.5 w-3.5" />
                <span>{notice}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={saving}
              className="h-8 w-full rounded-xl bg-lagoon-600 text-xs font-semibold text-white hover:bg-lagoon-700 disabled:opacity-50"
            >
              {saving ? 'Enregistrement…' : 'Enregistrer la fiche'}
            </button>

            <div className="space-y-1.5 border-t border-mist-200 pt-3">
              <p className="text-2xs font-bold uppercase tracking-wide text-ink-500">Historique des tickets</p>
              {selected.conversations.length === 0 ? (
                <p className="text-xs text-ink-400">Aucune conversation.</p>
              ) : (
                <ul className="max-h-56 space-y-1.5 overflow-y-auto">
                  {selected.conversations.map((cv) => (
                    <li key={cv.id}>
                      <Link
                        href={`/inbox/${cv.id}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-mist-200 bg-mist-50/60 px-2.5 py-2 text-xs transition hover:border-lagoon-300 hover:bg-lagoon-50/50"
                      >
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] font-semibold text-ink">
                            {formatTicketRef(cv.ticket_number, cv.id)}
                          </span>
                          <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] text-ink-500">
                            <Icon name={(cv.source_url ?? '').startsWith('email://') ? 'mail' : 'message'} className="h-3 w-3" />
                            {(cv.source_url ?? '').startsWith('email://') ? 'E-mail' : 'Chat'} · {cv.status}
                          </span>
                        </div>
                        <span className="shrink-0 text-[10px] text-ink-400">{timeAgo(cv.updated_at)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </form>
        )}
      </aside>
    </div>
  );
}
