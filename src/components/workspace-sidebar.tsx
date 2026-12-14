'use client';

/**
 * Navigation latérale unique du back-office.
 *
 * Choix de conception :
 *  - deux entrées toujours visibles (Vue d'ensemble, Conversations) ;
 *  - cinq groupes repliés par défaut, ouverts automatiquement autour de la
 *    rubrique active : la barre reste courte sans cacher de fonctionnalité ;
 *  - repli en rail d'icônes sur ordinateur, tiroir plein écran sur mobile ;
 *  - un seul badge numérique, celui des conversations réellement en attente ;
 *  - l'entrée active est marquée par une goutte de verre liquide qui glisse
 *    d'une rubrique à l'autre (`LiquidIndicator`) plutôt que par un aplat fixe.
 */

import { useEffect, useRef, useState } from 'react';
import { LiquidIndicator } from '@/components/liquid';
import { BotOrb } from '@/components/widget/parts';
import { Avatar } from '@/components/inbox/parts';
import { ProfileModal } from '@/components/profile-modal';
import { PwaInstallButton } from '@/components/pwa-install-banner';
import { Icon, type IconName } from '@/components/icons';
import { cn } from '@/lib/utils';
import {
  NAV_GROUPS,
  OVERVIEW,
  groupOf,
  type NavGroup,
  type NavItem,
  type NavKey
} from '@/lib/navigation';
import type { Agent } from '@/lib/types';

const GROUP_ICONS: Record<string, IconName> = {
  support: 'inbox',
  agent: 'agent',
  channels: 'integrations',
  analytics: 'stats',
  settings: 'shield'
};

const CONVERSATIONS: NavItem = NAV_GROUPS.find((g) => g.id === 'support')!.items.find(
  (i) => i.key === 'inbox'
)!;

/** Groupes affichés sous les deux entrées principales (Conversations en est extraite). */
const GROUPS: NavGroup[] = NAV_GROUPS.map((g) => ({
  ...g,
  items: g.items.filter((i) => i.key !== 'inbox')
})).filter((g) => g.items.length > 0);

