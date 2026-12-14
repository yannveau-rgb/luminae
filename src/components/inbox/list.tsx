'use client';

/**
 * Colonne « liste des conversations » de la boîte de réception.
 *
 * Composants de PRÉSENTATION uniquement : l'état (filtres, sélection, temps
 * réel, raccourcis J/K) reste dans `shell.tsx`. Ce découpage permet de refondre
 * l'apparence sans toucher à la logique qui a déjà été corrigée plusieurs fois.
 *
 * Choix d'ergonomie :
 *  - une ligne = trois niveaux de lecture : qui / quoi / état ;
 *  - non lu = nom en gras + pastille, pas seulement une couleur ;
 *  - cases à cocher : visibles au survol sur ordinateur, et derrière un mode
 *    « Sélectionner » explicite au toucher (une case invisible au survol est
 *    inaccessible sur téléphone) ;
 *  - cibles tactiles ≥ 44 px.
 */

import { forwardRef } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { Skeleton } from '@/components/ui';
import { cn, timeAgo } from '@/lib/utils';
import { computeSlaStatus, formatTicketRef } from '@/lib/support-helpers';
import { normalizeProfileKey, PROFILE_META, type ProfileKey } from '@/lib/profiles';
import type { ConversationPriority, ConversationStatus } from '@/lib/types';
import { Avatar, StatusBadge, UnreadBadge } from './parts';

export type ListTab = 'open' | 'snoozed' | 'resolved';
export type FilterSegment = 'all' | 'mine' | 'waiting' | 'bot' | 'resolved';

export interface ListItem {
  id: string;
  brand_id?: string | null;
  brand_name?: string | null;
  brand_color?: string | null;
  bot_id?: string | null;
  bot_name?: string | null;
  ticket_number?: number | null;
  status: ConversationStatus;
  priority?: ConversationPriority;
  snoozed_until?: string | null;
  escalated_at?: string | null;
  created_at?: string;
  visitor_name: string | null;
  visitor_profile?: string | null;
  assigned_name: string | null;
  unread_count: number;
  updated_at: string;
  last_message: {
    sender: string;
    agent_id?: string | null;
    agent_name?: string | null;
    content: string;
    created_at: string;
  } | null;
}

/* ── Recherche ─────────────────────────────────────────────────────────────── */

export const SearchField = forwardRef<HTMLInputElement, { value: string; onChange: (v: string) => void }>(
  function SearchField({ value, onChange }, ref) {
    return (
      <div className="relative">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <input
          ref={ref}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Nom ou message…"
          aria-label="Rechercher dans les conversations"
          className="h-9 w-full rounded-lg border border-mist-300/80 bg-mist-50 pl-9 pr-16 text-ui text-ink outline-none transition duration-150 ease-out-soft placeholder:text-ink-400 hover:border-mist-400 focus:border-lagoon-500 focus:bg-white focus:ring-[3px] focus:ring-lagoon-500/15 [&::-webkit-search-cancel-button]:hidden"
        />
        {value ? (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label="Effacer la recherche"
            className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-mist-200 hover:text-ink"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd
            aria-hidden
            className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-mist-300 bg-white px-1.5 font-sans text-2xs text-ink-500 md:block"
          >
            /
          </kbd>
        )}
      </div>
    );
  }
);

/* ── En cours / Résolues ───────────────────────────────────────────────────── */

