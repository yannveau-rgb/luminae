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
  type ListTab,
  type ProfileFilter
} from './list';
import { normalizeProfileKey } from '@/lib/profiles';
import { CannedPanel } from './canned-panel';
import { FloatingAlertsStack, type FloatingAlert } from './floating-alerts';
import { AdminWorkspace } from '@/components/admin/workspace';
import { WorkspaceSidebar } from '@/components/workspace-sidebar';
import { CommandBar } from '@/components/command-bar';
import { PwaInstallBanner, PwaInstallButton } from '@/components/pwa-install-banner';
import { Icon } from '@/components/icons';
import { resolveTab, tabMeta, type AdminTabKey, type NavKey } from '@/lib/navigation';
import {
  getNotificationPermission,
  isIosDevice,
  isStandalonePwa,
  notificationSupported,
  playNotificationSound,
  registerNotificationServiceWorker,
  requestNotificationPermission,
  setAppBadgeCount,
  showBrowserNotification,
  syncPushSubscription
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
  const [floatingAlerts, setFloatingAlerts] = useState<FloatingAlert[]>([]);
  const [realtimeEpoch, setRealtimeEpoch] = useState(0);
  const prevOpenSnapshotRef = useRef<Map<string, { lastAt: string; unread: number }> | null>(null);
  const hasLoadedOpenOnceRef = useRef<boolean>(false);
  const alertTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const lastAlertedByConvRef = useRef<Map<string, number>>(new Map());
  const realtimeHealthyRef = useRef<{ inbox: boolean; perso: boolean }>({ inbox: false, perso: false });
  const lastInboxLoadAtRef = useRef<number>(0);
  const selectedIdRef = useRef<string | null>(selectedId);
  const currentViewRef = useRef<NavKey>(currentView);
  const tabRef = useRef<ListTab>(tab);
  useEffect(() => {
    selectedIdRef.current = selectedId;
    currentViewRef.current = currentView;
    tabRef.current = tab;
  }, [selectedId, currentView, tab]);

  const dismissFloatingAlert = useCallback((key: string) => {
    const timer = alertTimersRef.current.get(key);
    if (timer) {
      clearTimeout(timer);
      alertTimersRef.current.delete(key);
    }
    setFloatingAlerts((prev) => prev.filter((a) => a.key !== key));
  }, []);

  const scheduleAlertDismiss = useCallback(
    (key: string, delayMs = 9000) => {
      const existing = alertTimersRef.current.get(key);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        alertTimersRef.current.delete(key);
        setFloatingAlerts((prev) => prev.filter((a) => a.key !== key));
      }, delayMs);
      alertTimersRef.current.set(key, timer);
    },
    []
  );

  const pauseAlertDismiss = useCallback((key: string) => {
    const existing = alertTimersRef.current.get(key);
    if (existing) {
      clearTimeout(existing);
      alertTimersRef.current.delete(key);
    }
  }, []);

  const pushFloatingAlert = useCallback(
    (alert: FloatingAlert) => {
      setFloatingAlerts((prev) => {
        const match = prev.find((a) =>
          alert.conversationId ? a.conversationId === alert.conversationId : a.key === alert.key
        );
        // Si une notification serveur (`notifId`) vient d'arriver pour cette conversation,
        // on enrichit sa marque sans écraser son intitulé (escalade / mention / assignation).
        if (match && match.notifId && !alert.notifId && alert.at - match.at < 2500) {
          scheduleAlertDismiss(match.key);
          return prev.map((a) =>
            a.key === match.key ? { ...a, subtitle: a.subtitle || alert.subtitle } : a
          );
        }

        const rest = prev.filter((a) =>
          alert.conversationId ? a.conversationId !== alert.conversationId : a.key !== alert.key
        );
        const next = [alert, ...rest].slice(0, 3);
        const keepKeys = new Set(next.map((a) => a.key));
        for (const [k, t] of alertTimersRef.current.entries()) {
          if (!keepKeys.has(k)) {
            clearTimeout(t);
            alertTimersRef.current.delete(k);
          }
        }
        return next;
      });
      scheduleAlertDismiss(alert.key);
    },
    [scheduleAlertDismiss]
  );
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
    registerNotificationServiceWorker()
      .then(() => {
        if (perm === 'granted') {
          return syncPushSubscription();
        }
      })
      .catch(() => {});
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
    if (perm === 'granted') {
      await syncPushSubscription().catch(() => {});
    }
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

  // Pont Service Worker -> fenêtre ouverte : navigation directe et réveil instantané sur Push reçu.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        url?: string;
        payload?: { title?: string; body?: string; conversationId?: string | null; tag?: string };
      } | null;
      if (msg?.type === 'LUMINAE_NAVIGATE' && typeof msg.url === 'string' && msg.url.startsWith('/')) {
        router.push(msg.url);
        return;
      }
      if (msg?.type === 'LUMINAE_PUSH_RECEIVED' && msg.payload) {
        const p = msg.payload;
        void load(tabRef.current === 'resolved');
        void loadNotifs();
        const prefs = agentNotifPrefsRef.current;
        const viewingSame =
          typeof document !== 'undefined' &&
          document.visibilityState === 'visible' &&
          currentViewRef.current === 'inbox' &&
          Boolean(p.conversationId) &&
          selectedIdRef.current === p.conversationId;
        if (!prefs.silent_mode && (!prefs.mute_when_offline || prefs.is_online) && !viewingSame) {
          pushFloatingAlert({
            key: p.conversationId ? `conv:${p.conversationId}` : `push:${p.tag ?? Date.now()}`,
            conversationId: p.conversationId ?? null,
            eyebrow: 'Notification',
            title: p.title || 'Luminae · Nouveau message',
            preview: p.body || 'Nouvelle activité dans la boîte de réception.',
            at: Date.now()
          });
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [router, load, loadNotifs, pushFloatingAlert]);

  // Temps réel : mises à jour de la boîte + notifications personnelles + auto-reconnexion & rafraîchissement JWT
  useEffect(() => {
    let inbox: ReturnType<typeof supabase.channel> | null = null;
    let perso: ReturnType<typeof supabase.channel> | null = null;
    let inboxDebounce: ReturnType<typeof setTimeout> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const {
      data: { subscription: authSub }
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token && !disposed) {
        void supabase.realtime.setAuth(session.access_token);
      }
    });

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!disposed) setRealtimeEpoch((n) => n + 1);
      }, 2000);
    };

    (async () => {
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken || disposed) return;
      await supabase.realtime.setAuth(accessToken);
      if (disposed) return;

      // Exécution immédiate si calme depuis 300 ms, sinon coalescence 120 ms pour éviter les rafales.
      const scheduleInboxReload = () => {
        const now = Date.now();
        if (now - lastInboxLoadAtRef.current >= 300 && !inboxDebounce) {
          lastInboxLoadAtRef.current = now;
          if (!disposed) void load(tab === 'resolved');
          return;
        }
        if (inboxDebounce) clearTimeout(inboxDebounce);
        inboxDebounce = setTimeout(() => {
          inboxDebounce = null;
          lastInboxLoadAtRef.current = Date.now();
          if (!disposed) void load(tab === 'resolved');
        }, 120);
      };

      // Canaux privés : voir `src/lib/broadcast.ts`.
      inbox = supabase.channel('inbox:all', { config: { private: true } });
      inbox.on('broadcast', { event: 'inbox:update' }, scheduleInboxReload).subscribe((st) => {
        if (disposed) return;
        const ok = st === 'SUBSCRIBED';
        realtimeHealthyRef.current.inbox = ok;
        setInboxRealtimeOk(ok && realtimeHealthyRef.current.perso);
        if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') {
          scheduleReconnect();
        }
      });

      perso = supabase.channel(`agent:${agent.id}`, { config: { private: true } });
      perso
        .on('broadcast', { event: 'notification:new' }, ({ payload }: { payload: AppNotification }) => {
          setNotifs((n) => [payload, ...n.filter((x) => x.id !== payload.id)]);
          const prefs = agentNotifPrefsRef.current;
          if (prefs.silent_mode) return;
          if (prefs.mute_when_offline && !prefs.is_online) return;

          const now = Date.now();
          const convKey = payload.conversation_id ?? payload.id;
          const prevConvAlert = lastAlertedByConvRef.current.get(convKey) ?? 0;
          const viewingSameConv =
            typeof document !== 'undefined' &&
            document.visibilityState === 'visible' &&
            currentViewRef.current === 'inbox' &&
            Boolean(payload.conversation_id) &&
            selectedIdRef.current === payload.conversation_id;

          if (!viewingSameConv) {
            pushFloatingAlert({
              key: payload.conversation_id ? `conv:${payload.conversation_id}` : `notif:${payload.id}`,
              conversationId: payload.conversation_id ?? null,
              notifId: payload.id,
              eyebrow:
                payload.type === 'assigned'
                  ? 'Assignation'
                  : payload.type === 'mention'
                    ? 'Mention'
                    : payload.type === 'new_message'
                      ? 'Nouveau message'
                      : 'Notification',
              title: payload.title,
              preview: payload.body || 'Nouvelle activité dans la boîte de réception.',
              at: now
            });
          }

          if (now - prevConvAlert >= 1500) {
            lastAlertedByConvRef.current.set(convKey, now);
            if (prefs.sound && !viewingSameConv) {
              playNotificationSound();
            }
            if (prefs.browser && !viewingSameConv) {
              void showBrowserNotification({
                title: payload.title,
                body: payload.body,
                url: payload.conversation_id ? `/inbox/${payload.conversation_id}` : '/inbox',
                tag: payload.conversation_id ? `luminae-conv-${payload.conversation_id}` : `luminae-notif-${payload.id}`,
                onClick: () => {
                  if (payload.conversation_id) {
                    router.push(`/inbox/${payload.conversation_id}`);
                  }
                }
              });
            }
          }
        })
        .subscribe((st) => {
          if (disposed) return;
          const ok = st === 'SUBSCRIBED';
          realtimeHealthyRef.current.perso = ok;
          setInboxRealtimeOk(ok && realtimeHealthyRef.current.inbox);
          if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' || st === 'CLOSED') {
            scheduleReconnect();
          }
        });
    })();

    return () => {
      disposed = true;
      authSub.unsubscribe();
      if (inboxDebounce) clearTimeout(inboxDebounce);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (inbox) supabase.removeChannel(inbox);
      if (perso) supabase.removeChannel(perso);
    };
  }, [supabase, agent.id, tab, load, router, pushFloatingAlert, realtimeEpoch]);

  // Filet de sécurité adaptatif : 15 s si Realtime indisponible, 60 s seulement en mode nominal + resync au retour / reconnexion réseau
  useEffect(() => {
    const ms = inboxRealtimeOk ? 60_000 : 15_000;
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      load(tab === 'resolved');
      loadNotifs();
    }, ms);
    const onWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      load(tab === 'resolved');
      loadNotifs();
      void supabase.auth.getSession().then(({ data }) => {
        const tok = data.session?.access_token;
        if (tok) void supabase.realtime.setAuth(tok);
        if (!realtimeHealthyRef.current.inbox || !realtimeHealthyRef.current.perso) {
          setRealtimeEpoch((n) => n + 1);
        }
      });
      if (getNotificationPermission() === 'granted') {
        void syncPushSubscription().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('online', onWake);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('online', onWake);
    };
  }, [inboxRealtimeOk, load, loadNotifs, tab, supabase]);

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

  // Indicateur dans le titre de l'onglet navigateur et pastille sur l'icône PWA
  useEffect(() => {
    setAppBadgeCount(counts.actionable);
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
        if (i.status === 'resolved' || i.status === 'bot') return false;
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
    const prefs = agentNotifPrefsRef.current;
    const now = Date.now();
    if (!prefs.silent_mode && (!prefs.mute_when_offline || prefs.is_online)) {
      for (const item of candidates.slice(0, 3).reverse()) {
        pushFloatingAlert({
          key: `conv:${item.id}`,
          conversationId: item.id,
          eyebrow: 'Nouveau message',
          title: item.visitor_name || 'Visiteur anonyme',
          subtitle: item.brand_name || null,
          preview: item.last_message?.content || 'Nouveau message reçu',
          at: now
        });
      }
    }

    const latest = candidates[0];
    const lastForConv = lastAlertedByConvRef.current.get(latest.id) ?? 0;
    if (
      !prefs.silent_mode &&
      prefs.sound &&
      (!prefs.mute_when_offline || prefs.is_online) &&
      now - lastForConv >= 6000
    ) {
      lastAlertedByConvRef.current.set(latest.id, now);
      playNotificationSound();
    }
  }, [openItems, currentView, selectedId, pushFloatingAlert]);

  // Ferme automatiquement l'alerte si l'agent ouvre cette conversation
  useEffect(() => {
    if (currentView === 'inbox' && selectedId) {
      const key = `conv:${selectedId}`;
      const timer = alertTimersRef.current.get(key);
      if (timer) {
        clearTimeout(timer);
        alertTimersRef.current.delete(key);
      }
      setFloatingAlerts((prev) =>
        prev.some((a) => a.conversationId === selectedId)
          ? prev.filter((a) => a.conversationId !== selectedId)
          : prev
      );
    }
  }, [currentView, selectedId]);

  useEffect(() => {
    const timers = alertTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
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
    <div className="flex h-[100dvh] w-full overflow-hidden bg-mist-100">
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
                'flex w-full shrink-0 flex-col border-r border-mist-300/80 bg-mist-100 pt-[env(safe-area-inset-top)] md:w-[280px] md:pt-0 lg:w-[300px] xl:w-[320px]',
                selectedId ? 'hidden md:flex' : 'flex'
              )}
            >
              {/* Bandeau d'installation App Mobile (PWA Android / iOS) */}
              <PwaInstallBanner />

              {/* En-tête : titre, réponses rapides, notifications */}
              <header className="relative z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-mist-300/70 bg-mist-50/90 px-3 backdrop-blur-md">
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
                  <PwaInstallButton variant="header" />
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
                        <div
                          className="fixed inset-0 z-40 bg-ink-950/35 backdrop-blur-[2px] sm:bg-ink-950/15 sm:backdrop-blur-none"
                          onClick={() => setNotifOpen(false)}
                          aria-hidden
                        />
                        <div
                          role="dialog"
                          aria-label="Centre de notifications"
                          className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+3.75rem)] z-50 max-h-[75dvh] overflow-y-auto animate-pop-in rounded-xl border border-mist-300 bg-white p-2 shadow-panel ring-1 ring-ink/10 sm:absolute sm:inset-x-auto sm:-right-2 sm:top-11 sm:max-h-none sm:w-80 sm:overflow-visible"
                        >
                          <div className="flex items-center justify-between px-2 pb-2 pt-1">
                            <span className="text-xs font-semibold text-ink">Notifications</span>
                            {notifs.length > 0 && (
                              <button type="button" onClick={markAllRead} className="text-xs font-medium text-lagoon-600 hover:underline">
                                Tout marquer comme lu
                              </button>
                            )}
                          </div>
                          {isIosDevice() && !isStandalonePwa() ? (
                            <p className="mb-1 rounded-lg bg-sun-50 px-3 py-2 text-2xs leading-relaxed text-sun-700">
                              Sur iPhone, ajoutez Luminae à l’écran d’accueil (<strong>Partager → Sur l’écran d’accueil</strong>) pour recevoir les notifications.
                            </p>
                          ) : notificationSupported() && browserPermission === 'default' ? (
                            <button
                              type="button"
                              onClick={enableBrowserNotifications}
                              className="mb-1 flex w-full items-center gap-2 rounded-lg bg-lagoon-50 px-3 py-2 text-left text-xs font-medium text-lagoon-700 transition-colors hover:bg-lagoon-100"
                            >
                              <Icon name="bell" className="h-3.5 w-3.5" />
                              Activer les alertes sur cet appareil
                            </button>
                          ) : notificationSupported() && browserPermission === 'denied' ? (
                            <p className="mb-1 rounded-lg bg-coral-50 px-3 py-2 text-2xs text-coral-600">
                              Notifications bloquées dans les réglages du navigateur / téléphone.
                            </p>
                          ) : null}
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
              <div className="space-y-2 border-b border-mist-300/70 bg-mist-50/75 p-3">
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
                            className="h-6 rounded-md bg-lagoon-600 px-2 text-2xs font-semibold text-white hover:bg-lagoon-700"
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

              <ul className="flex-1 space-y-1.5 overflow-y-auto overscroll-contain py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]" aria-label="Liste des conversations">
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
            <div className="liquid-glass sticky top-0 z-30 flex items-center justify-between gap-2 rounded-none border-x-0 border-t-0 border-b-mist-300/70 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] md:hidden">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-600 transition-colors hover:bg-mist"
                  aria-label="Ouvrir le menu de navigation"
                >
                  <Icon name="menu" className="h-4 w-4" />
                </button>
                <span className="truncate font-display text-ui font-semibold text-ink">
                  {tabMeta(currentView as AdminTabKey).label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => switchNav('inbox')}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-mist-300 bg-white/90 px-2.5 py-1.5 text-xs font-medium text-ink-700 transition-colors hover:bg-mist-100 hover:text-ink"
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

      <FloatingAlertsStack
        alerts={floatingAlerts}
        onOpen={(alert) => {
          dismissFloatingAlert(alert.key);
          if (alert.notifId) {
            setNotifs((prev) => prev.filter((n) => n.id !== alert.notifId));
            fetch('/api/agent/notifications', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: alert.notifId })
            }).catch(() => {});
          }
          router.push(alert.conversationId ? `/inbox/${alert.conversationId}` : '/inbox');
        }}
        onDismiss={dismissFloatingAlert}
        onPause={pauseAlertDismiss}
        onResume={scheduleAlertDismiss}
        onReplied={(conversationId, notifId) => {
          dismissFloatingAlert(`conv:${conversationId}`);
          if (notifId) {
            setNotifs((prev) => prev.filter((n) => n.id !== notifId));
            fetch('/api/agent/notifications', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: notifId })
            }).catch(() => {});
          }
          void load(tab === 'resolved');
        }}
      />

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