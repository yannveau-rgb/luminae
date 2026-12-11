'use client';

/** Coquille unifiée Luminae : Navigation permanente à gauche (Rail / Développé / Mobile Drawer) + Conversations + Paramétrages. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/client';
import { BotOrb } from '@/components/widget/parts';
import { cn, timeAgo } from '@/lib/utils';
import type { Agent, ConversationPriority, ConversationStatus, Notification as AppNotification } from '@/lib/types';
import { formatTicketRef } from '@/lib/support-helpers';
import {
  ConversationRow,
  ListEmpty,
  ListSkeleton,
  ListTabs,
  ProfileFilterPills,
  SearchField,
  SegmentFilters,
  SelectionBar,
  type FilterSegment,
  type ProfileFilter
} from './list';
import { normalizeProfileKey } from '@/lib/profiles';
import { CannedPanel } from './canned-panel';
import { AdminWorkspace } from '@/components/admin/workspace';
import { WorkspaceSidebar } from '@/components/workspace-sidebar';
import { CommandBar } from '@/components/command-bar';
import { PwaInstallBanner } from '@/components/pwa-install-banner';
import { Icon } from '@/components/icons';
import { resolveTab, type AdminTabKey, type NavKey } from '@/lib/navigation';
import {
  getNotificationPermission,
  notificationSupported,
  playNotificationSound,
  registerNotificationServiceWorker,
  requestNotificationPermission,
  showBrowserNotification
} from '@/lib/browser-notify';

export interface InboxItem {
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
  created_at?: string;
  visitor_id: string;
  visitor_name: string | null;
  visitor_profile?: string | null;
  source_url?: string | null;
  tags?: string[] | null;
  assigned_agent_id: string | null;
  assigned_name: string | null;
  unread_count: number;
  escalated_at: string | null;
  updated_at: string;
  last_message: { sender: string; agent_id?: string | null; agent_name?: string | null; content: string; created_at: string } | null;
}


export function InboxShell({
  agent,
  selectedId,
  initialView = 'inbox',
  children
}: {
  agent: Agent;
  selectedId: string | null;
  initialView?: string;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = supabaseBrowser();

  const queryTab = searchParams?.get('tab') || searchParams?.get('view') || null;
  // L'URL est la source de vérité : un lien partagé (`?tab=…`) ouvre le bon écran,
  // et les routes historiques (`telephony`, `view`) restent résolues.
  // Un conseiller non administrateur reste toujours sur la boîte de réception.
  const isAdmin = agent.role === 'admin';
  const resolvedTab: NavKey =
    resolveTab(queryTab) ??
    (initialView === 'inbox' ? 'inbox' : (resolveTab(initialView) ?? 'overview'));
  const currentView: NavKey = isAdmin ? resolvedTab : 'inbox';
  // Persistance du repli de la sidebar (initialisation déterministe SSR, hydratée après montage pour éviter React #418).
  const [railCollapsed, setRailCollapsed] = useState<boolean>(!isAdmin);
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [commandOpen, setCommandOpen] = useState<boolean>(false);

  const toggleRail = useCallback(() => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('luminae:rail-collapsed', next ? '1' : '0');
      } catch {}
      return next;
    });
  }, []);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('dark', next);
      }
      try {
        localStorage.setItem('luminae:theme', next ? 'dark' : 'light');
      } catch {}
      return next;
    });
  }, []);

  // Restaure le thème Lumen Nocturne, l'état de la barre latérale et les raccourcis Cmd/Ctrl+B et Cmd/Ctrl+K.
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem('luminae:theme');
      const isDark = savedTheme === 'dark';
      if (isDark) {
        document.documentElement.classList.add('dark');
        setDarkMode(true);
      }
      const savedRail = localStorage.getItem('luminae:rail-collapsed');
      if (savedRail === '1') setRailCollapsed(true);
      else if (savedRail === '0') setRailCollapsed(false);
      const rawViews = localStorage.getItem('luminae:inbox-views');
      if (rawViews) {
        const parsed = JSON.parse(rawViews);
        if (Array.isArray(parsed)) setSavedViews(parsed);
      }
    } catch {}
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((o) => !o);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        const isEditable = (e.target as HTMLElement | null)?.isContentEditable;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || isEditable) return;
        e.preventDefault();
        toggleRail();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [toggleRail]);
  // Tablette (768-1023 px) : la navigation complète (256 px) plus la liste ne
  // laissaient que 232 px à la conversation. Elle passe en rail d'icônes.
  const [isTablet, setIsTablet] = useState(false);
  // Sur tablette, le rail est replié par défaut mais reste dépliable ; ce choix
  // est distinct de celui de l'ordinateur, qu'il ne doit pas modifier en silence.
  const [tabletExpanded, setTabletExpanded] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px) and (max-width: 1023px)');
    const update = () => setIsTablet(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const [tab, setTab] = useState<'open' | 'snoozed' | 'resolved'>('open');
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);
  const [segment, setSegment] = useState<FilterSegment>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [items, setItems] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  // Dernier état connu des conversations ouvertes : sous l'onglet « Résolues »,
  // `items` ne contient que les résolues, or les compteurs (segments, badge
  // « Attente », non-lus) doivent toujours refléter les ouvertes.
  const [openItems, setOpenItems] = useState<InboxItem[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [inboxRealtimeOk, setInboxRealtimeOk] = useState(false);
  const [profileFilter, setProfileFilter] = useState<ProfileFilter>('all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [botFilter, setBotFilter] = useState<string>('all');
  const [inboxBrands, setInboxBrands] = useState<Array<{ id: string; name: string; primary_color: string }>>([]);
  const [inboxBots, setInboxBots] = useState<Array<{ id: string; brand_id: string; name: string; display_name: string }>>([]);
  const [quickView, setQuickView] = useState<'all' | 'urgent' | 'email' | 'snoozed'>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [savedViews, setSavedViews] = useState<
    Array<{ id: string; name: string; segment: FilterSegment; profile: ProfileFilter; quickView: 'all' | 'urgent' | 'email' | 'snoozed'; q: string }>
  >([]);

  const [newViewOpen, setNewViewOpen] = useState(false);
  const [newViewName, setNewViewName] = useState('');

  function submitCurrentView(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const clean = newViewName.trim();
    if (!clean) return;
    const next = [
      ...savedViews,
      { id: `v_${Date.now()}`, name: clean.slice(0, 28), segment, profile: profileFilter, quickView, q: searchQuery }
    ].slice(-6);
    setSavedViews(next);
    setNewViewName('');
    setNewViewOpen(false);
    try {
      localStorage.setItem('luminae:inbox-views', JSON.stringify(next));
    } catch {}
  }

  function deleteSavedView(id: string) {
    const next = savedViews.filter((v) => v.id !== id);
    setSavedViews(next);
    try {
      localStorage.setItem('luminae:inbox-views', JSON.stringify(next));
    } catch {}
  }
  const [notifs, setNotifs] = useState<AppNotification[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [cannedOpen, setCannedOpen] = useState(false);
  const [browserPermission, setBrowserPermission] = useState<NotificationPermission | null>(null);
  const [incomingAlert, setIncomingAlert] = useState<{
    id: string;
    visitorName: string;
    brandName: string | null;
    preview: string;
    at: number;
  } | null>(null);
  const prevOpenSnapshotRef = useRef<Map<string, { lastAt: string; unread: number }> | null>(null);
  const hasLoadedOpenOnceRef = useRef<boolean>(false);
  const incomingToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const agentNotifPrefsRef = useRef<{
    is_online: boolean;
    silent_mode: boolean;
    browser: boolean;
    sound: boolean;
    mute_when_offline: boolean;
  }>({
    is_online: true,
    silent_mode: false,
    browser: true,
    sound: true,
    mute_when_offline: true
  });

  useEffect(() => {
    fetch('/api/agent/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j?.agent) return;
        const p = j.agent.notification_prefs ?? {};
        agentNotifPrefsRef.current = {
          is_online: j.agent.is_online !== false,
          silent_mode: Boolean(j.agent.silent_mode),
          browser: p.browser !== false,
          sound: p.sound !== false,
          mute_when_offline: p.mute_when_offline !== false
        };
      })
      .catch(() => {});

    const onPrefsEvent = (e: Event) => {
      const detail = (e as CustomEvent).detail ?? {};
      const cur = agentNotifPrefsRef.current;
      const np = detail.notification_prefs ?? {};
      agentNotifPrefsRef.current = {
        is_online: typeof detail.is_online === 'boolean' ? detail.is_online : cur.is_online,
        silent_mode: typeof detail.silent_mode === 'boolean' ? detail.silent_mode : cur.silent_mode,
        browser: typeof np.browser === 'boolean' ? np.browser : cur.browser,
        sound: typeof np.sound === 'boolean' ? np.sound : cur.sound,
        mute_when_offline: typeof np.mute_when_offline === 'boolean' ? np.mute_when_offline : cur.mute_when_offline
      };
    };
    window.addEventListener('luminae:agent-prefs', onPrefsEvent);
    return () => window.removeEventListener('luminae:agent-prefs', onPrefsEvent);
  }, []);

  // Multi-sélection et actions groupées (résolution par lot)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState<boolean>(false);
  // Mode « Sélectionner » explicite : au toucher, il n'y a pas de survol pour
  // révéler les cases à cocher.
  const [selectMode, setSelectMode] = useState<boolean>(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSelectedIds([]);
    setSelectMode(false);
  }, [tab, segment]);

  useEffect(() => {
    const perm = getNotificationPermission();
    setBrowserPermission(perm);
    if (perm === 'granted') {
      registerNotificationServiceWorker().catch(() => {});
    }
  }, []);

  // Échap ferme le tiroir de navigation et le centre de notifications.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        setNotifOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Le tiroir masque la barre d'onglets, donc le bouton « Plus » qui avait le
  // focus : on place le focus dans le tiroir, puis on le rend à « Plus » à la
  // fermeture, sans quoi il retombe sur <body> pour un utilisateur clavier.
  const menuWasOpen = useRef(false);
  useEffect(() => {
    if (mobileMenuOpen) {
      document.querySelector<HTMLButtonElement>('aside [aria-label="Fermer le menu"]')?.focus();
    } else if (menuWasOpen.current) {
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-flow-key="more"]')?.focus());
    }
    menuWasOpen.current = mobileMenuOpen;
  }, [mobileMenuOpen]);

  async function enableBrowserNotifications() {
    const perm = await requestNotificationPermission();
    setBrowserPermission(perm);
  }

  const load = useCallback(async (resolved: boolean) => {
    // Une erreur ne doit jamais passer pour une boîte vide : on garde la liste
    // précédente et on lève un indicateur d'erreur avec « Réessayer ».
    const fetchList = async (wantResolved: boolean): Promise<InboxItem[] | null> => {
      const r = await fetch(`/api/agent/inbox${wantResolved ? '?resolved=1' : ''}`, { cache: 'no-store' });
      if (!r.ok) return null;
      const j = await r.json();
      if (Array.isArray(j.brands)) setInboxBrands(j.brands);
      if (Array.isArray(j.bots)) setInboxBots(j.bots);
      return (j.conversations ?? []) as InboxItem[];
    };
    try {
      const next = await fetchList(resolved);
      if (next === null) {
        setLoadError(true);
      } else {
        setLoadError(false);
        setItems((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        if (!resolved) {
          hasLoadedOpenOnceRef.current = true;
          setOpenItems((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        }
      }
      if (resolved) {
        // Compteurs des ouvertes : rafraîchis à chaque rechargement de l'onglet
        // « Résolues » (déclenché par Realtime / filet de sécurité, pas en boucle).
        const open = await fetchList(false).catch(() => null);
        if (open) {
          hasLoadedOpenOnceRef.current = true;
          setOpenItems((prev) => (JSON.stringify(prev) === JSON.stringify(open) ? prev : open));
        }
      }
    } catch (err) {
      console.error('[inbox] load error', err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadNotifs = useCallback(async () => {
    const res = await fetch('/api/agent/notifications', { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      const next = j.notifications ?? [];
      setNotifs((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    load(tab === 'resolved');
  }, [tab, load]);

  useEffect(() => {
    loadNotifs();
  }, [loadNotifs]);

  // Temps réel : mises à jour de la boîte + notifications personnelles
  useEffect(() => {
    let inbox: ReturnType<typeof supabase.channel> | null = null;
    let perso: ReturnType<typeof supabase.channel> | null = null;
    let inboxDebounce: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    (async () => {
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken || disposed) return;
      await supabase.realtime.setAuth(accessToken);
      if (disposed) return;

      // Debounce 600 ms sur inbox:update : réactif dès l'arrivée d'un message tout en évitant les rafales.
      const scheduleInboxReload = () => {
        if (inboxDebounce) clearTimeout(inboxDebounce);
        inboxDebounce = setTimeout(() => {
          inboxDebounce = null;
          if (!disposed) load(tab === 'resolved');
        }, 600);
      };

      // Anti-spam notifications : au plus 1 alerte sonore/navigateur toutes les 5 s.
      let lastNotifAlertAt = 0;

      // Canaux privés : voir `src/lib/broadcast.ts`.
      inbox = supabase.channel('inbox:all', { config: { private: true } });
      inbox.on('broadcast', { event: 'inbox:update' }, scheduleInboxReload).subscribe((st) => {
        if (!disposed) setInboxRealtimeOk(st === 'SUBSCRIBED');
      });

      perso = supabase.channel(`agent:${agent.id}`, { config: { private: true } });
      perso
        .on('broadcast', { event: 'notification:new' }, ({ payload }: { payload: AppNotification }) => {
          setNotifs((n) => [payload, ...n.filter((x) => x.id !== payload.id)]);
          const prefs = agentNotifPrefsRef.current;
          if (prefs.silent_mode) return;
          if (prefs.mute_when_offline && !prefs.is_online) return;
          const now = Date.now();
          if (now - lastNotifAlertAt >= 5000) {
            lastNotifAlertAt = now;
            if (prefs.sound) playNotificationSound();
            if (prefs.browser) {
              showBrowserNotification({
                title: payload.title,
                body: payload.body,
                url: payload.conversation_id ? `/inbox/${payload.conversation_id}` : '/inbox',
                onClick: () => {
                  if (payload.conversation_id) {
                    router.push(`/inbox/${payload.conversation_id}`);
                  }
                }
              });
            }
          }
        })
        .subscribe();
    })();

    return () => {
      disposed = true;
      if (inboxDebounce) clearTimeout(inboxDebounce);
      if (inbox) supabase.removeChannel(inbox);
      if (perso) supabase.removeChannel(perso);
    };
  }, [supabase, agent.id, tab, load, router]);

  // Filet de sécurité adaptatif : 15 s si Realtime indisponible, 60 s seulement en mode nominal + resync au retour sur l'onglet
  useEffect(() => {
    const ms = inboxRealtimeOk ? 60_000 : 15_000;
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      load(tab === 'resolved');
      loadNotifs();
    }, ms);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        load(tab === 'resolved');
        loadNotifs();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [inboxRealtimeOk, load, loadNotifs, tab]);

  async function logout() {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  async function markAllRead() {
    setNotifs([]);
    await fetch('/api/agent/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
  }

  async function openNotification(n: AppNotification) {
    if (n.conversation_id) {
      router.push(`/inbox/${n.conversation_id}`);
    }
    setNotifOpen(false);
    await fetch('/api/agent/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: n.id })
    });
  }

  // Filtrage intelligent en mémoire
  const filteredItems = useMemo(() => {
    let list = items;
    const isActiveSnooze = (c: InboxItem) =>
      Boolean(c.snoozed_until && new Date(c.snoozed_until).getTime() > nowMs);

    // Filtre par onglet et segment
    if (tab === 'resolved') {
      list = list.filter((i) => i.status === 'resolved');
    } else if (tab === 'snoozed') {
      list = list.filter((i) => i.status !== 'resolved' && isActiveSnooze(i));
    } else {
      list = list.filter((i) => i.status !== 'resolved' && !isActiveSnooze(i));
      if (segment === 'mine') {
        list = list.filter((i) => i.assigned_agent_id === agent.id);
      } else if (segment === 'waiting') {
        list = list.filter((i) => i.status === 'waiting');
      } else if (segment === 'bot') {
        list = list.filter((i) => i.status === 'bot');
      }
    }

    // Filtre de recherche textuelle (nom, email, entreprise, tags, résumé, message, conseiller ou #LUM-XXXX)
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((i) => {
        const name = (i.visitor_name ?? '').toLowerCase();
        const email = ((i as any).visitor_email ?? '').toLowerCase();
        const company = ((i as any).visitor_company ?? '').toLowerCase();
        const summary = ((i as any).summary ?? '').toLowerCase();
        const tags = Array.isArray(i.tags) ? i.tags.join(' ').toLowerCase() : '';
        const msg = (i.last_message?.content ?? '').toLowerCase();
        const assigned = (i.assigned_name ?? '').toLowerCase();
        const ticket = formatTicketRef(i.ticket_number, i.id).toLowerCase();
        return (
          name.includes(q) ||
          email.includes(q) ||
          company.includes(q) ||
          summary.includes(q) ||
          tags.includes(q) ||
          msg.includes(q) ||
          assigned.includes(q) ||
          ticket.includes(q)
        );
      });
    }

    // Tri prioritaire sur les dossiers à traiter : P1 Urgent en tête ; sur En pause : prochaine échéance en tête
    if (tab === 'open') {
      const score = (i: InboxItem) => {
        if (i.priority === 'urgent') return 2;
        if (i.priority === 'low') return 0;
        return 1;
      };
      list = [...list].sort((a, b) => score(b) - score(a) || b.updated_at.localeCompare(a.updated_at));
    } else if (tab === 'snoozed') {
      list = [...list].sort((a, b) => (a.snoozed_until ?? '').localeCompare(b.snoozed_until ?? ''));
    }

    if (profileFilter !== 'all') {
      list = list.filter((c) => normalizeProfileKey(c.visitor_profile) === profileFilter);
    }

    if (botFilter !== 'all') {
      list = list.filter((c) => c.bot_id === botFilter);
    } else if (brandFilter !== 'all') {
      list = list.filter((c) => c.brand_id === brandFilter);
    }

    if (quickView === 'urgent') {
      list = list.filter((c) => c.priority === 'urgent');
    } else if (quickView === 'email') {
      list = list.filter(
        (c) =>
          (c.source_url ?? '').startsWith('email://') ||
          (Array.isArray(c.tags) && c.tags.includes('email'))
      );
    } else if (quickView === 'snoozed') {
      list = list.filter((c) => isActiveSnooze(c));
    }

    return list;
  }, [items, tab, segment, searchQuery, agent.id, profileFilter, brandFilter, botFilter, quickView, nowMs]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function selectAll() {
    if (selectedIds.length === filteredItems.length && filteredItems.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredItems.map((i) => i.id));
    }
  }

  function clearSelection() {
    setSelectedIds([]);
  }

  async function executeBulkAction(action: 'resolve' | 'reopen' = 'resolve') {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await fetch('/api/agent/conversations/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedIds, action })
      });
      if (res.ok) {
        setSelectedIds([]);
        setSelectMode(false);
        await load(tab === 'resolved');
      }
    } catch (err) {
      console.error('[bulk] error', err);
    } finally {
      setBulkBusy(false);
    }
  }

  // Compteurs pour chaque segment (uniquement sur les dossiers actifs, hors pause)
  const counts = useMemo(() => {
    const activeOpen = openItems.filter(
      (i) => i.status !== 'resolved' && !(i.snoozed_until && new Date(i.snoozed_until).getTime() > nowMs)
    );
    const snoozed = openItems.filter(
      (i) => i.status !== 'resolved' && Boolean(i.snoozed_until && new Date(i.snoozed_until).getTime() > nowMs)
    ).length;
    const actionable = activeOpen.filter(
      (i) =>
        i.status === 'waiting' ||
        (i.unread_count || 0) > 0 ||
        (i.status === 'assigned' && i.last_message?.sender === 'visitor')
    ).length;
    return {
      all: activeOpen.length,
      mine: activeOpen.filter((i) => i.assigned_agent_id === agent.id).length,
      waiting: activeOpen.filter((i) => i.status === 'waiting').length,
      bot: activeOpen.filter((i) => i.status === 'bot').length,
      snoozed,
      actionable,
      unreadTotal: activeOpen.reduce((acc, i) => acc + (i.unread_count || 0), 0)
    };
  }, [openItems, agent.id, nowMs]);

  // Indicateur dans le titre de l'onglet navigateur
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title =
      counts.actionable > 0
        ? `(${counts.actionable}) Luminae — Support client`
        : 'Luminae — Support client IA, chatbot et Copilot';
  }, [counts.actionable]);

  // Détection temps réel d'un nouveau message visiteur hors de la conversation active → alerte visuelle
  useEffect(() => {
    if (!hasLoadedOpenOnceRef.current) return;

    const currentMap = new Map<string, { lastAt: string; unread: number }>();
    for (const item of openItems) {
      currentMap.set(item.id, {
        lastAt: item.last_message?.created_at ?? item.updated_at,
        unread: item.unread_count || 0
      });
    }

    const prevMap = prevOpenSnapshotRef.current;
    prevOpenSnapshotRef.current = currentMap;
    if (!prevMap) return;

    const candidates = openItems
      .filter((i) => {
        if (i.status === 'resolved') return false;
        if (i.snoozed_until && new Date(i.snoozed_until).getTime() > Date.now()) return false;
        if (i.last_message?.sender !== 'visitor') return false;
        if (currentView === 'inbox' && selectedId === i.id) return false;
        const prev = prevMap.get(i.id);
        const curLastAt = i.last_message?.created_at ?? i.updated_at;
        if (!prev) return true;
        return curLastAt !== prev.lastAt || (i.unread_count || 0) > prev.unread;
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

    if (candidates.length === 0) return;
    const latest = candidates[0];
    setIncomingAlert({
      id: latest.id,
      visitorName: latest.visitor_name || 'Visiteur anonyme',
      brandName: latest.brand_name || null,
      preview: latest.last_message?.content || 'Nouveau message reçu',
      at: Date.now()
    });

    const prefs = agentNotifPrefsRef.current;
    if (!prefs.silent_mode && prefs.sound && (!prefs.mute_when_offline || prefs.is_online)) {
      playNotificationSound();
    }

    if (incomingToastTimerRef.current) clearTimeout(incomingToastTimerRef.current);
    incomingToastTimerRef.current = setTimeout(() => {
      setIncomingAlert(null);
      incomingToastTimerRef.current = null;
    }, 9000);
  }, [openItems, currentView, selectedId]);

  // Ferme automatiquement l'alerte si l'agent ouvre cette conversation
  useEffect(() => {
    if (incomingAlert && currentView === 'inbox' && selectedId === incomingAlert.id) {
      setIncomingAlert(null);
    }
  }, [incomingAlert, currentView, selectedId]);

  useEffect(() => {
    return () => {
      if (incomingToastTimerRef.current) clearTimeout(incomingToastTimerRef.current);
    };
  }, []);

  // Raccourcis clavier (j/k et flèches pour changer de conversation)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (currentView !== 'inbox') return;
      // Le composeur et l'édition de message sont des `contentEditable` : sans
      // ce garde, taper « j »/« k » ou les flèches pendant la rédaction changeait
      // de conversation et perdait le texte saisi.
      // La cible peut ne pas être un élément (événement émis sur window) :
      // `closest` n'existerait pas et le gestionnaire planterait.
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (target.isContentEditable) return;
      if (target.closest('[contenteditable="true"], [role="textbox"], [role="dialog"]')) return;
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && searchRef.current?.offsetParent) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (filteredItems.length === 0) return;

      const currentIndex = filteredItems.findIndex((i) => i.id === selectedId);

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIndex = currentIndex < filteredItems.length - 1 ? currentIndex + 1 : 0;
        router.push(`/inbox/${filteredItems[nextIndex].id}`);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIndex = currentIndex > 0 ? currentIndex - 1 : filteredItems.length - 1;
        router.push(`/inbox/${filteredItems[prevIndex].id}`);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [filteredItems, selectedId, router, currentView]);

  function switchNav(view: NavKey) {
    setMobileMenuOpen(false);
    if (view === 'inbox') {
      router.push(selectedId ? `/inbox/${selectedId}` : '/inbox');
    } else if (view === 'guide') {
      router.push('/guide');
    } else {
      router.push(`/admin?tab=${view}`);
    }
  }

  return (
    <div className="flex h-[100dvh] w-screen overflow-hidden bg-mist-100">
      {/* Backdrop Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 animate-fade-in bg-ink-950/50 backdrop-blur-[3px] md:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden
        />
      )}

      {/* ── Navigation principale (rail repliable, tiroir sur mobile) ─────────── */}
      <aside
        aria-label="Navigation"
        className={cn(
          'fixed inset-y-0 left-0 z-50 shrink-0 shadow-2xl transition-transform duration-300 ease-out-soft md:static md:z-40 md:shadow-none',
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        )}
      >
        <WorkspaceSidebar
          agent={agent}
          current={currentView}
          collapsed={(isTablet ? !tabletExpanded : railCollapsed) && !mobileMenuOpen}
          waitingCount={counts.waiting}
          unreadCount={counts.unreadTotal}
          actionableCount={counts.actionable}
          onNavigate={switchNav}
          onToggleCollapse={() => (isTablet ? setTabletExpanded((v) => !v) : toggleRail())}
          onClose={() => setMobileMenuOpen(false)}
          onLogout={logout}
          darkMode={darkMode}
          onToggleDarkMode={toggleDarkMode}
          onOpenCommandBar={() => setCommandOpen(true)}
        />
      </aside>

      {/* ════════════════════════════════════════════════════════════════════════
          2. ESPACE DE TRAVAIL CENTRAL (CONVERSATIONS OU PARAMÈTRE SÉLECTIONNÉ)
         ════════════════════════════════════════════════════════════════════════ */}
      <div className="flex min-w-0 flex-1 overflow-hidden">
        {currentView === 'inbox' ? (
          <>
            {/* ── Colonne Liste des conversations ─────────────────────────────────── */}
            <aside
              className={cn(
                'flex w-full shrink-0 flex-col border-r border-mist-200 bg-white md:w-[280px] lg:w-[300px] xl:w-[320px]',
                selectedId ? 'hidden md:flex' : 'flex'
              )}
            >
              {/* Bandeau d'installation App Mobile (PWA Android / iOS) */}
              <PwaInstallBanner />

              {/* En-tête : titre, réponses rapides, notifications */}
              <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-mist-200 px-3">
                <div className="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(true)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-600 transition-colors hover:bg-mist-100 md:hidden"
                    aria-label="Ouvrir le menu de navigation"
                  >
                    <Icon name="menu" />
                  </button>
                  <h1 className="truncate pl-1 font-display text-sm font-semibold tracking-tight text-ink">Conversations</h1>
                  <span
                    className="rounded-full bg-mist-100 px-1.5 text-2xs font-semibold leading-5 text-ink-600 tabular-nums"
                    aria-label={`${items.length} conversation${items.length > 1 ? 's' : ''}`}
                  >
                    {items.length}
                  </span>
                </div>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setCannedOpen(true)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-mist-100 hover:text-ink"
                    title="Réponses rapides"
                    aria-label="Réponses rapides"
                  >
                    <Icon name="canned" />
                  </button>

                  {/* Centre de notifications */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setNotifOpen((o) => !o)}
                      className="relative flex h-9 w-9 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-mist-100 hover:text-ink"
                      title="Notifications"
                      aria-label={notifs.length > 0 ? `Notifications (${notifs.length} non lues)` : 'Notifications'}
                      aria-expanded={notifOpen}
                    >
                      <Icon name="bell" />
                      {notifs.length > 0 && (
                        <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-coral-500 ring-2 ring-white" />
                      )}
                    </button>

                    {notifOpen && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setNotifOpen(false)} aria-hidden />
                        <div
                          role="dialog"
                          aria-label="Centre de notifications"
                          className="absolute -right-2 top-11 z-50 w-80 max-w-[calc(100vw-24px)] animate-pop-in rounded-xl border border-mist-300/70 bg-white/95 p-2 shadow-pop backdrop-blur-xl"
                        >
                          <div className="flex items-center justify-between px-2 pb-2 pt-1">
                            <span className="text-xs font-semibold text-ink">Notifications</span>
                            {notifs.length > 0 && (
                              <button type="button" onClick={markAllRead} className="text-xs font-medium text-lagoon-600 hover:underline">
                                Tout marquer comme lu
                              </button>
                            )}
                          </div>
                          {notificationSupported() && browserPermission === 'default' && (
                            <button
                              type="button"
                              onClick={enableBrowserNotifications}
                              className="mb-1 flex w-full items-center gap-2 rounded-lg bg-lagoon-50 px-3 py-2 text-left text-xs font-medium text-lagoon-700 transition-colors hover:bg-lagoon-100"
                            >
                              <Icon name="bell" className="h-3.5 w-3.5" />
                              Activer les notifications du navigateur
                            </button>
                          )}
                          {notifs.length === 0 ? (
                            <p className="px-2 py-6 text-center text-xs text-ink-500">Aucune notification.</p>
                          ) : (
                            <ul className="max-h-72 space-y-0.5 overflow-y-auto">
                              {notifs.map((n) => (
                                <li key={n.id}>
                                  <button
                                    type="button"
                                    onClick={() => openNotification(n)}
                                    className="w-full rounded-lg px-2 py-2 text-left transition-colors hover:bg-mist-50"
                                  >
                                    <p className="text-xs font-medium text-ink">{n.title}</p>
                                    {n.body && <p className="mt-0.5 line-clamp-2 text-xs text-ink-500">{n.body}</p>}
                                    <p className="mt-1 text-2xs text-ink-500">{timeAgo(n.created_at)}</p>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </header>

              {/* Recherche, état, filtres essentiels (secondaires repliés par défaut) */}
              <div className="space-y-2 border-b border-mist-200 p-3">
                <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <SearchField ref={searchRef} value={searchQuery} onChange={setSearchQuery} />
                  </div>
                  {(() => {
                    const activeExtraCount = (profileFilter !== 'all' ? 1 : 0) + (quickView !== 'all' ? 1 : 0);
                    return (
                      <button
                        type="button"
                        onClick={() => setFiltersOpen((o) => !o)}
                        aria-expanded={filtersOpen}
                        title="Filtres avancés (Profils & Vues)"
                        className={cn(
                          'flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition',
                          filtersOpen || activeExtraCount > 0
                            ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700'
                            : 'border-mist-300/80 bg-white text-ink-600 hover:border-mist-400 hover:text-ink'
                        )}
                      >
                        <Icon name="menu" className="h-3.5 w-3.5" />
                        <span>Filtres</span>
                        {activeExtraCount > 0 && (
                          <span className="rounded-full bg-lagoon-600 px-1.5 text-[10px] font-bold text-white">
                            {activeExtraCount}
                          </span>
                        )}
                      </button>
                    );
                  })()}
                </div>

                <ListTabs
                  tab={tab}
                  snoozedCount={counts.snoozed}
                  onChange={(t) => {
                    setTab(t);
                    setSegment(t === 'open' ? 'all' : 'resolved');
                  }}
                />
                {tab === 'open' && <SegmentFilters segment={segment} counts={counts} onChange={setSegment} />}

                {(inboxBrands.length > 1 || inboxBots.length > 1) && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      aria-label="Filtrer par marque"
                      value={brandFilter}
                      onChange={(e) => {
                        setBrandFilter(e.target.value);
                        setBotFilter('all');
                      }}
                      className="h-7 min-w-0 rounded-lg border border-mist-300/80 bg-mist-50 px-2 text-[11px] font-medium text-ink outline-none focus:border-lagoon-500"
                    >
                      <option value="all">Toutes marques</option>
                      {inboxBrands.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Filtrer par assistant"
                      value={botFilter}
                      onChange={(e) => setBotFilter(e.target.value)}
                      className="h-7 min-w-0 rounded-lg border border-mist-300/80 bg-mist-50 px-2 text-[11px] font-medium text-ink outline-none focus:border-lagoon-500"
                    >
                      <option value="all">Tous bots</option>
                      {(brandFilter === 'all' ? inboxBots : inboxBots.filter((bt) => bt.brand_id === brandFilter)).map((bt) => (
                        <option key={bt.id} value={bt.id}>
                          {bt.display_name || bt.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Résumé discret si un filtre secondaire est actif alors que le tiroir est replié */}
                {!filtersOpen && (profileFilter !== 'all' || quickView !== 'all') && (
                  <div className="flex flex-wrap items-center gap-1">
                    {profileFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setProfileFilter('all')}
                        className="inline-flex items-center gap-1 rounded-full bg-lagoon-50 px-2 py-0.5 text-[10px] font-semibold text-lagoon-700 hover:bg-lagoon-100"
                      >
                        <span>Profil : {profileFilter}</span>
                        <span>×</span>
                      </button>
                    )}
                    {quickView !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setQuickView('all')}
                        className="inline-flex items-center gap-1 rounded-full bg-ink-900 px-2 py-0.5 text-[10px] font-semibold text-white"
                      >
                        <span className="inline-flex items-center gap-1">
                          <Icon
                            name={quickView === 'urgent' ? 'flame' : quickView === 'email' ? 'mail' : 'pause'}
                            className="h-3 w-3"
                          />
                          <span>
                            {quickView === 'urgent' ? 'Urgences P1' : quickView === 'email' ? 'E-mails' : 'En pause'}
                          </span>
                        </span>
                        <Icon name="close" className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </div>
                )}

                {/* Tiroir repliable : Profils & Vues personnalisées */}
                {filtersOpen && (
                  <div className="space-y-2 rounded-xl border border-mist-200 bg-mist-50/70 p-2">
                    <ProfileFilterPills value={profileFilter} onChange={setProfileFilter} />
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          ['all', 'Toutes vues', null],
                          ['urgent', 'Urgences P1', 'flame'],
                          ['email', 'E-mails', 'mail']
                        ] as const
                      ).map(([vk, lbl, iconName]) => (
                        <button
                          key={vk}
                          type="button"
                          onClick={() => setQuickView(vk)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition',
                            quickView === vk
                              ? 'border-ink-900 bg-ink-900 text-white'
                              : 'border-mist-200 bg-white text-ink-600 hover:border-mist-300'
                          )}
                        >
                          {iconName && <Icon name={iconName} className="h-3 w-3" />}
                          <span>{lbl}</span>
                        </button>
                      ))}
                      {savedViews.map((sv) => (
                        <span
                          key={sv.id}
                          className="inline-flex items-center gap-0.5 rounded-md border border-lagoon-200 bg-lagoon-50 px-2 py-1 text-[10px] font-semibold text-lagoon-700"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSegment(sv.segment);
                              setProfileFilter(sv.profile);
                              setQuickView(sv.quickView);
                              setSearchQuery(sv.q);
                            }}
                            className="inline-flex items-center gap-1 hover:underline"
                          >
                            <Icon name="star" className="h-2.5 w-2.5" />
                            <span>{sv.name}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteSavedView(sv.id)}
                            aria-label={`Supprimer la vue ${sv.name}`}
                            className="ml-0.5 text-lagoon-600 hover:text-coral-600"
                          >
                            <Icon name="close" className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                      {newViewOpen ? (
                        <form onSubmit={submitCurrentView} className="inline-flex items-center gap-1">
                          <input
                            type="text"
                            value={newViewName}
                            onChange={(e) => setNewViewName(e.target.value)}
                            placeholder="Nom de la vue…"
                            aria-label="Nom de la vue personnalisée"
                            maxLength={28}
                            autoFocus
                            className="h-6 w-28 rounded-md border border-lagoon-400 bg-white px-2 text-2xs text-ink outline-none"
                          />
                          <button
                            type="submit"
                            className="h-6 rounded-md bg-lagoon-600 px-2 text-2xs font-semibold text-white hover:bg-lagoon-500"
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNewViewOpen(false);
                              setNewViewName('');
                            }}
                            aria-label="Annuler"
                            className="flex h-6 w-6 items-center justify-center rounded-md border border-mist-300 bg-white text-2xs text-ink-500 hover:bg-mist-50"
                          >
                            <Icon name="close" className="h-3 w-3" />
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setNewViewOpen(true)}
                          title="Enregistrer les filtres actuels comme vue personnalisée"
                          className="rounded-md border border-dashed border-mist-300 bg-white px-2 py-1 text-2xs font-medium text-ink-500 hover:border-lagoon-400 hover:text-lagoon-700"
                        >
                          + Sauver vue
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {filteredItems.length > 0 && (
                <SelectionBar
                  total={filteredItems.length}
                  selected={selectedIds.length}
                  selectMode={selectMode}
                  busy={bulkBusy}
                  tab={tab}
                  onToggleAll={selectAll}
                  onToggleMode={() => setSelectMode((m) => !m)}
                  onBulk={() => executeBulkAction(tab === 'resolved' ? 'reopen' : 'resolve')}
                  onClear={() => {
                    clearSelection();
                    setSelectMode(false);
                  }}
                />
              )}

              <ul className="flex-1 divide-y divide-mist-200/70 overflow-y-auto overscroll-contain" aria-label="Liste des conversations">
                {loading && <ListSkeleton />}

                {!loading && loadError && (
                  <li role="alert" className="flex flex-col items-center px-6 py-6 text-center">
                    <p className="text-ui font-semibold text-coral-600">Impossible de charger les conversations.</p>
                    <button
                      type="button"
                      onClick={() => load(tab === 'resolved')}
                      className="mt-2 text-xs font-medium text-lagoon-600 hover:underline"
                    >
                      Réessayer
                    </button>
                  </li>
                )}

                {!loading && !loadError && filteredItems.length === 0 && (
                  <ListEmpty
                    searching={Boolean(searchQuery.trim())}
                    tab={tab}
                    segment={segment}
                    onReset={() => {
                      setSearchQuery('');
                      setProfileFilter('all');
                      setBrandFilter('all');
                      setBotFilter('all');
                      setQuickView('all');
                      if (tab === 'open') setSegment('all');
                    }}
                  />
                )}

                {!loading &&
                  filteredItems.map((it) => (
                    <ConversationRow
                      key={it.id}
                      item={it}
                      currentAgentId={agent.id}
                      active={selectedId === it.id}
                      checked={selectedIds.includes(it.id)}
                      showCheckbox={selectMode || selectedIds.length > 0}
                      onOpen={() => router.push(`/inbox/${it.id}`)}
                      onToggle={() => toggleSelect(it.id)}
                    />
                  ))}
              </ul>
            </aside>

            {/* ── Zone de Conversation Principale ──────────────────────────────────── */}
            <main className={cn('flex min-w-0 flex-1 flex-col', !selectedId && 'hidden md:flex')}>
              {children ?? (
                <div className="caustic-canvas flex flex-1 flex-col items-center justify-center gap-5 px-6 text-center">
                  <BotOrb
                    size={56}
                    glow
                    tone={counts.actionable > 0 ? 'alert' : 'emerald'}
                    pulseKey={counts.actionable}
                    speed={counts.actionable > 0 ? 1.35 : 1}
                  />
                  <div>
                    <p className="font-display text-title font-semibold text-ink">Sélectionnez une conversation</p>
                    <p className="mt-1.5 max-w-sm text-xs text-ink-500">Raccourcis clavier de la boîte de réception :</p>
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-left text-xs text-ink-600">
                    {[
                      [['J', 'K'], 'Conversation suivante / précédente'],
                      [['/'], 'Rechercher'],
                      [['Entrée'], 'Envoyer la réponse'],
                      [['Maj', 'Entrée'], 'Saut de ligne']
                    ].map(([keys, label]) => (
                      <div key={label as string} className="contents">
                        <dt className="flex justify-end gap-1">
                          {(keys as string[]).map((k) => (
                            <kbd key={k} className="min-w-[24px] rounded-md border border-mist-300 bg-white px-1.5 py-0.5 text-center font-sans text-2xs font-medium text-ink-700 shadow-card">
                              {k}
                            </kbd>
                          ))}
                        </dt>
                        <dd>{label as string}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </main>
          </>
        ) : (
          /* ── Espace d'administration : un seul rendu pour tous les écrans ────── */
          <main className="caustic-canvas flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
            {/* En-tête mobile collant : menu + retour direct aux conversations en 1 clic. */}
            <div className="liquid-glass sticky top-0 z-10 flex items-center justify-between gap-2 rounded-none border-x-0 border-t-0 border-b-mist-300/70 px-3 py-2 md:hidden">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-600 transition-colors hover:bg-mist"
                  aria-label="Ouvrir le menu de navigation"
                >
                  <Icon name="menu" className="h-4 w-4" />
                </button>
                <span className="font-display text-ui font-semibold text-ink">Luminae</span>
              </div>
              <button
                type="button"
                onClick={() => switchNav('inbox')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-mist-300 bg-white/90 px-2.5 py-1.5 text-xs font-medium text-ink-700 transition-colors hover:bg-mist-100 hover:text-ink"
              >
                <Icon name="arrow-left" className="h-3.5 w-3.5" />
                <span>Conversations</span>
                {counts.actionable > 0 && (
                  <span className="rounded-full bg-coral-500 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                    {counts.actionable}
                  </span>
                )}
              </button>
            </div>

            <AdminWorkspace
              tab={currentView as AdminTabKey}
              rawTab={queryTab}
              agent={agent}
              onNavigate={switchNav}
            />
          </main>
        )}
      </div>

      {cannedOpen && <CannedPanel agent={agent} variant="modal" onClose={() => setCannedOpen(false)} />}

      {/* Alerte visuelle flottante : nouveau message visiteur à traiter */}
      {incomingAlert && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-[60] flex w-[340px] max-w-[calc(100vw-2rem)] animate-pop-in items-start gap-3 rounded-2xl border border-coral-300 bg-white p-3.5 shadow-pop"
        >
          <span className="relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-coral-50 text-coral-600">
            <Icon name="inbox" className="h-4 w-4" />
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-ping rounded-full bg-coral-500 opacity-75" aria-hidden />
            <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-coral-500" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-2xs font-bold uppercase tracking-wide text-coral-600">
                Nouveau message à traiter
              </p>
              <button
                type="button"
                onClick={() => setIncomingAlert(null)}
                aria-label="Fermer l’alerte"
                className="flex h-5 w-5 items-center justify-center rounded text-ink-400 hover:bg-mist-100 hover:text-ink"
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-0.5 truncate text-xs font-semibold text-ink">
              {incomingAlert.visitorName}
              {incomingAlert.brandName ? (
                <span className="font-normal text-ink-500"> · {incomingAlert.brandName}</span>
              ) : null}
            </p>
            <p className="mt-0.5 line-clamp-2 text-xs text-ink-600">{incomingAlert.preview}</p>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const targetId = incomingAlert.id;
                  setIncomingAlert(null);
                  router.push(`/inbox/${targetId}`);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-lagoon-600 px-2.5 py-1 text-2xs font-semibold text-white shadow-card transition-colors hover:bg-lagoon-700"
              >
                <span>Ouvrir la conversation</span>
                <Icon name="arrow-right" className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      )}

      <CommandBar
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        isAdmin={isAdmin}
        conversations={items.map((it) => ({
          id: it.id,
          visitor_name: it.visitor_name,
          status: it.status,
          preview: it.last_message?.content ?? null
        }))}
        darkMode={darkMode}
        onNavigate={switchNav}
        onOpenConversation={(id) => router.push(`/inbox/${id}`)}
        onToggleDarkMode={toggleDarkMode}
        onToggleSidebar={() => (isTablet ? setTabletExpanded((v) => !v) : toggleRail())}
      />
    </div>
  );
}