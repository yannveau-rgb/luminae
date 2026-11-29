'use client';

/**
 * Palette de commandes universelle « Lumen Command Bar » (Ctrl+K / Cmd+K).
 * Permet de sauter vers n'importe quelle vue, rechercher une conversation,
 * basculer le thème Lumen Nocturne ou replier la barre latérale au clavier.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { NAV_GROUPS, OVERVIEW, type NavKey } from '@/lib/navigation';
import { cn } from '@/lib/utils';

export interface CommandConversation {
  id: string;
  visitor_name: string | null;
  status: string;
  preview?: string | null;
}

interface CommandItem {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  icon: IconName;
  run: () => void;
}

export function CommandBar({
  open,
  onClose,
  isAdmin,
  conversations,
  darkMode,
  onNavigate,
  onOpenConversation,
  onToggleDarkMode,
  onToggleSidebar
}: {
  open: boolean;
  onClose: () => void;
  isAdmin: boolean;
  conversations: CommandConversation[];
  darkMode: boolean;
  onNavigate: (key: NavKey) => void;
  onOpenConversation: (id: string) => void;
  onToggleDarkMode: () => void;
  onToggleSidebar: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [];

    // Actions rapides
    list.push({
      id: 'act-theme',
      group: 'Actions rapides',
      label: darkMode ? 'Passer en thème clair' : 'Activer le thème sombre (Lumen Nocturne)',
      subtitle: 'Apparence du poste conseiller',
      icon: 'sparkles',
      run: () => {
        onToggleDarkMode();
        onClose();
      }
    });
    list.push({
      id: 'act-sidebar',
      group: 'Actions rapides',
      label: 'Replier / déplier la barre latérale',
      subtitle: 'Raccourci Ctrl+B / Cmd+B',
      icon: 'panel-collapse',
      run: () => {
        onToggleSidebar();
        onClose();
      }
    });

    // Conversations (toutes incluses avant filtrage pour que Cmd+K retrouve aussi les plus anciennes)
    const convSource = query.trim() ? conversations : conversations.slice(0, 12);
    for (const c of convSource) {
      list.push({
        id: `conv-${c.id}`,
        group: 'Conversations',
        label: c.visitor_name || 'Visiteur',
        subtitle: c.preview || `Statut : ${c.status}`,
        icon: 'inbox',
        run: () => {
          onOpenConversation(c.id);
          onClose();
        }
      });
    }

    // Navigation
    if (isAdmin) {
      list.push({
        id: `nav-${OVERVIEW.key}`,
        group: 'Navigation',
        label: OVERVIEW.label,
        subtitle: OVERVIEW.description,
        icon: OVERVIEW.icon,
        run: () => {
          onNavigate(OVERVIEW.key);
          onClose();
        }
      });
      for (const g of NAV_GROUPS) {
        for (const nav of g.items) {
          list.push({
            id: `nav-${nav.key}`,
            group: g.label,
            label: nav.label,
            subtitle: nav.description,
            icon: nav.icon,
            run: () => {
              onNavigate(nav.key);
              onClose();
            }
          });
        }
      }
    }

    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 14);
    return list
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          (it.subtitle ?? '').toLowerCase().includes(q) ||
          it.group.toLowerCase().includes(q)
      )
      .slice(0, 14);
  }, [conversations, darkMode, isAdmin, onClose, onNavigate, onOpenConversation, onToggleDarkMode, onToggleSidebar, query]);

  if (!open) return null;

  const safeIndex = Math.min(activeIndex, Math.max(0, items.length - 1));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Palette de commandes Luminae"
      className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/50 px-4 pt-[12vh] backdrop-blur-[2px] animate-fade-in"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setActiveIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
        } else if (e.key === 'Enter' && items[safeIndex]) {
          e.preventDefault();
          items[safeIndex].run();
        }
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg animate-scale-in overflow-hidden rounded-2xl border border-mist-300/70 bg-white shadow-panel"
      >
        <div className="flex items-center gap-2.5 border-b border-mist-200 px-4 py-3">
          <Icon name="search" className="h-4 w-4 shrink-0 text-ink-500" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Aller vers un menu, une conversation ou une action…"
            className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-400"
          />
          <kbd className="rounded-md border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-2xs text-ink-500">
            Échap
          </kbd>
        </div>

        <ul className="max-h-80 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <li className="px-3 py-8 text-center text-xs text-ink-500">Aucun résultat pour « {query} ».</li>
          ) : (
            items.map((item, idx) => (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.run}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors',
                    idx === safeIndex ? 'bg-lagoon-50 text-lagoon-700' : 'text-ink hover:bg-mist-50'
                  )}
                >
                  <span
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
                      idx === safeIndex ? 'bg-lagoon-100 text-lagoon-700' : 'bg-mist-100 text-ink-500'
                    )}
                  >
                    <Icon name={item.icon} className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-medium">{item.label}</span>
                    {item.subtitle && <span className="block truncate text-2xs text-ink-500">{item.subtitle}</span>}
                  </span>
                  <span className="shrink-0 text-2xs text-ink-400">{item.group}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );
}