export function ListTabs({
  tab,
  snoozedCount = 0,
  onChange
}: {
  tab: ListTab;
  snoozedCount?: number;
  onChange: (t: ListTab) => void;
}) {
  return (
    <div role="group" aria-label="État des conversations" className="grid grid-cols-3 gap-0.5 rounded-lg bg-mist-200/70 p-0.5">
      {(
        [
          ['open', 'À traiter'],
          ['snoozed', 'En pause'],
          ['resolved', 'Résolues']
        ] as const
      ).map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={tab === key}
          onClick={() => onChange(key)}
          className={cn(
            'flex h-8 items-center justify-center gap-1 rounded-md px-1 text-xs font-medium transition duration-150 ease-out-soft',
            tab === key ? 'bg-white text-ink shadow-card' : 'text-ink-500 hover:text-ink'
          )}
        >
          <span className="truncate">{label}</span>
          {key === 'snoozed' && snoozedCount > 0 && (
            <span
              className={cn(
                'rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums',
                tab === key ? 'bg-sun-100 text-sun-700' : 'bg-sun-50 text-sun-700'
              )}
            >
              {snoozedCount}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/* ── Filtres rapides ───────────────────────────────────────────────────────── */

// Libellés courts : les quatre filtres tiennent sur une ligne dès 256 px
// (colonne en largeur tablette) ; le libellé complet passe en infobulle.
const SEGMENTS: { key: Exclude<FilterSegment, 'resolved'>; label: string; full: string; dot?: string }[] = [
  { key: 'all', label: 'Toutes', full: 'Toutes les conversations en cours' },
  { key: 'mine', label: 'À moi', full: 'Conversations qui me sont assignées' },
  { key: 'waiting', label: 'Attente', full: 'En attente d’un conseiller', dot: 'bg-sun-500' },
  { key: 'bot', label: 'Bot', full: 'Traitées par le bot', dot: 'bg-aurora-500' }
];

export function SegmentFilters({
  segment,
  counts,
  onChange
}: {
  segment: FilterSegment;
  counts: Record<'all' | 'mine' | 'waiting' | 'bot', number>;
  onChange: (s: FilterSegment) => void;
}) {
  return (
    <div role="group" aria-label="Filtrer les conversations" className="grid grid-cols-4 gap-1">
      {SEGMENTS.map((s) => {
        const active = segment === s.key;
        const n = counts[s.key];
        return (
          <button
            key={s.key}
            type="button"
            aria-pressed={active}
            title={s.full}
            onClick={() => onChange(s.key)}
            className={cn(
              // Colonne de 256 à 296 px utiles selon l'écran : texte réduit hors
              // mobile, pastille seulement à partir de 1280 px, rien de tronqué.
              'flex h-7 min-w-0 items-center justify-center gap-1 rounded-full border px-1 text-2xs font-medium transition duration-150 ease-out-soft max-md:text-xs',
              active
                ? 'border-ink-900 bg-ink-900 text-white'
                : 'border-mist-300/80 bg-white text-ink-600 hover:border-mist-400 hover:text-ink'
            )}
          >
            {s.dot && <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full md:max-xl:hidden', s.dot)} />}
            <span className="truncate">{s.label}</span>
            <span className={cn('tabular-nums', active ? 'text-mist-300' : 'text-ink-500')}>{n}</span>
          </button>
        );
      })}
    </div>
  );
}

export type ProfileFilter = 'all' | Exclude<ProfileKey, 'visiteur'>;

const PROFILE_FILTER_ITEMS: Array<{ key: ProfileFilter; label: string; icon?: IconName }> = [
  { key: 'all', label: 'Tous profils' },
  { key: 'candidat', label: 'Candidats', icon: 'graduation' },
  { key: 'intervenant', label: 'Interv.', icon: 'briefcase' },
  { key: 'gestionnaire', label: 'Gestion.', icon: 'shield' }
];

export function ProfileFilterPills({
  value,
  onChange
}: {
  value: ProfileFilter;
  onChange: (p: ProfileFilter) => void;
}) {
  return (
    <div role="group" aria-label="Filtrer par profil" className="grid grid-cols-4 gap-1">
      {PROFILE_FILTER_ITEMS.map((p) => {
        const active = value === p.key;
        return (
          <button
            key={p.key}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(p.key)}
            className={cn(
              'flex h-6 min-w-0 items-center justify-center gap-1 rounded-md border px-1 text-[10px] font-medium transition',
              active
                ? 'border-lagoon-600 bg-lagoon-50 text-lagoon-700'
                : 'border-mist-200 bg-mist-50/70 text-ink-600 hover:border-mist-300 hover:text-ink'
            )}
          >
            {p.icon && <Icon name={p.icon} className="h-3 w-3 shrink-0" />}
            <span className="truncate">{p.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ── Barre de sélection ────────────────────────────────────────────────────── */

export function SelectionBar({
  total,
  selected,
  selectMode,
  busy,
  tab,
  onToggleAll,
  onToggleMode,
  onBulk,
  onClear
}: {
  total: number;
  selected: number;
  selectMode: boolean;
  busy: boolean;
  tab: ListTab;
  onToggleAll: () => void;
  onToggleMode: () => void;
  onBulk: () => void;
  onClear: () => void;
}) {
  const all = selected === total && total > 0;
  const active = selected > 0 || selectMode;
  return (
    <div
      className={cn(
        'flex h-10 items-center justify-between gap-2 border-b px-3 text-xs transition-colors duration-150',
        selected > 0 ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700' : 'border-mist-200 text-ink-500'
      )}
    >
      {active ? (
        <button
          type="button"
          onClick={onToggleAll}
          aria-pressed={all ? true : selected > 0 ? 'mixed' : false}
          className="flex h-8 items-center gap-2 rounded-md pr-2 font-medium"
        >
          <Checkbox checked={all} mixed={selected > 0 && !all} />
          {selected > 0 ? `${selected} sélectionnée${selected > 1 ? 's' : ''}` : `Tout sélectionner (${total})`}
        </button>
      ) : (
        <span className="tabular-nums">
          {total} conversation{total > 1 ? 's' : ''}
        </span>
      )}

      <div className="flex items-center gap-1">
        {selected > 0 ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={onBulk}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-lagoon-600 px-2.5 font-medium text-white shadow-card transition hover:bg-lagoon-700 active:translate-y-px disabled:opacity-50"
            >
              <Icon name={tab === 'resolved' ? 'refresh' : 'check'} className="h-3.5 w-3.5" />
              {busy ? 'Patientez…' : tab === 'resolved' ? `Rouvrir (${selected})` : `Résoudre (${selected})`}
            </button>
            <button
              type="button"
              onClick={onClear}
              aria-label="Annuler la sélection"
              className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-lagoon-100"
            >
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onToggleMode}
            aria-pressed={selectMode}
            className="h-7 rounded-md px-2 font-medium text-ink-600 transition-colors hover:bg-mist-100 hover:text-ink"
          >
            {selectMode ? 'Terminer' : 'Sélectionner'}
          </button>
        )}
      </div>
    </div>
  );
}

function Checkbox({ checked, mixed }: { checked: boolean; mixed?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors duration-150',
        checked || mixed ? 'border-lagoon-600 bg-lagoon-600 text-white' : 'border-mist-400 bg-white'
      )}
    >
      {checked && <Icon name="check" className="h-3 w-3" strokeWidth={2.5} />}
      {!checked && mixed && <span className="h-0.5 w-2 rounded-full bg-white" />}
    </span>
  );
}

/* ── Ligne de conversation ─────────────────────────────────────────────────── */

export function ConversationRow({
  item,
  currentAgentId,
  active,
  checked,
  showCheckbox,
  onOpen,
  onToggle
}: {
  item: ListItem;
  currentAgentId?: string;
  active: boolean;
  checked: boolean;
  /** Mode sélection explicite : la case est visible partout, toucher compris. */
  showCheckbox: boolean;
  onOpen: () => void;
  onToggle: () => void;
}) {
  const unread = item.unread_count > 0;
  const name = item.visitor_name ?? 'Visiteur';
  const ticketRef = formatTicketRef(item.ticket_number, item.id);
  const sla = item.created_at
    ? computeSlaStatus({
        status: item.status,
        priority: item.priority,
        escalated_at: item.escalated_at,
        created_at: item.created_at,
        snoozed_until: item.snoozed_until
      })
    : null;
  const isSnoozed = Boolean(item.snoozed_until && new Date(item.snoozed_until).getTime() > Date.now());
  const lastSender = item.last_message?.sender ?? null;
  const lastAgentFirstName = item.last_message?.agent_name ? item.last_message.agent_name.split(/\s+/)[0] : null;
  const lastIsSelf = Boolean(currentAgentId && item.last_message?.agent_id && item.last_message.agent_id === currentAgentId);
  const prefix =
    lastSender === 'agent'
      ? lastIsSelf
        ? 'Vous : '
        : lastAgentFirstName
          ? `${lastAgentFirstName} : `
          : 'Conseiller : '
      : lastSender === 'bot'
        ? 'Bot : '
        : lastSender === 'visitor'
          ? 'Client : '
          : '';
  const needsReply = item.status !== 'resolved' && !isSnoozed && lastSender === 'visitor';

  return (
    <li className="group relative mx-2">
      {/* Liseré de la conversation ouverte : seul accent fort de la liste. */}
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-2 left-0 z-10 w-[3px] rounded-r-full transition-all duration-200 ease-out-soft',
          active
            ? 'bg-lagoon-600 shadow-[0_0_8px_rgba(14,140,125,0.45)]'
            : needsReply
              ? 'bg-coral-500'
              : item.status === 'waiting'
                ? 'bg-sun-500/80'
                : 'bg-transparent'
        )}
      />
      <div
        className={cn(
          'flex items-start gap-2 rounded-xl border py-2.5 pl-3 pr-3 transition-all duration-150',
          checked
            ? 'border-lagoon-300 bg-lagoon-50 shadow-card'
            : active
              ? 'border-lagoon-300/80 bg-white shadow-card ring-1 ring-lagoon-500/20'
              : 'border-mist-300/60 bg-white/80 hover:border-mist-300 hover:bg-white hover:shadow-card'
        )}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={checked}
          aria-label={`Sélectionner ${name}`}
          className={cn(
            '-my-1 -ml-1 flex h-11 w-7 shrink-0 items-center justify-center transition-opacity duration-150',
            showCheckbox || checked
              ? 'opacity-100'
              : // Au survol sur ordinateur ; retirée au toucher, où elle serait invisible.
                'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden'
          )}
        >
          <Checkbox checked={checked} />
        </button>

        <button
          type="button"
          // En mode sélection, toucher la ligne la coche : c'est ce qu'on attend
          // au doigt, la case seule étant une petite cible.
          onClick={showCheckbox ? onToggle : onOpen}
          aria-current={active ? 'true' : undefined}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
        >
          <Avatar name={name} size={34} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className={cn('truncate text-ui text-ink', unread ? 'font-semibold' : 'font-medium')}>{name}</span>
              <span className={cn('shrink-0 text-2xs tabular-nums', unread ? 'font-medium text-lagoon-700' : 'text-ink-500')}>
                {timeAgo(item.updated_at)}
              </span>
            </span>

            <span className="mt-0.5 flex items-center gap-2">
              <span className={cn('line-clamp-1 flex-1 text-xs', unread || needsReply ? 'text-ink-700' : 'text-ink-500')}>
                {item.last_message ? (
                  <>
                    {prefix && (
                      <span className={cn(needsReply ? 'font-semibold text-ink' : 'text-ink-500')}>
                        {prefix}
                      </span>
                    )}
                    {item.last_message.content}
                  </>
                ) : (
                  <span className="italic">Aucun message</span>
                )}
              </span>
              <UnreadBadge count={item.unread_count} />
            </span>

            <span className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
              <StatusBadge status={item.status} />
              {item.status !== 'resolved' && !isSnoozed && lastSender === 'visitor' && (
                <span
                  title="Le correspondant a envoyé le dernier message : une réponse est attendue"
                  className="inline-flex h-5 items-center gap-1 rounded-md border border-coral-300/70 bg-coral-50 px-1.5 text-[10px] font-semibold text-coral-600"
                >
                  <Icon name="reply" className="h-2.5 w-2.5 shrink-0" />
                  <span>À répondre</span>
                </span>
              )}
              {item.status !== 'resolved' && !isSnoozed && lastSender === 'agent' && (
                <span
                  title={`Dernière réponse envoyée par ${lastIsSelf ? 'vous' : item.last_message?.agent_name || 'un conseiller'}`}
                  className="inline-flex h-5 items-center gap-1 rounded-md border border-lagoon-200 bg-lagoon-50 px-1.5 text-[10px] font-medium text-lagoon-700"
                >
                  <Icon name="check" className="h-2.5 w-2.5 shrink-0" />
                  <span>{lastIsSelf ? 'Répondu' : lastAgentFirstName || 'Répondu'}</span>
                </span>
              )}
              {item.status !== 'resolved' && !isSnoozed && lastSender === 'bot' && (
                <span
                  title="Le bot a envoyé le dernier message"
                  className="inline-flex h-5 items-center gap-1 rounded-md border border-aurora-300/60 bg-aurora-100/60 px-1.5 text-[10px] font-medium text-aurora-600"
                >
                  <Icon name="bot" className="h-2.5 w-2.5 shrink-0" />
                  <span>Bot</span>
                </span>
              )}
              {(item.brand_name || item.bot_name) && (
                <span className="inline-flex h-5 max-w-[165px] items-center gap-1 rounded-md border border-mist-200 bg-mist-50 px-1.5 text-[10px] font-medium text-ink-600">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: item.brand_color || '#0B7A6E' }}
                    aria-hidden
                  />
                  <span className="truncate">
                    {[item.brand_name, item.bot_name].filter(Boolean).join(' · ')}
                  </span>
                </span>
              )}
              {item.visitor_profile && normalizeProfileKey(item.visitor_profile) !== 'visiteur' && (
                <span
                  className={cn(
                    'inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-[10px] font-semibold',
                    PROFILE_META[normalizeProfileKey(item.visitor_profile)].badgeClass
                  )}
                >
                  <Icon name={PROFILE_META[normalizeProfileKey(item.visitor_profile)].icon} className="h-3 w-3" />
                  <span>{PROFILE_META[normalizeProfileKey(item.visitor_profile)].short}</span>
                </span>
              )}
              <span className="font-mono text-[10px] text-ink-400">{ticketRef}</span>
              {item.priority === 'urgent' && (
                <span className="inline-flex h-5 items-center rounded-md bg-coral-50 px-1.5 text-2xs font-semibold text-coral-600">
                  P1 Urgent
                </span>
              )}
              {isSnoozed && item.snoozed_until && (
                <span className="inline-flex h-5 items-center gap-1 rounded-md border border-sun-300/60 bg-sun-50 px-1.5 text-2xs font-medium text-sun-700">
                  <Icon name="pause" className="h-2.5 w-2.5 shrink-0" />
                  <span>
                    {new Date(item.snoozed_until).toLocaleString('fr-FR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </span>
                </span>
              )}
              {sla && sla.level !== 'ok' && (
                <span
                  className={cn(
                    'inline-flex h-5 items-center rounded-md px-1.5 text-2xs font-semibold tabular-nums',
                    sla.level === 'breach' ? 'bg-coral-50 text-coral-600' : 'bg-sun-50 text-sun-700'
                  )}
                  title="Temps d'attente SLA"
                >
                  SLA {sla.label}
                </span>
              )}
              {typeof window !== 'undefined' &&
                (() => {
                  try {
                    return Boolean(sessionStorage.getItem(`luminae:conv-draft:${item.id}`));
                  } catch {
                    return false;
                  }
                })() && (
                  <span className="inline-flex h-5 items-center rounded-md border border-sun-300 bg-sun-50 px-1.5 text-2xs font-medium text-sun-700">
                    Brouillon
                  </span>
                )}
              {item.assigned_name && (
                <span className="ml-auto inline-flex min-w-0 items-center gap-1 text-2xs text-ink-500" title={`Assignée à ${item.assigned_name}`}>
                  <Icon name="user" className="h-3 w-3 shrink-0" />
                  <span className="truncate">{item.assigned_name}</span>
                </span>
              )}
            </span>
          </span>
        </button>
      </div>
    </li>
  );
}

/* ── Chargement et vide ────────────────────────────────────────────────────── */

export function ListSkeleton() {
  return (
    <li aria-busy="true" aria-label="Chargement des conversations">
      {[0, 1, 2, 3, 4].map((n) => (
        <div key={n} className="flex items-start gap-2.5 border-b border-mist-200/70 px-4 py-3.5" style={{ opacity: 1 - n * 0.15 }}>
          <Skeleton className="h-[34px] w-[34px] rounded-full" />
          <div className="flex-1 space-y-2 pt-0.5">
            <div className="flex justify-between">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-2.5 w-8" />
            </div>
            <Skeleton className="h-2.5 w-11/12" />
            <Skeleton className="h-4 w-16" />
          </div>
        </div>
      ))}
    </li>
  );
}

export function ListEmpty({
  searching,
  tab,
  segment,
  onReset
}: {
  searching: boolean;
  tab: ListTab;
  segment: FilterSegment;
  onReset: () => void;
}) {
  const filtered = searching || (tab === 'open' && segment !== 'all');
  const title = searching
    ? 'Aucun résultat'
    : tab === 'resolved'
      ? 'Aucune conversation résolue'
      : tab === 'snoozed'
        ? 'Aucune conversation en pause'
        : segment === 'mine'
          ? 'Rien ne vous est assigné'
          : segment === 'waiting'
            ? 'Personne n’attend de conseiller'
            : segment === 'bot'
              ? 'Aucune conversation avec le bot'
              : 'Boîte de réception vide';
  const text = searching
    ? 'Aucune conversation ne correspond à cette recherche.'
    : tab === 'snoozed'
      ? 'Les conversations mises en pause reviendront automatiquement dans « À traiter » à l’heure programmée ou dès qu’un nouveau message arrive.'
      : tab === 'open' && segment === 'all'
        ? 'Les nouvelles conversations du widget apparaîtront ici en temps réel.'
        : null;
  return (
    <li className="flex flex-col items-center px-6 py-14 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-mist-300/70 bg-white text-ink-400 shadow-card">
        <Icon
          name={searching ? 'search' : tab === 'resolved' ? 'check' : tab === 'snoozed' ? 'pause' : 'inbox'}
          className="h-5 w-5"
        />
      </span>
      <p className="mt-3 text-ui font-semibold text-ink">{title}</p>
      {text && <p className="mt-1 max-w-[220px] text-xs text-ink-500">{text}</p>}
      {filtered && (
        <button type="button" onClick={onReset} className="mt-3 text-xs font-medium text-lagoon-600 hover:underline">
          {searching ? 'Effacer la recherche' : 'Voir toutes les conversations'}
        </button>
      )}
    </li>
  );
}