export function WorkspaceSidebar({
  agent,
  current,
  collapsed,
  waitingCount,
  unreadCount = 0,
  actionableCount,
  onNavigate,
  onToggleCollapse,
  onClose,
  onLogout,
  darkMode = false,
  onToggleDarkMode,
  onOpenCommandBar
}: {
  agent: Agent;
  current: NavKey;
  collapsed: boolean;
  waitingCount: number;
  unreadCount?: number;
  actionableCount?: number;
  onNavigate: (key: NavKey) => void;
  onToggleCollapse: () => void;
  onClose: () => void;
  onLogout: () => void;
  darkMode?: boolean;
  onToggleDarkMode?: () => void;
  onOpenCommandBar?: () => void;
}) {
  const [openGroups, setOpenGroups] = useState<string[]>(() => {
    const active = groupOf(current);
    return active ? [active.id] : [];
  });
  // Flyout popover en mode rail replié (pas de dépliage forcé de toute la sidebar).
  const [flyout, setFlyout] = useState<{ group: NavGroup; top: number } | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [profileOpen, setProfileOpen] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/agent/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!cancelled && j?.agent && typeof j.agent.is_online === 'boolean') {
          setIsOnline(j.agent.is_online);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggleOnlineStatus(next: boolean) {
    setIsOnline(next);
    window.dispatchEvent(new CustomEvent('luminae:agent-prefs', { detail: { is_online: next } }));
    try {
      await fetch('/api/agent/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_online: next })
      });
    } catch {}
  }

  useEffect(() => {
    if (!flyout) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFlyout(null);
    };
    const onClickOutside = () => setFlyout(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('click', onClickOutside);
    };
  }, [flyout]);

  // Le groupe de la page courante s'ouvre quand on change de rubrique.
  // Ajustement pendant le rendu (et non dans un effet) : pas de rendu en cascade.
  const [seenCurrent, setSeenCurrent] = useState<NavKey>(current);
  if (seenCurrent !== current) {
    setSeenCurrent(current);
    const active = groupOf(current);
    if (active && !openGroups.includes(active.id)) {
      setOpenGroups([...openGroups, active.id]);
    }
  }

  function toggleGroup(id: string) {
    setOpenGroups((prev) => (prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]));
  }

  function go(key: NavKey) {
    onNavigate(key);
    onClose();
  }

  const navRef = useRef<HTMLElement>(null);
  const badgeCount = typeof actionableCount === 'number' ? actionableCount : waitingCount;
  const hasAlert = badgeCount > 0 || unreadCount > 0;

  return (
    <div
      className={cn(
        'liquid-nav relative flex h-full w-64 flex-col pt-[env(safe-area-inset-top)] text-white transition-[width] duration-200 ease-out-soft md:pt-0',
        // Liseré spéculaire vertical : la tranche éclairée du verre.
        'after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-gradient-to-b after:from-aurora-300/30 after:via-white/10 after:to-white/5',
        collapsed && 'md:w-[60px]'
      )}
    >
      {/* Marque + repli */}
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 px-3">
        <button
          type="button"
          onClick={() => go(hasAlert ? 'inbox' : 'overview')}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1 text-left"
          title={
            hasAlert
              ? `Luminae — ${badgeCount} conversation(s) à traiter${unreadCount > 0 ? `, ${unreadCount} non lu(s)` : ''}`
              : 'Luminae — Vue d’ensemble'
          }
        >
          <BotOrb
            size={30}
            glow
            tone={hasAlert ? 'alert' : 'emerald'}
            pulseKey={badgeCount + unreadCount}
            speed={hasAlert ? 1.35 : 1}
          />
          <span className={cn('flex min-w-0 flex-col', collapsed && 'md:hidden')}>
            <span className="truncate font-display text-sm font-semibold leading-tight tracking-tight">Luminae</span>
            <span
              className={cn(
                'truncate text-2xs font-medium transition-colors',
                hasAlert ? 'text-coral-300' : 'text-aurora-300'
              )}
            >
              {badgeCount > 0
                ? `${badgeCount} à traiter`
                : unreadCount > 0
                  ? 'Messages à traiter'
                  : 'Support Hub'}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleCollapse}
          className={cn(
            'hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg text-mist-400 transition-colors hover:bg-white/10 hover:text-white md:flex',
            collapsed && 'md:mx-auto md:flex'
          )}
          title={collapsed ? 'Déployer la navigation' : 'Réduire en rail d’icônes'}
          aria-label={collapsed ? 'Déployer la navigation' : 'Réduire la navigation'}
          aria-expanded={!collapsed}
        >
          <Icon name="panel-collapse" className={cn('h-3.5 w-3.5 transition-transform', collapsed && 'rotate-180')} />
        </button>

        <button
          type="button"
          onClick={onClose}
          className="ml-auto flex h-7 w-7 items-center justify-center rounded-lg text-mist-400 transition-colors hover:bg-white/10 hover:text-white md:hidden"
          aria-label="Fermer le menu"
        >
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      </div>

      <nav
        ref={navRef}
        aria-label="Navigation principale"
        className="relative flex-1 overflow-y-auto overflow-x-hidden px-2 py-3"
      >
        <LiquidIndicator containerRef={navRef} watch={[current, openGroups, collapsed, agent.role]} />

        {/* Entrées principales, toujours accessibles */}
        <div className={cn('space-y-0.5', collapsed && 'md:hidden')}>
          {agent.role === 'admin' && (
            <SidebarLink
              item={OVERVIEW}
              active={current === 'overview'}
              onClick={() => go('overview')}
            />
          )}
          <SidebarLink
            item={CONVERSATIONS}
            active={current === 'inbox'}
            onClick={() => go('inbox')}
            badge={badgeCount}
            urgent={hasAlert}
          />
        </div>

        {/* Rail d'icônes quand la barre est repliée */}
        <div className={cn('hidden flex-col items-center gap-1 md:flex', !collapsed && 'md:hidden')}>
          {agent.role === 'admin' && (
            <>
              <RailButton
                icon="overview"
                label={OVERVIEW.label}
                active={current === 'overview'}
                onClick={() => {
                  setFlyout(null);
                  go('overview');
                }}
              />
              <RailButton
                icon="inbox"
                label={`${CONVERSATIONS.label}${badgeCount > 0 ? ` — ${badgeCount} à traiter` : ''}`}
                badge={badgeCount}
                urgent={hasAlert}
                active={current === 'inbox'}
                onClick={() => {
                  setFlyout(null);
                  go('inbox');
                }}
              />
              <div className="my-2 h-px w-6 bg-white/10" />
              {GROUPS.map((group) => (
                <RailButton
                  key={group.id}
                  icon={GROUP_ICONS[group.id] ?? 'overview'}
                  label={group.label}
                  active={group.items.some((i) => i.key === current) || flyout?.group.id === group.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    setFlyout((prev) =>
                      prev?.group.id === group.id
                        ? null
                        : { group, top: Math.min(rect.top, window.innerHeight - 260) }
                    );
                  }}
                />
              ))}
            </>
          )}
          {agent.role !== 'admin' && (
            <RailButton
              icon="inbox"
              label={`${CONVERSATIONS.label}${badgeCount > 0 ? ` — ${badgeCount} à traiter` : ''}`}
              badge={badgeCount}
              urgent={hasAlert}
              active
              onClick={() => go('inbox')}
            />
          )}
        </div>

        {/* Flyout Popover en verre liquide pour les groupes en mode replié */}
        {collapsed && flyout && (
          <div
            role="menu"
            aria-label={flyout.group.label}
            onClick={(e) => e.stopPropagation()}
            style={{ top: Math.max(12, flyout.top) }}
            className="liquid-glass-ink fixed left-[64px] z-50 w-56 animate-pop-in rounded-xl p-1.5 shadow-pop"
          >
            <p className="px-2.5 py-1 text-2xs font-semibold uppercase tracking-[0.08em] text-ink-300">
              {flyout.group.label}
            </p>
            <ul className="mt-0.5 space-y-0.5">
              {flyout.group.items.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setFlyout(null);
                      go(item.key);
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-ui transition-colors',
                      current === item.key
                        ? 'bg-white/10 font-medium text-white'
                        : 'text-mist-300 hover:bg-white/5 hover:text-white'
                    )}
                  >
                    <Icon name={item.icon} className="h-3.5 w-3.5 shrink-0 text-aurora-300" />
                    <span className="truncate">{item.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Groupes détaillés */}
        {agent.role === 'admin' && (
          <div className={cn('mt-3 space-y-1 border-t border-white/10 pt-3', collapsed && 'md:hidden')}>
            {GROUPS.map((group) => {
              const open = openGroups.includes(group.id);
              const active = group.items.some((i) => i.key === current);
              return (
                <div key={group.id}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    aria-expanded={open}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                      active ? 'text-mist-200' : 'text-ink-300 hover:text-mist-200'
                    )}
                  >
                    <Icon name={GROUP_ICONS[group.id] ?? 'overview'} className="h-3.5 w-3.5 shrink-0" />
                    <span className="flex-1 truncate text-2xs font-semibold uppercase tracking-[0.08em]">{group.label}</span>
                    <Icon
                      name="chevron-down"
                      className={cn('h-3 w-3 shrink-0 transition-transform duration-200 ease-out-soft', !open && '-rotate-90')}
                    />
                  </button>

                  {open && (
                    <ul className="mb-1.5 ml-[13px] mt-0.5 animate-fade-in space-y-0.5 border-l border-white/10 pl-2">
                      {group.items.map((item) => (
                        <li key={item.key}>
                          <SidebarLink item={item} active={current === item.key} onClick={() => go(item.key)} nested />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {agent.role !== 'admin' && (
          <p className={cn('mt-4 rounded-lg bg-white/5 px-2.5 py-2 text-2xs text-ink-300', collapsed && 'md:hidden')}>
            Les réglages sont réservés aux administrateurs.
          </p>
        )}
      </nav>

      {/* Raccourcis rapides : Palette Cmd+K & Thème Lumen Nocturne + Compte connecté */}
      <div className="shrink-0 space-y-2 border-t border-white/10 p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        <div className={cn('flex items-center gap-1.5', collapsed && 'md:flex-col')}>
          {onOpenCommandBar && (
            <button
              type="button"
              onClick={onOpenCommandBar}
              title="Palette de commandes (Ctrl+K / Cmd+K)"
              aria-label="Ouvrir la palette de commandes"
              className={cn(
                'flex h-7 items-center justify-center gap-1.5 rounded-lg bg-white/5 text-2xs font-medium text-mist-300 transition-colors hover:bg-white/10 hover:text-white',
                collapsed ? 'w-7 px-0' : 'flex-1 justify-between px-2.5'
              )}
            >
              <span className="flex items-center gap-1.5">
                <Icon name="search" className="h-3.5 w-3.5 shrink-0" />
                {!collapsed && <span>Aller à…</span>}
              </span>
              {!collapsed && (
                <kbd className="rounded bg-white/10 px-1 py-0.5 font-mono text-2xs text-mist-300">Ctrl K</kbd>
              )}
            </button>
          )}
          {onToggleDarkMode && (
            <button
              type="button"
              onClick={onToggleDarkMode}
              title={darkMode ? 'Passer en thème clair' : 'Passer en thème sombre (Lumen Nocturne)'}
              aria-label={darkMode ? 'Passer en thème clair' : 'Passer en thème sombre'}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/5 text-mist-300 transition-colors hover:bg-white/10 hover:text-aurora-300"
            >
              <Icon name={darkMode ? 'sparkles' : 'clock'} className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <PwaInstallButton variant="sidebar" collapsed={collapsed} />

        {/* Bouton 1-clic En ligne / Hors ligne (impacte routage & hotline) */}
        <button
          type="button"
          onClick={() => toggleOnlineStatus(!isOnline)}
          title={
            isOnline
              ? 'Vous êtes En ligne (vous recevez les nouveaux tickets et appels). Cliquez pour passer Hors ligne.'
              : 'Vous êtes Hors ligne (aucune nouvelle attribution auto). Cliquez pour passer En ligne.'
          }
          className={cn(
            'flex h-7 w-full items-center gap-2 rounded-lg border px-2 text-2xs font-semibold transition',
            isOnline
              ? 'border-lagoon-500/40 bg-lagoon-600/20 text-aurora-300 hover:bg-lagoon-600/30'
              : 'border-white/15 bg-white/5 text-mist-400 hover:bg-white/10 hover:text-white',
            collapsed && 'md:justify-center md:px-0'
          )}
        >
          <span
            aria-hidden
            className={cn('h-2 w-2 shrink-0 rounded-full', isOnline ? 'bg-aurora-400 shadow-[0_0_6px_#34d399]' : 'bg-mist-400')}
          />
          {!collapsed && <span className="truncate">{isOnline ? 'En ligne · Disponible' : 'Hors ligne · Pause'}</span>}
        </button>

        <div className={cn('flex items-center gap-2', collapsed && 'md:justify-center')}>
          <button
            type="button"
            onClick={() => setProfileOpen(true)}
            title="Mon profil et mot de passe"
            className={cn(
              'flex min-w-0 flex-1 items-center gap-2 rounded-lg p-0.5 text-left transition hover:bg-white/5',
              collapsed && 'md:flex-none md:justify-center'
            )}
          >
            <Avatar name={agent.full_name ?? agent.email} url={agent.avatar_url} size={28} online={isOnline} />
            <div className={cn('min-w-0 flex-1', collapsed && 'md:hidden')}>
              <p className="truncate text-xs font-semibold text-white">{agent.full_name ?? agent.email}</p>
              <p className="truncate text-2xs text-aurora-300">
                {agent.role === 'admin' ? 'Administrateur' : 'Conseiller'} · Profil
              </p>
            </div>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-mist-400 transition-colors hover:bg-white/10 hover:text-white"
            title="Se déconnecter"
            aria-label="Se déconnecter"
          >
            <Icon name="logout" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {profileOpen && (
        <ProfileModal
          agent={agent}
          isOnline={isOnline}
          onToggleOnline={toggleOnlineStatus}
          onClose={() => setProfileOpen(false)}
        />
      )}
    </div>
  );
}

function SidebarLink({
  item,
  active,
  onClick,
  badge,
  urgent,
  nested
}: {
  item: NavItem;
  active: boolean;
  onClick: () => void;
  badge?: number;
  urgent?: boolean;
  nested?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      data-liquid-active={active ? 'true' : undefined}
      title={item.description}
      className={cn(
        // Pas d'aplat actif : la goutte (LiquidIndicator) passe dessous.
        'group relative flex w-full items-center gap-2.5 rounded-lg py-1.5 text-left text-ui transition-colors duration-150',
        nested ? 'px-2' : 'px-2.5',
        active ? 'font-medium text-white' : 'text-mist-400 hover:bg-white/5 hover:text-white'
      )}
    >
      <Icon
        name={item.icon}
        className={cn(
          'h-4 w-4 shrink-0 transition-colors',
          active ? 'text-aurora-300 drop-shadow-[0_0_6px_rgba(47,198,212,0.6)]' : 'text-ink-300 group-hover:text-white'
        )}
      />
      <span className="truncate">{item.label}</span>
      {typeof badge === 'number' && badge > 0 && (
        <span
          className={cn(
            'ml-auto flex shrink-0 items-center gap-1 rounded-full bg-coral-500 px-1.5 text-2xs font-bold leading-4 tabular-nums text-white shadow-card',
            urgent && 'ring-2 ring-coral-300/50'
          )}
          aria-label={`${badge} à traiter`}
        >
          {urgent && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden />}
          <span>{badge > 99 ? '99+' : badge}</span>
        </span>
      )}
    </button>
  );
}

function RailButton({
  icon,
  label,
  badge,
  urgent,
  active,
  onClick
}: {
  icon: IconName;
  label: string;
  badge?: number;
  urgent?: boolean;
  active: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      data-liquid-active={active ? 'true' : undefined}
      className={cn(
        'group relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors duration-150',
        active ? 'text-aurora-300' : 'text-mist-400 hover:bg-white/5 hover:text-white'
      )}
    >
      <Icon name={icon} className="h-[17px] w-[17px]" />
      {typeof badge === 'number' && badge > 0 && (
        <span
          className={cn(
            'absolute -right-0.5 -top-0.5 flex min-w-[17px] items-center justify-center rounded-full bg-coral-500 px-1 text-2xs font-bold leading-4 tabular-nums text-white shadow-card',
            urgent && 'ring-2 ring-coral-300/60'
          )}
          aria-hidden
        >
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  );
}
