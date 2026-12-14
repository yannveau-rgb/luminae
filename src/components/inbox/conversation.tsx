'use client';

/** Espace de travail de conversation haute performance : fil, actions intelligentes, Copilot RAG et tiroir contexte. */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { supabaseBrowser } from '@/lib/supabase/client';
import { BotOrb, TypingDots } from '@/components/widget/parts';
import { cn, formatDay, formatTime, timeAgo } from '@/lib/utils';
import { parseHttpUrl, parseNavigationDetails, safeHref } from '@/lib/safe-url';
import { formatAgentPublicName, maskSensitiveText, sanitizeElementsSummary } from '@/lib/cobrowse';
import type { Agent, Attachment, Conversation, Message, Visitor } from '@/lib/types';
import { Avatar, DayDivider, StatusBadge } from './parts';
import { Icon, type IconName } from '@/components/icons';
import { MessageRow, htmlEnTexte } from './messages';
import { CobrowseStage, type CobrowseDrawColor, type CobrowseViewport } from './cobrowse';
import { AgentCallPanel, useAgentCall } from './call-panel';
import { SnoozePopover } from './snooze-popover';
import { SupportDrawerTools } from './support-drawer-tools';
import { formatTicketRef } from '@/lib/support-helpers';
import { normalizeProfileKey, PROFILE_META } from '@/lib/profiles';
import { formatIdentifyIssue } from '@/lib/identify-diagnostics-pure';
import { buildExternalCardUrl, type ExternalVisitorCardConfig } from '@/lib/external-card-pure';
import { Composer, type ComposerHandle, type PendingAttachment } from './composer';
import { playAgentNotificationSound } from '@/lib/browser-notify';

const TRANSLATION_FAILED_MSG =
  'Traduction impossible : message non envoyé. Désactivez la traduction auto pour l’envoyer tel quel.';
const LOAD_ERROR_NOT_FOUND = 'Conversation introuvable.';
const LOAD_ERROR_NETWORK = 'Impossible de charger la conversation. Nouvelle tentative automatique…';

interface TeamMember {
  id: string;
  full_name: string | null;
  role: string;
}

interface PastConversation {
  id: string;
  status: 'bot' | 'waiting' | 'assigned' | 'resolved';
  created_at: string;
  resolved_at: string | null;
  summary: string | null;
  source_url: string | null;
  messages: Array<{ id: string; sender: string; content: string; internal_note: boolean; created_at: string }>;
}

/** Convertit un texte brut en HTML sûr (échappement + sauts de ligne). */
function texteVersHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br/>');
}


export function ConversationView({ conversationId, agent }: { conversationId: string; agent: Agent }) {
  const supabase = supabaseBrowser();
  const [conv, setConv] = useState<Conversation | null>(null);
  const [brandInfo, setBrandInfo] = useState<{ id: string; name: string; primary_color: string } | null>(null);
  const [botInfo, setBotInfo] = useState<{ id: string; name: string; display_name: string } | null>(null);
  const [visitor, setVisitor] = useState<Visitor | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [visitorHistory, setVisitorHistory] = useState<PastConversation[]>([]);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'visitor' | 'notes'>('all');
  const [drawerTab, setDrawerTab] = useState<'overview' | 'support' | 'history'>('overview');
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [visitorTyping, setVisitorTyping] = useState(false);
  const [visitorDraft, setVisitorDraft] = useState('');
  const visitorTypingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [realtimeDown, setRealtimeDown] = useState(false);
  const [peersViewing, setPeersViewing] = useState<string[]>([]);
  /** Détection de collision : collègues actuellement en train de rédiger une réponse publique. */
  const [peersTyping, setPeersTyping] = useState<Record<string, string>>({});
  const internalChRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const peerTypingTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [noteMode, setNoteMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDrawer, setShowDrawer] = useState(true);
  const [externalCard, setExternalCard] = useState<ExternalVisitorCardConfig | null>(null);

  // Édition / suppression d'un message d'agent (répercutée en temps réel chez le visiteur).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);

  // Co-navigation en direct (DOM Co-browsing RGPD)
  const [cobrowseStatus, setCobrowseStatus] = useState<'idle' | 'requested' | 'active' | 'rejected'>('idle');
  const [cobrowseViewport, setCobrowseViewport] = useState<CobrowseViewport | null>(null);
  // Message à l'agent quand la demande n'aboutit pas (refus, délai, erreur).
  const [cobrowseNotice, setCobrowseNotice] = useState<string | null>(null);
  // Lu par les gestionnaires temps réel (fermetures figées) : une page arrivée
  // APRÈS l'arrêt ne doit pas faire réapparaître le miroir.
  const cobrowseStatusRef = useRef(cobrowseStatus);
  useEffect(() => {
    cobrowseStatusRef.current = cobrowseStatus;
  }, [cobrowseStatus]);
  const cobrowseStoppedAtRef = useRef<number>(0);
  const lastScrollSentRef = useRef<number>(0);
  // Clic à distance désactivé par défaut : le conseiller doit l'activer explicitement.
  const [cobrowseInteractive, setCobrowseInteractive] = useState(false);
  const [assistMenuOpen, setAssistMenuOpen] = useState(false);
  const [assignMenuOpen, setAssignMenuOpen] = useState(false);
  const [quickToolBusy, setQuickToolBusy] = useState<
    'screenshot' | 'speed_test' | 'media_test' | 'diagnostic' | null
  >(null);
  const [quickToolNotice, setQuickToolNotice] = useState<string | null>(null);
  const quickToolTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Horodatages ISO de réception et lecture côté correspondant (sens unique, visibles uniquement côté agent). */
  const [visitorDeliveredAt, setVisitorDeliveredAt] = useState<string | null>(null);
  const [visitorReadAt, setVisitorReadAt] = useState<string | null>(null);
  /** Note interne ciblée pour une réponse en fil (reste strictement en note interne). */
  const [replyingToNote, setReplyingToNote] = useState<{
    id: string;
    author: string;
    excerpt: string;
  } | null>(null);
  /** Traduction automatique bidirectionnelle (Correspondant ↔ Français). */
  const [autoTranslateLang, setAutoTranslateLang] = useState<string>('off');
  const [autoTranslations, setAutoTranslations] = useState<Record<string, { text: string; lang?: string }>>({});
  const translatingIdsRef = useRef<Set<string>>(new Set());

  const AUTO_TRANSLATE_LANGS = useMemo(
    () => [
      { code: 'en', label: 'Anglais' },
      { code: 'es', label: 'Espagnol' },
      { code: 'de', label: 'Allemand' },
      { code: 'it', label: 'Italien' },
      { code: 'pt', label: 'Portugais' },
      { code: 'nl', label: 'Néerlandais' },
      { code: 'ar', label: 'Arabe' },
      { code: 'zh', label: 'Chinois' },
      { code: 'ja', label: 'Japonais' },
      { code: 'uk', label: 'Ukrainien' },
      { code: 'ru', label: 'Russe' },
      { code: 'pl', label: 'Polonais' },
      { code: 'tr', label: 'Turc' }
    ],
    []
  );

  // Détection automatique de langue étrangère (navigateur du visiteur OU texte des messages reçus)
  const detectedForeignLang = useMemo<{ code: string; label: string } | null>(() => {
    const vLang = ((visitor as { language?: string | null } | null)?.language ?? '').trim().toLowerCase();
    if (vLang && !vLang.startsWith('fr')) {
      const hit = AUTO_TRANSLATE_LANGS.find((l) => vLang.startsWith(l.code));
      if (hit) return hit;
    }

    const visitorText = messages
      .filter((m) => m.sender === 'visitor' && !m.internal_note)
      .slice(-5)
      .map((m) => m.content || '')
      .join(' ')
      .trim();

    if (visitorText.length < 4) return null;
    if (/[\u0600-\u06FF]/.test(visitorText)) return { code: 'ar', label: 'Arabe' };
    if (/[\u4E00-\u9FFF]/.test(visitorText)) return { code: 'zh', label: 'Chinois' };
    if (/[\u3040-\u30FF]/.test(visitorText)) return { code: 'ja', label: 'Japonais' };
    if (/[\u0400-\u04FF]/.test(visitorText)) return { code: 'uk', label: 'Ukrainien / Russe' };

    const lower = ` ${visitorText.toLowerCase()} `;
    // Si des marqueurs français nets sont présents, on ne propose pas de traduction
    if (/\b(bonjour|salut|merci|problème|probleme|micro|caméra|camera|examen|épreuve|aide|pouvez|besoin|comment|je suis|j'ai|s'il vous)\b/.test(lower)) {
      return null;
    }
    if (/\b(hello|hi|please|help|exam|microphone|camera|cannot|can't|working|problem|issue|thanks|thank you|need|how do i|doesn't)\b/.test(lower)) {
      return { code: 'en', label: 'Anglais' };
    }
    if (/\b(hola|ayuda|gracias|problema|examen|puedo|buenos|micrófono|cámara|funciona)\b/.test(lower)) {
      return { code: 'es', label: 'Espagnol' };
    }
    if (/\b(hallo|hilfe|danke|bitte|prüfung|mikrofon|kamera|funktioniert|nicht)\b/.test(lower)) {
      return { code: 'de', label: 'Allemand' };
    }
    if (/\b(ciao|aiuto|grazie|esame|microfono|fotocamera|funziona|posso)\b/.test(lower)) {
      return { code: 'it', label: 'Italien' };
    }
    if (/\b(olá|ola|ajuda|obrigado|exame|microfone|câmera|funciona)\b/.test(lower)) {
      return { code: 'pt', label: 'Portugais' };
    }
    if (/\b(hallo|hulp|bedankt|microfoon|werkt niet)\b/.test(lower)) {
      return { code: 'nl', label: 'Néerlandais' };
    }
    return null;
  }, [visitor, messages, AUTO_TRANSLATE_LANGS]);

  // Traduction automatique de tous les messages du correspondant vers le français
  useEffect(() => {
    if (autoTranslateLang === 'off') return;
    const toTranslate = messages.filter(
      (m) =>
        m.sender === 'visitor' &&
        !m.internal_note &&
        (m.content || '').trim().length > 0 &&
        !autoTranslations[m.id] &&
        !translatingIdsRef.current.has(m.id)
    );
    if (toTranslate.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const m of toTranslate.slice(-12)) {
        if (cancelled) break;
        translatingIdsRef.current.add(m.id);
        try {
          const res = await fetch('/api/agent/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: m.content, targetLanguage: 'fr' })
          });
          const j = await res.json().catch(() => ({}));
          if (!cancelled && res.ok && j.translatedText) {
            setAutoTranslations((prev) => ({
              ...prev,
              [m.id]: { text: j.translatedText, lang: j.detectedLanguage }
            }));
          }
        } catch {
          // silencieux
        } finally {
          translatingIdsRef.current.delete(m.id);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [autoTranslateLang, messages, autoTranslations]);
  const [cobrowseMode, setCobrowseMode] = useState<'dom' | 'iframe'>('dom');
  const [cobrowseLaser, setCobrowseLaser] = useState<{ x: number; y: number } | null>(null);
  const [cobrowseBusy, setCobrowseBusy] = useState(false);
  const [cobrowseScreenOpen, setCobrowseScreenOpen] = useState(true);
  const [cobrowseFullscreen, setCobrowseFullscreen] = useState(false);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const lastCursorSentRef = useRef<number>(0);

  // Appel audio WebRTC + partage d'écran complet à la demande
  const call = useAgentCall(conversationId);
  const callSignalRef = useRef(call.handleSignal);
  useEffect(() => {
    callSignalRef.current = call.handleSignal;
  }, [call.handleSignal]);

  // Copilot IA
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copilotError, setCopilotError] = useState<string | null>(null);
  const [copilotText, setCopilotText] = useState('');
  const [copilotMode, setCopilotMode] = useState<'draft' | 'rephrase' | 'shorten' | 'empathetic' | 'handoff_note'>('draft');
  const [copilotSources, setCopilotSources] = useState<{ id: string; title: string }[]>([]);
  const [visibleMsgLimit, setVisibleMsgLimit] = useState(40);

  useEffect(() => {
    setVisibleMsgLimit(40);
    setVisitorDeliveredAt(null);
    setVisitorReadAt(null);
    setReplyingToNote(null);
  }, [conversationId]);

  // Raccourcis clavier productivité dans la vue conversation (hors zone éditable)
  useEffect(() => {
    function onConvKeyDown(e: KeyboardEvent) {
      if (e.altKey && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
        runCopilot('draft');
        return;
      }
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (target.isContentEditable || target.closest('[contenteditable="true"], [role="textbox"], [role="dialog"]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        setNoteMode((v) => !v);
        composerRef.current?.focus();
      } else if ((e.key === 'e' || e.key === 'E') && conv && conv.status !== 'resolved') {
        e.preventDefault();
        doAction('resolve');
      }
    }
    window.addEventListener('keydown', onConvKeyDown);
    return () => window.removeEventListener('keydown', onConvKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv?.status, conversationId]);

  // Brouillon « enregistrer comme modèle de réponse prédéfinie »
  const [cannedDraft, setCannedDraft] = useState<{
    title: string;
    shortcode: string;
    folder: string;
    visibility: 'personal' | 'shared';
    content: string;
  } | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);
  const composerRef = useRef<ComposerHandle>(null);

  const load = useCallback(async () => {
    let res: Response;
    let j: any;
    try {
      res = await fetch(`/api/agent/conversations/${conversationId}`, { cache: 'no-store' });
      if (res.ok) j = await res.json();
    } catch {
      // Erreur réseau : distincte d'une conversation absente (le rechargement
      // périodique retentera et effacera ce message au premier succès).
      setError(LOAD_ERROR_NETWORK);
      return;
    }
    if (!res.ok) {
      setError(res.status === 404 ? LOAD_ERROR_NOT_FOUND : LOAD_ERROR_NETWORK);
      return;
    }
    // Succès : on n'efface que nos propres messages de chargement, pas une
    // erreur d'envoi ou d'action encore à lire.
    setError((e) => (e === LOAD_ERROR_NOT_FOUND || e === LOAD_ERROR_NETWORK ? null : e));
    // Évite les re-rendus inutiles (et le saut de scroll) quand les données n'ont pas changé.
    setConv((prev) => {
      if (prev && j.conversation && JSON.stringify(prev) === JSON.stringify(j.conversation)) {
        return prev;
      }
      return j.conversation;
    });
    if (j.brand !== undefined) setBrandInfo(j.brand);
    if (j.bot !== undefined) setBotInfo(j.bot);
    if (j.external_visitor_card !== undefined) setExternalCard(j.external_visitor_card);
    setVisitor((prev) => {
      if (prev && j.visitor && JSON.stringify(prev) === JSON.stringify(j.visitor)) {
        return prev;
      }
      return j.visitor;
    });
    if (Array.isArray(j.messages)) {
      setMessages((prev) => {
        // Déduplication stricte par ID pour éviter tout doublon transitoire
        const seen = new Set<string>();
        const deduped: Message[] = [];
        for (const msg of j.messages as Message[]) {
          if (msg?.id && !seen.has(msg.id)) {
            seen.add(msg.id);
            deduped.push(msg);
          }
        }
        const pendingTemps = prev.filter((m) => m?.id?.startsWith('tmp-'));
        const next = pendingTemps.length > 0 ? [...deduped, ...pendingTemps] : deduped;

        // Si la liste est strictement identique, conserver la référence précédente (zéro re-rendu / zéro saut de scroll)
        if (
          prev.length === next.length &&
          prev.every(
            (m, idx) =>
              m.id === next[idx].id &&
              m.content === next[idx].content &&
              m.content_html === next[idx].content_html &&
              m.edited_at === next[idx].edited_at &&
              (m.attachments?.length ?? 0) === (next[idx].attachments?.length ?? 0)
          )
        ) {
          return prev;
        }

        if (prev.length > 0 && j.messages.length > prev.length) {
          const lastNew = j.messages[j.messages.length - 1];
          if (lastNew?.sender === 'visitor') {
            playAgentNotificationSound();
          }
        }
        return next;
      });
    }
    setFeedback((prev) => {
      const next = j.feedback ?? {};
      return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
    });
    if (Array.isArray(j.visitor_history)) {
      setVisitorHistory((prev) =>
        JSON.stringify(prev) === JSON.stringify(j.visitor_history) ? prev : j.visitor_history
      );
    }
    if (j.visitor_receipts && typeof j.visitor_receipts === 'object') {
      const rec = j.visitor_receipts as { delivered_at?: unknown; read_at?: unknown };
      if (typeof rec.delivered_at === 'string') {
        setVisitorDeliveredAt((prev) =>
          !prev || Date.parse(rec.delivered_at as string) > Date.parse(prev) ? (rec.delivered_at as string) : prev
        );
      }
      if (typeof rec.read_at === 'string') {
        setVisitorReadAt((prev) =>
          !prev || Date.parse(rec.read_at as string) > Date.parse(prev) ? (rec.read_at as string) : prev
        );
      }
    }
    if (j.conversation.unread_count > 0) {
      fetch(`/api/agent/conversations/${conversationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'read' })
      }).catch(() => {});
    }
  }, [conversationId]);

  useEffect(() => {
    load();
  }, [load]);

  // Sous 1280 px le contexte est un tiroir par-dessus la conversation : fermé
  // par défaut, sinon il la masque dès l'ouverture (mobile et tablette).
  useEffect(() => {
    if (!window.matchMedia('(min-width: 1280px)').matches) setShowDrawer(false);
  }, []);

  useEffect(() => {
    fetch('/api/agent/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setTeam(j.team ?? []))
      .catch(() => {});
  }, []);

  const lastMsgIdRef = useRef<string | null>(null);
  const isAtBottomRef = useRef(true);
  const [unreadWhileScrolled, setUnreadWhileScrolled] = useState(0);
  const [clientKeys, setClientKeys] = useState<Record<string, string>>({});

  const scrollToBottom = useCallback(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    setUnreadWhileScrolled(0);
    isAtBottomRef.current = true;
  }, []);

  useEffect(() => {
    const lastId = messages.length > 0 ? messages[messages.length - 1].id : null;
    const prevLastId = lastMsgIdRef.current;
    if (lastId !== prevLastId) {
      lastMsgIdRef.current = lastId;
      if (isAtBottomRef.current || !prevLastId) {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
        setUnreadWhileScrolled(0);
      } else {
        // Seuls les nouveaux messages du visiteur comptent : ni notes internes,
        // ni événements système, ni les réponses de l'agent lui-même.
        const prevIdx = prevLastId ? messages.findIndex((m) => m.id === prevLastId) : -1;
        const fresh = prevIdx >= 0 ? messages.slice(prevIdx + 1) : [messages[messages.length - 1]];
        const n = fresh.filter((m) => m && m.sender === 'visitor' && !m.internal_note).length;
        if (n > 0) setUnreadWhileScrolled((c) => c + n);
      }
    } else if (visitorTyping && isAtBottomRef.current) {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, visitorTyping]);

  // Relecture depuis l'API, appelée par les gestionnaires temps réel (dont la
  // fermeture est figée à l'abonnement).
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  // Temps réel conversationnel
  useEffect(() => {
    let ch: ReturnType<typeof supabase.channel> | null = null;
    let internalCh: ReturnType<typeof supabase.channel> | null = null;
    let disposed = false;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;

    const append = (payload: Message) => {
      if (!payload?.id) return;
      setMessages((ms) => {
        if (ms.some((m) => m.id === payload.id)) return ms;
        // Si ce message provient d'un envoi optimiste (tmp-*) de l'agent en cours, on le remplace sur place
        if (payload.sender === 'agent') {
          const tmpIdx = ms.findIndex(
            (m) =>
              m.id.startsWith('tmp-') &&
              m.sender === 'agent' &&
              Boolean(m.internal_note) === Boolean(payload.internal_note)
          );
          if (tmpIdx >= 0) {
            const next = [...ms];
            next[tmpIdx] = payload;
            return next;
          }
        }
        if (payload.sender === 'visitor') {
          playAgentNotificationSound();
        }
        return [...ms, payload];
      });
    };

    (async () => {
      const { data } = await supabase.auth.getSession();
      const accessToken = data.session?.access_token;
      if (!accessToken || disposed) return;
      await supabase.realtime.setAuth(accessToken);
      if (disposed) return;

      // Canaux privés : voir `src/lib/broadcast.ts`.
      ch = supabase.channel(`conv:${conversationId}`, { config: { private: true } });
      channelRef.current = ch;
      // SÉCURITÉ : le visiteur peut ÉMETTRE sur `conv:{id}` (indicateur de
      // saisie, co-écran) et la policy ne filtre pas le nom de l'événement. Une
      // charge `message:new` forgée depuis le widget (HTML piégé, faux message,
      // faux statut) ne doit donc jamais être affichée telle quelle : ces
      // événements ne servent que de SIGNAL, et la vérité est relue depuis
      // l'API, qui ne renvoie que ce qui est en base.
      const reloadFromServer = () => {
        if (reloadTimer) clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => loadRef.current(), 120);
      };
      ch.on('broadcast', { event: 'message:new' }, ({ payload }: { payload?: { sender?: string } }) => {
        if (payload?.sender === 'visitor') {
          if (visitorTypingTimerRef.current) {
            clearTimeout(visitorTypingTimerRef.current);
            visitorTypingTimerRef.current = null;
          }
          setVisitorTyping(false);
          setVisitorDraft('');
        }
        reloadFromServer();
      })
        .on('broadcast', { event: 'note:new' }, reloadFromServer)
        .on('broadcast', { event: 'message:update' }, reloadFromServer)
        .on('broadcast', { event: 'message:delete' }, reloadFromServer)
        .on('broadcast', { event: 'conversation:update' }, reloadFromServer)
        .on(
          'broadcast',
          { event: 'typing' },
          ({ payload }: { payload: { from?: string; on?: boolean; preview?: string } }) => {
            if (payload?.from !== 'visitor') return;
            if (visitorTypingTimerRef.current) {
              clearTimeout(visitorTypingTimerRef.current);
              visitorTypingTimerRef.current = null;
            }
            if (payload.on) {
              setVisitorTyping(true);
              setVisitorDraft(typeof payload.preview === 'string' ? payload.preview.slice(0, 160) : '');
              visitorTypingTimerRef.current = setTimeout(() => {
                setVisitorTyping(false);
                setVisitorDraft('');
                visitorTypingTimerRef.current = null;
              }, 4500);
            } else {
              setVisitorTyping(false);
              setVisitorDraft('');
            }
          }
        )
        .on('broadcast', { event: 'cobrowse:accepted' }, () => {
          // Seulement en réponse à NOTRE demande en cours : une acceptation
          // tardive (après le délai) ou forgée n'ouvre pas de session.
          if (cobrowseStatusRef.current !== 'requested') return;
          cobrowseStatusRef.current = 'active';
          setCobrowseViewport(null);
          setCobrowseStatus('active');
          setCobrowseNotice(null);
          setCobrowseFullscreen(true);
        })
        .on('broadcast', { event: 'cobrowse:rejected' }, () => {
          if (cobrowseStatusRef.current !== 'requested') return;
          cobrowseStatusRef.current = 'rejected';
          setCobrowseStatus('rejected');
          setCobrowseNotice('Le visiteur a refusé le co-écran.');
        })
        .on('broadcast', { event: 'cobrowse:stop' }, () => {
          cobrowseStoppedAtRef.current = Date.now();
          cobrowseStatusRef.current = 'idle';
          setCobrowseStatus('idle');
          setCobrowseViewport(null);
          setCobrowseLaser(null);
          setCobrowseFullscreen(false);
          setCobrowseNotice('Le correspondant a arrêté le partage de page.');
        })
        .on('broadcast', { event: 'cobrowse:viewport' }, ({ payload }: { payload: any }) => {
          if (!payload) return;
          // Ignore les paquets résiduels en transit dans les 4 s suivant un arrêt explicite.
          if (Date.now() - cobrowseStoppedAtRef.current < 4000) return;
          // Seulement pendant une session que CE conseiller a demandée et que le
          // visiteur a acceptée : un `sync` isolé (route publique) ne doit jamais
          // ouvrir le plein écran sur un faux miroir.
          if (cobrowseStatusRef.current !== 'active') return;
          // Le widget émet aussi directement sur le WebSocket, sans passer par
          // l'assainissement serveur : on applique le même filtre à la réception.
          setCobrowseViewport({
            url: parseHttpUrl(payload.url)?.toString().slice(0, 500),
            title: typeof payload.title === 'string' ? maskSensitiveText(payload.title.slice(0, 150)) : undefined,
            scrollX: Number(payload.scrollX) || 0,
            scrollY: Number(payload.scrollY) || 0,
            viewportWidth: Number(payload.viewportWidth) || 0,
            viewportHeight: Number(payload.viewportHeight) || 0,
            docWidth: Number(payload.docWidth) || 0,
            docHeight: Number(payload.docHeight) || 0,
            elementsSummary: sanitizeElementsSummary(payload.elementsSummary)
          });
        })
        .on('broadcast', { event: 'call:accept' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:accept', payload)
        )
        .on('broadcast', { event: 'call:reject' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:reject', payload)
        )
        .on('broadcast', { event: 'call:offer' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:offer', payload)
        )
        .on('broadcast', { event: 'call:answer' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:answer', payload)
        )
        .on('broadcast', { event: 'call:ice' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:ice', payload)
        )
        .on('broadcast', { event: 'call:screen_started' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:screen_started', payload)
        )
        .on('broadcast', { event: 'call:screen_stopped' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:screen_stopped', payload)
        )
        .on('broadcast', { event: 'call:screen_rejected' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:screen_rejected', payload)
        )
        .on('broadcast', { event: 'call:hangup' }, ({ payload }: { payload: any }) =>
          callSignalRef.current('call:hangup', payload)
        )
        .subscribe((status) => {
          // Abonnement refusé ou perdu : le rechargement de secours passe à 4 s.
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setRealtimeDown(true);
          else if (status === 'SUBSCRIBED') setRealtimeDown(false);
        });

      internalCh = supabase.channel(`conv:internal:${conversationId}`, {
        config: { private: true, presence: { key: agent.id } }
      });
      internalChRef.current = internalCh;
      internalCh
        .on('presence', { event: 'sync' }, () => {
          const state = internalCh?.presenceState() ?? {};
          const others: string[] = [];
          for (const [key, presences] of Object.entries(state)) {
            if (key === agent.id) continue;
            const first = Array.isArray(presences) ? (presences[0] as { name?: string } | undefined) : undefined;
            if (first?.name) others.push(first.name);
          }
          setPeersViewing(others);
        })
        .on('broadcast', { event: 'peer:typing' }, ({ payload }: { payload: { agentId?: string; name?: string; on?: boolean } }) => {
          if (!payload?.agentId || payload.agentId === agent.id) return;
          const aid = payload.agentId;
          if (peerTypingTimersRef.current[aid]) {
            clearTimeout(peerTypingTimersRef.current[aid]);
            delete peerTypingTimersRef.current[aid];
          }
          if (payload.on) {
            setPeersTyping((prev) => ({ ...prev, [aid]: payload.name || 'Un collègue' }));
            peerTypingTimersRef.current[aid] = setTimeout(() => {
              setPeersTyping((prev) => {
                const copy = { ...prev };
                delete copy[aid];
                return copy;
              });
            }, 4000);
          } else {
            setPeersTyping((prev) => {
              if (!(aid in prev)) return prev;
              const copy = { ...prev };
              delete copy[aid];
              return copy;
            });
          }
        })
        .on('broadcast', { event: 'visitor:receipt' }, ({ payload }: { payload: any }) => {
          if (typeof payload?.delivered_at === 'string') {
            setVisitorDeliveredAt((prev) =>
              !prev || Date.parse(payload.delivered_at) > Date.parse(prev) ? payload.delivered_at : prev
            );
          }
          if (typeof payload?.read_at === 'string') {
            setVisitorReadAt((prev) =>
              !prev || Date.parse(payload.read_at) > Date.parse(prev) ? payload.read_at : prev
            );
          }
        })
        // Signal seulement : la charge reçue n'est jamais affichée (voir plus haut).
        .on('broadcast', { event: 'note:new' }, reloadFromServer)
        .on('broadcast', { event: 'message:update' }, reloadFromServer)
        .on('broadcast', { event: 'message:delete' }, reloadFromServer)
        .on('broadcast', { event: 'conversation:update' }, reloadFromServer)
        .subscribe((st) => {
          if (st === 'SUBSCRIBED') {
            internalCh?.track({ name: agent.full_name ?? agent.email }).catch(() => {});
          }
        });
    })();

    return () => {
      disposed = true;
      channelRef.current = null;
      if (reloadTimer) clearTimeout(reloadTimer);
      if (visitorTypingTimerRef.current) {
        clearTimeout(visitorTypingTimerRef.current);
        visitorTypingTimerRef.current = null;
      }
      if (ch) supabase.removeChannel(ch);
      if (internalCh) supabase.removeChannel(internalCh);
    };
  }, [supabase, conversationId]);

  // Synchronisation de secours : active à 5 s uniquement si Realtime est coupé, sinon resync discret à 60 s + retour d'onglet.
  useEffect(() => {
    const intervalMs = realtimeDown ? 5000 : 60000;
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      load();
    }, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, realtimeDown]);

  // Une demande sans réponse ne bloque plus le bouton indéfiniment.
  useEffect(() => {
    if (cobrowseStatus !== 'requested') return;
    const t = setTimeout(() => {
      cobrowseStatusRef.current = 'idle';
      setCobrowseStatus('idle');
      setCobrowseNotice('Pas de réponse du visiteur. Vous pouvez renouveler la demande.');
      // Ferme la fenêtre de demande restée ouverte chez le visiteur.
      fetch('/api/agent/cobrowse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, action: 'stop' })
      }).catch(() => {});
    }, 90000);
    return () => clearTimeout(t);
  }, [cobrowseStatus, conversationId]);

  // Quitter la conversation met fin au co-écran : sans cela, la barre « assistance
  // active » restait affichée chez le visiteur et la capture continuait pour rien.
  useEffect(
    () => () => {
      if (cobrowseStatusRef.current === 'active' || cobrowseStatusRef.current === 'requested') {
        fetch('/api/agent/cobrowse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId, action: 'stop' }),
          keepalive: true
        }).catch(() => {});
      }
    },
    [conversationId]
  );

  // Signe de vie toutes les 60 s pendant une session active : sans lui, le widget
  // du visiteur la croit abandonnée au bout de 10 min.
  useEffect(() => {
    if (cobrowseStatus !== 'active') return;
    const id = setInterval(() => {
      fetch('/api/agent/cobrowse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, action: 'ping' })
      }).catch(() => {});
    }, 60000);
    return () => clearInterval(id);
  }, [cobrowseStatus, conversationId]);

  // Fermeture de l'onglet / rechargement : le démontage React ne s'exécute pas
  // toujours, et le visiteur resterait avec une session fantôme.
  useEffect(() => {
    const onPageHide = () => {
      if (cobrowseStatusRef.current !== 'active' && cobrowseStatusRef.current !== 'requested') return;
      fetch('/api/agent/cobrowse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, action: 'stop' }),
        keepalive: true
      }).catch(() => {});
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [conversationId]);

  // Parcours complet des pages consultées (tous les événements navigation + URL courante).
  const visitedPages = useMemo(() => {
    const entries: Array<{
      url: string;
      title: string | null;
      hostname: string;
      pathname: string;
      at: string | null;
    }> = [];

    for (const m of messages || []) {
      if (!m || m.sender !== 'system' || m.internal_note) continue;
      const nav = parseNavigationDetails(m.content || '');
      if (!nav?.url) continue;
      const prev = entries[entries.length - 1];
      if (prev && prev.url === nav.url) continue;
      entries.push({
        url: nav.url,
        title: nav.title || null,
        hostname: nav.hostname || '',
        pathname: `${nav.pathname || '/'}${nav.search || ''}`,
        at: m.created_at
      });
    }

    if (conv?.source_url) {
      const last = entries[entries.length - 1];
      if (!last || last.url !== conv.source_url) {
        const nav = parseNavigationDetails(`Page consultée : ${conv.source_url}`);
        entries.push({
          url: conv.source_url,
          title: nav?.title || null,
          hostname: nav?.hostname || '',
          pathname: nav ? `${nav.pathname || '/'}${nav.search || ''}` : conv.source_url,
          at: conv.updated_at
        });
      }
    }

    return entries.reverse(); // Plus récente (page active) en premier
  }, [messages, conv?.source_url, conv?.updated_at]);

  async function doAction(action: string, agent_id?: string) {
    try {
      const res = await fetch(`/api/agent/conversations/${conversationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, agent_id })
      });
      if (!res.ok) {
        setError('L’action n’a pas pu être effectuée.');
        return;
      }
      const j = await res.json();
      setConv(j.conversation);
    } catch {
      setError('Erreur réseau : l’action n’a pas pu être effectuée.');
    }
  }

  async function doSnooze(snoozedUntil: string | null) {
    try {
      const res = await fetch(`/api/agent/conversations/${conversationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'snooze', snoozed_until: snoozedUntil })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? 'La mise en pause a échoué.');
        return;
      }
      setConv(j.conversation);
      loadRef.current();
    } catch {
      setError('Erreur réseau lors de la mise en pause.');
    }
  }

  function emitTyping(on: boolean) {
    fetch('/api/agent/typing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, on })
    }).catch(() => {});
    // Diffusion interne anti-collision vers les collègues sur la même conversation
    try {
      internalChRef.current?.send({
        type: 'broadcast',
        event: 'peer:typing',
        payload: { agentId: agent.id, name: agent.full_name ?? agent.email, on }
      });
    } catch {}
  }

  // Stoppe immédiatement l'indicateur de frappe visiteur dès qu'on passe en note interne
  useEffect(() => {
    if (noteMode) {
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      emitTyping(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteMode]);

  function onTyping(on: boolean) {
    if (noteMode) return;
    if (on) {
      const now = Date.now();
      if (now - lastTypingSent.current > 1500) {
        lastTypingSent.current = now;
        emitTyping(true);
      }
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      typingTimeout.current = setTimeout(() => emitTyping(false), 2000);
    } else {
      if (typingTimeout.current) clearTimeout(typingTimeout.current);
      emitTyping(false);
    }
  }

  function handleReplyToNote(m: Message) {
    const rawText = (m.content || htmlEnTexte(m.content_html || '') || 'Note interne').replace(/\s+/g, ' ').trim();
    const excerpt = rawText.length > 140 ? `${rawText.slice(0, 140)}…` : rawText;
    const author = m.agent_name || 'Un collègue';
    setNoteMode(true);
    setReplyingToNote({ id: m.id, author, excerpt });
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  async function send(payload: { contentHtml: string; attachments: PendingAttachment[]; forcePublic?: boolean }): Promise<boolean> {
    if (sending || (!payload.contentHtml && payload.attachments.length === 0)) return false;
    // Une réponse à une note interne reste TOUJOURS en note interne (jamais visible au visiteur).
    const activeReplyNote = replyingToNote;
    const isInternal = payload.forcePublic && !activeReplyNote ? false : noteMode || Boolean(activeReplyNote);
    setSending(true);
    setError(null);

    // Traduction automatique sortante (français → langue du correspondant) hors note interne
    let outgoingHtml = payload.contentHtml;
    if (isInternal && activeReplyNote) {
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      outgoingHtml = `<blockquote><strong>En réponse à ${esc(activeReplyNote.author)} :</strong> ${esc(activeReplyNote.excerpt)}</blockquote>${outgoingHtml}`;
    }
    let translationFailed = false;
    const plainSource = payload.contentHtml.replace(/<[^>]*>/g, '').trim();
    if (!isInternal && autoTranslateLang !== 'off' && plainSource.length > 0) {
      try {
        const trRes = await fetch('/api/agent/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: plainSource, targetLanguage: autoTranslateLang })
        });
        const trData = await trRes.json().catch(() => ({}));
        if (trRes.ok && typeof trData.translatedText === 'string' && trData.translatedText.trim()) {
          const escaped = trData.translatedText
            .trim()
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/\n/g, '<br>');
          outgoingHtml = escaped;
        } else {
          translationFailed = true;
        }
      } catch {
        translationFailed = true;
      }
      // Le bandeau annonce « Traduction auto active » : envoyer le français tel
      // quel contredirait cette promesse. On n'envoie pas et le texte reste dans
      // le composer (retour `false`).
      if (translationFailed) {
        setError(TRANSLATION_FAILED_MSG);
        setSending(false);
        return false;
      }
    }

    const tempId = `tmp-${Date.now()}`;
    const optimistic: Message = {
      id: tempId,
      conversation_id: conversationId,
      sender: 'agent',
      agent_id: agent.id,
      agent_name: agent.full_name ?? agent.email,
      content: outgoingHtml.replace(/<[^>]*>/g, ''),
      content_html: outgoingHtml,
      internal_note: isInternal,
      created_at: new Date().toISOString(),
      attachments: []
    };
    setMessages((ms) => [...ms, optimistic]);

    try {
      const res = await fetch('/api/agent/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId,
          contentHtml: outgoingHtml,
          internalNote: isInternal,
          ...(isInternal && activeReplyNote ? { replyToNoteId: activeReplyNote.id } : {}),
          attachments: payload.attachments
        })
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        setMessages((ms) => ms.filter((m) => m.id !== tempId));
        setError(errJson.error ?? 'Le message n’a pas pu être envoyé. Votre texte a été conservé.');
        return false;
      }
      const j = await res.json();
      if (j.message?.id) {
        // Clé React stable : évite de détruire/recréer le nœud DOM (double animation)
        setClientKeys((prev) => ({ ...prev, [j.message.id]: tempId }));
        setMessages((ms) => {
          const withoutTemp = ms.filter((m) => m.id !== tempId);
          if (withoutTemp.some((m) => m.id === j.message.id)) {
            return withoutTemp.map((m) => (m.id === j.message.id ? j.message : m));
          }
          return [...withoutTemp, j.message];
        });
      }
      if (j.conversation) setConv(j.conversation);
      if (activeReplyNote) setReplyingToNote(null);
      return true;
    } catch {
      setMessages((ms) => ms.filter((m) => m.id !== tempId));
      setError('Erreur réseau : le message n’a pas été envoyé. Votre texte a été conservé.');
      return false;
    } finally {
      setSending(false);
    }
  }

  async function sendAndResolve(payload: { contentHtml: string; attachments: PendingAttachment[] }): Promise<boolean> {
    const ok = await send(payload);
    if (!ok) return false;
    await doAction('resolve');
    return true;
  }

  // ── Édition / suppression d'un message déjà envoyé ────────────────────────
  function startEdit(m: Message) {
    setError(null);
    setEditingId(m.id);
    // On repart du HTML existant pour préserver gras / listes / liens ;
    // à défaut, on convertit le texte brut en HTML sûr.
    setEditDraft(m.content_html ?? texteVersHtml(m.content ?? ''));
  }

  function cancelEdit() {
    setEditingId(null);
    setEditDraft('');
  }

  async function saveEdit(messageId: string) {
    const hasText = htmlEnTexte(editDraft).length > 0;
    if (!hasText || busyMessageId) return;
    setBusyMessageId(messageId);
    setError(null);
    try {
      const res = await fetch('/api/agent/messages', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messageId, contentHtml: editDraft })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? 'Impossible de modifier ce message.');
        return;
      }
      if (j.message) {
        setMessages((ms) => ms.map((m) => (m.id === messageId ? { ...m, ...j.message } : m)));
      }
      setEditingId(null);
      setEditDraft('');
    } catch {
      setError('Impossible de modifier ce message.');
    } finally {
      setBusyMessageId(null);
    }
  }

  async function deleteMessage(m: Message) {
    if (busyMessageId) return;
    const label = m.internal_note ? 'cette note interne' : 'ce message';
    if (
      !window.confirm(
        `Supprimer ${label} ? Il disparaîtra aussi chez le correspondant. La suppression est tracée (auteur et date) et le contenu reste conservé pour l'audit jusqu'à la purge.`
      )
    ) {
      return;
    }
    setBusyMessageId(m.id);
    setError(null);
    try {
      const res = await fetch(`/api/agent/messages?id=${encodeURIComponent(m.id)}`, { method: 'DELETE' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error ?? 'Impossible de supprimer ce message.');
        return;
      }
      setMessages((ms) => ms.filter((x) => x.id !== m.id));
      if (editingId === m.id) cancelEdit();
    } catch {
      setError('Impossible de supprimer ce message.');
    } finally {
      setBusyMessageId(null);
    }
  }

  // Copilot IA v2 (streaming SSE + modes éditoriaux + langue cible)
  async function runCopilot(mode: 'draft' | 'rephrase' | 'shorten' | 'empathetic' | 'handoff_note' = 'draft') {
    setCopilotMode(mode);
    setCopilotOpen(true);
    setCopilotBusy(true);
    setCopilotError(null);
    setCopilotText('');
    setCopilotSources([]);
    try {
      const draftText = composerRef.current?.getText?.() ?? '';
      const targetLanguage = autoTranslateLang !== 'off' ? autoTranslateLang : detectedForeignLang ?? null;
      const res = await fetch(`/api/agent/conversations/${conversationId}/copilot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, draftText, targetLanguage, stream: true })
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? 'Suggestion indisponible.');
      }
      const ct = res.headers.get('content-type') ?? '';
      if (ct.includes('text/event-stream') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let receivedAny = false;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split('\n\n');
          buffer = parts.pop() ?? '';
          for (const part of parts) {
            const line = part.trim();
            if (!line.startsWith('data:')) continue;
            try {
              const evt = JSON.parse(line.slice(5).trim());
              if (evt.type === 'sources' && Array.isArray(evt.sources)) {
                setCopilotSources(evt.sources);
              } else if (evt.type === 'delta' && typeof evt.text === 'string') {
                receivedAny = true;
                setCopilotText((prev) => prev + evt.text);
              } else if (evt.type === 'error') {
                throw new Error(evt.error || 'Suggestion indisponible.');
              }
            } catch (parseErr) {
              if (parseErr instanceof Error && parseErr.message !== 'Unexpected end of JSON input') {
                throw parseErr;
              }
            }
          }
        }
        if (!receivedAny) {
          throw new Error('Le Copilot n’a proposé aucune réponse. Réessayez.');
        }
      } else {
        const j = await res.json().catch(() => ({}));
        setCopilotText(j.suggestion ?? '');
        setCopilotSources(j.sources ?? []);
      }
    } catch (e) {
      setCopilotText('');
      setCopilotSources([]);
      setCopilotError(e instanceof Error ? e.message : 'Suggestion indisponible.');
    } finally {
      setCopilotBusy(false);
    }
  }

  function insertCopilot() {
    // La note de passation est toujours interne. Les autres modes sont des réponses
    // au visiteur : on repasse en public, sauf si une note est déjà en cours de
    // rédaction (elle ne doit pas devenir publique en y insérant la suggestion).
    if (copilotMode === 'handoff_note') setNoteMode(true);
    else if (!composerRef.current?.getText()) setNoteMode(false);
    composerRef.current?.insertText(copilotText);
    composerRef.current?.focus();
    setCopilotOpen(false);
  }

  async function sendCopilotNow() {
    if (!copilotText.trim() || sending) return;
    setNoteMode(false);
    setReplyingToNote(null);
    setCopilotOpen(false);
    const escaped = copilotText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br/>');
    const ok = await send({ contentHtml: `<p>${escaped}</p>`, attachments: [], forcePublic: true });
    // Échec (traduction, réseau…) : le panneau est déjà fermé, on remet le texte
    // dans le composer pour qu'il ne soit pas perdu.
    if (ok === false) composerRef.current?.insertText(copilotText);
  }

  // Enregistrer comme modèle de réponse prédéfinie
  function openCannedDraft(agentMessage: Message) {
    const idx = messages.findIndex((m) => m.id === agentMessage.id);
    let question = '';
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].sender === 'visitor' && !messages[i].internal_note) {
        question = messages[i].content;
        break;
      }
    }
    const rawTitle = (question || agentMessage.content || 'Nouveau modèle').replace(/\s+/g, ' ').trim();
    const title = rawTitle.slice(0, 80);
    const slug = title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28);
    setCannedDraft({
      title,
      shortcode: slug || `modele-${Date.now().toString(36).slice(-4)}`,
      folder: 'Général',
      visibility: agent.role === 'admin' ? 'shared' : 'personal',
      content: agentMessage.content_html || agentMessage.content
    });
  }

  async function saveCannedDraft() {
    if (!cannedDraft) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/agent/canned', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: cannedDraft.title,
          shortcode: cannedDraft.shortcode,
          folder: cannedDraft.folder,
          visibility: cannedDraft.visibility,
          content: cannedDraft.content
        })
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        setCannedDraft(null);
        showQuickToolNotice('Modèle de réponse enregistré.');
      } else {
        setError(j.error ?? 'Le modèle n’a pas pu être enregistré.');
      }
    } catch {
      setError('Erreur réseau : le modèle n’a pas pu être enregistré.');
    } finally {
      setSending(false);
    }
  }

  /* ── Co-écran : demande, arrêt, pointage ─────────────────────────────────── */

  async function requestCobrowse() {
    setCobrowseBusy(true);
    setCobrowseNotice(null);
    try {
      const res = await fetch('/api/agent/cobrowse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, action: 'request' })
      });
      if (!res.ok) throw new Error(String(res.status));
      cobrowseStatusRef.current = 'requested';
      setCobrowseInteractive(false);
      setCobrowseStatus('requested');
    } catch {
      setCobrowseNotice('La demande de co-écran n’a pas pu être envoyée.');
    }
    setCobrowseBusy(false);
  }

  async function stopCobrowse() {
    cobrowseStatusRef.current = 'idle';
    setCobrowseBusy(true);
    try {
      await fetch('/api/agent/cobrowse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, action: 'stop' })
      });
    } catch {}
    // Arrêt local dans tous les cas : l'agent ne doit pas rester « connecté ».
    setCobrowseStatus('idle');
    setCobrowseViewport(null);
    setCobrowseLaser(null);
    setCobrowseFullscreen(false);
    setCobrowseBusy(false);
  }

  /** Pointeur / clic interactif chez le visiteur : WebSocket, et API seulement si le canal manque. */
  function sendPointer(kind: 'cursor' | 'click', x: number, y: number, interactive = false, label?: string) {
    setCobrowseLaser({ x, y });
    if (kind === 'cursor') {
      const now = Date.now();
      if (now - lastCursorSentRef.current < 40) return;
      lastCursorSentRef.current = now;
    }
    const payload = {
      agent_name: formatAgentPublicName(agent.full_name),
      x,
      y,
      ...(kind === 'click' ? { interactive, ...(label ? { label } : {}) } : {})
    };
    if (channelRef.current) {
      try {
        channelRef.current.send({ type: 'broadcast', event: `cobrowse:${kind}`, payload });
        return;
      } catch {}
    }
    fetch('/api/agent/cobrowse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, action: kind, x, y, interactive, label })
    }).catch(() => {});
  }

  /** Helper générique d'envoi d'une action Co-écran (WebSocket + repli HTTP). */
  function sendCobrowseEvent(eventSuffix: string, payloadData: Record<string, unknown>) {
    const payload = { agent_name: formatAgentPublicName(agent.full_name), ...payloadData };
    if (channelRef.current) {
      try {
        channelRef.current.send({ type: 'broadcast', event: `cobrowse:${eventSuffix}`, payload });
        return;
      } catch {}
    }
    fetch('/api/agent/cobrowse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, action: eventSuffix, ...payloadData })
    }).catch(() => {});
  }

  /** Défilement à distance de la page du correspondant pendant un co-écran. */
  function sendCobrowseScroll(deltaY: number) {
    const now = Date.now();
    if (now - lastScrollSentRef.current < 120) return;
    lastScrollSentRef.current = now;
    const dy = Math.max(-1200, Math.min(1200, Math.round(deltaY)));
    sendCobrowseEvent('scroll', { deltaY: dy });
  }

  function sendCobrowseScrollTop() {
    sendCobrowseEvent('scroll_top', {});
  }

  function sendCobrowseRefresh() {
    sendCobrowseEvent('refresh', {});
  }

  function sendCobrowseDraw(points: Array<{ x: number; y: number }>, color: CobrowseDrawColor) {
    sendCobrowseEvent('draw', { points, color });
  }

  function sendCobrowseClearDraw() {
    sendCobrowseEvent('clear_draw', {});
  }

  function sendCobrowseFill(x: number, y: number, value: string) {
    sendCobrowseEvent('fill', { x, y, value });
  }

  function sendCobrowseNavigate(url: string, label?: string) {
    // Passe par l'API serveur pour valider l'URL HTTPS publique avant diffusion.
    fetch('/api/agent/cobrowse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, action: 'navigate', url, label })
    }).catch(() => {});
  }

  useEffect(() => {
    if (!assistMenuOpen && !assignMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAssistMenuOpen(false);
        setAssignMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [assistMenuOpen, assignMenuOpen]);

  useEffect(() => {
    return () => {
      if (quickToolTimerRef.current) clearTimeout(quickToolTimerRef.current);
    };
  }, []);

  function showQuickToolNotice(text: string) {
    setQuickToolNotice(text);
    if (quickToolTimerRef.current) clearTimeout(quickToolTimerRef.current);
    quickToolTimerRef.current = setTimeout(() => {
      setQuickToolNotice(null);
      quickToolTimerRef.current = null;
    }, 3500);
  }

  async function triggerQuickAssist(kind: 'screenshot' | 'speed_test' | 'media_test' | 'diagnostic') {
    setQuickToolBusy(kind);
    setAssistMenuOpen(false);
    try {
      if (kind === 'diagnostic') {
        const res = await fetch('/api/agent/diagnostic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId })
        });
        const j = await res.json().catch(() => ({}));
        showQuickToolNotice(
          res.ok ? 'Demande de résumé technique envoyée au visiteur.' : j.error ?? 'Envoi impossible.'
        );
      } else {
        const action =
          kind === 'screenshot'
            ? 'request_screenshot'
            : kind === 'speed_test'
              ? 'request_speed_test'
              : 'request_media_test';
        const res = await fetch('/api/agent/media-assist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId, action })
        });
        const j = await res.json().catch(() => ({}));
        const okMsg =
          kind === 'screenshot'
            ? 'Demande de capture d’écran envoyée au visiteur.'
            : kind === 'speed_test'
              ? 'Test de débit internet ouvert chez le visiteur.'
              : 'Test Micro & Caméra ouvert chez le visiteur.';
        showQuickToolNotice(res.ok ? okMsg : j.error ?? 'Envoi impossible.');
      }
    } catch {
      showQuickToolNotice('Erreur réseau lors de l’envoi de la demande.');
    } finally {
      setQuickToolBusy(null);
    }
  }

  if (error && !conv) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <p className="text-xs font-semibold text-coral-600 bg-coral-50 px-4 py-3 rounded-2xl border border-coral-300">
          {error}
        </p>
      </div>
    );
  }

  if (!conv) {
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-mist">
        <header className="flex h-14 items-center justify-between border-b border-mist-300 bg-white px-5">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 animate-pulse rounded-full bg-mist-300" />
            <div className="space-y-1.5">
              <div className="h-4 w-32 animate-pulse rounded bg-mist-300" />
              <div className="h-3 w-20 animate-pulse rounded bg-mist-200" />
            </div>
          </div>
        </header>
        <div className="flex-1 space-y-4 p-5">
          <div className="h-14 w-2/3 animate-pulse rounded-2xl bg-white" />
          <div className="ml-auto h-12 w-1/2 animate-pulse rounded-2xl bg-lagoon-100/50" />
          <div className="h-16 w-3/4 animate-pulse rounded-2xl bg-white" />
        </div>
      </div>
    );
  }

  function extractPhone(text?: string | null): string | null {
    if (!text || typeof text !== 'string') return null;
    const match = text.match(/(?:\+33|0033|0)[1-9](?:[\s.-]?\d{2}){4}/);
    return match ? match[0] : null;
  }

  const resolved = conv.status === 'resolved';
  const canTake = conv.status === 'waiting' || conv.status === 'bot';
  const assignedName = team.find((t) => t.id === conv.assigned_agent_id)?.full_name ?? null;
  const detectedPhone =
    visitor?.phone ||
    extractPhone(visitor?.display_name) ||
    messages
      .filter((m) => m && m.sender === 'visitor')
      .map((m) => extractPhone(m.content))
      .find(Boolean) ||
    null;

  async function handlePurgeRgpd() {
    if (!visitor) return;
    if (
      !window.confirm(
        `Confirmer la suppression manuelle des données personnelles du visiteur « ${visitor.display_name} » conformément au RGPD ?`
      )
    ) {
      return;
    }
    try {
      const res = await fetch('/api/admin/rgpd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: `manual_${visitor.id}`,
          visitorId: visitor.id,
          conversationId,
          mode: 'anonymize'
        })
      });
      if (res.ok) {
        setError(null);
        load();
      } else {
        setError('Erreur lors de la purge RGPD.');
      }
    } catch {
      setError('Erreur de communication lors de la purge RGPD.');
    }
  }

  const csatMessage = messages.find(
    (m) => m && typeof feedback?.[m.id] === 'string' && feedback[m.id]?.startsWith('csat:')
  );
  const convCsat = csatMessage ? feedback?.[csatMessage.id] : null;
  const csatScore = convCsat && typeof convCsat === 'string' ? convCsat.split(':')[1] : null;



  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* ── Section Centrale : Fil de discussion & Composeur ───────────────── */}
      <section className="flex min-w-0 flex-1 flex-col bg-mist">
        {/* En-tête : identité du visiteur, état, actions */}
        <header className="relative z-30 shrink-0 border-b border-mist-300/80 bg-white/90 px-3 pt-[env(safe-area-inset-top)] shadow-[0_2px_10px_-4px_rgba(8,22,36,0.08)] backdrop-blur-md md:px-4 md:pt-0">
          <div className="flex h-14 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
            <Link
              href="/inbox"
              aria-label="Retour aux conversations"
              className="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-mist-100 hover:text-ink md:hidden"
            >
              <Icon name="arrow-left" />
            </Link>

            <Avatar
              name={visitor?.display_name ?? 'Visiteur'}
              size={32}
              className={cn('hidden sm:inline-flex', showDrawer && 'sm:hidden 2xl:inline-flex')}
            />

            <div className="min-w-0 flex-1">
              {/* Le nom seul sur la première ligne : les badges ne l'écrasent plus. */}
              <div className="flex min-w-0 items-center gap-1.5">
                <h2 className="truncate text-sm font-semibold text-ink">{visitor?.display_name ?? 'Visiteur anonyme'}</h2>
                <span
                  className={cn(
                    'shrink-0 rounded bg-mist-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-500',
                    showDrawer ? 'hidden 2xl:inline' : 'hidden sm:inline'
                  )}
                >
                  {formatTicketRef(conv.ticket_number, conv.id)}
                </span>
              </div>
              <div className={cn('mt-0.5 flex min-w-0 items-center gap-1.5', showDrawer && 'hidden 2xl:flex')}>
                <StatusBadge status={conv.status} />
                {(brandInfo || botInfo) && (
                  <span
                    className={cn(
                      'h-5 max-w-[160px] shrink-0 items-center gap-1 rounded-md border border-mist-200 bg-mist-50 px-1.5 text-[10px] font-medium text-ink-600',
                      showDrawer ? 'hidden 2xl:inline-flex' : 'hidden sm:inline-flex'
                    )}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: brandInfo?.primary_color || '#0B7A6E' }}
                      aria-hidden
                    />
                    <span className="truncate">
                      {[brandInfo?.name, botInfo?.display_name || botInfo?.name].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                )}
                {peersViewing.length > 0 && (
                  <span
                    className={cn(
                      'h-5 shrink-0 items-center gap-1 rounded-md border border-aurora-300/60 bg-aurora-100/50 px-1.5 text-2xs font-medium text-aurora-600',
                      showDrawer ? 'hidden 2xl:inline-flex' : 'hidden sm:inline-flex'
                    )}
                    title={`Consulté en direct par : ${peersViewing.join(', ')}`}
                  >
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-aurora-500" aria-hidden />
                    <span className="truncate max-w-[140px]">
                      {peersViewing.length === 1 ? `${peersViewing[0]} consulte` : `${peersViewing.length} collègues ici`}
                    </span>
                  </span>
                )}
                {csatScore && (
                  <span
                    title={`Satisfaction donnée par le visiteur : ${csatScore}/5`}
                    className={cn(
                      'h-5 shrink-0 items-center gap-1 rounded-md border border-sun-300/60 bg-sun-50 px-1.5 text-2xs font-medium text-sun-700',
                      showDrawer ? 'hidden 2xl:inline-flex' : 'hidden sm:inline-flex'
                    )}
                  >
                    <Icon name="star" className="h-3 w-3" />
                    {csatScore}/5
                  </span>
                )}
                <span
                  className={cn(
                    'min-w-0 truncate text-2xs text-ink-500',
                    showDrawer ? 'hidden 2xl:inline' : 'hidden lg:inline'
                  )}
                >
                  {assignedName ? `Assignée à ${assignedName}` : canTake ? 'Non assignée' : 'En cours'}
                  {conv.escalated_at ? ` · escaladée ${timeAgo(conv.escalated_at)}` : ''}
                </span>
              </div>
            </div>
          </div>

          {/* Actions en-tête : 3 groupes clairs (Assistance live · Workflow dossier · Contexte) */}
          <div className={cn('flex shrink-0 items-center', showDrawer ? 'gap-1 2xl:gap-1.5' : 'gap-1 sm:gap-1.5')}>
            {/* Groupe 1 : Assistance en direct (menu unifié + pilule d'état live si session active) */}
            {(call.status !== 'idle' || cobrowseStatus === 'active' || cobrowseStatus === 'requested') && (
              <button
                type="button"
                onClick={() => {
                  if (call.status !== 'idle') call.hangup();
                  else stopCobrowse();
                }}
                title={
                  call.status !== 'idle'
                    ? call.mode === 'screen_only'
                      ? 'Arrêter le partage d’écran'
                      : 'Raccrocher l’appel'
                    : cobrowseStatus === 'active'
                      ? 'Arrêter le co-écran'
                      : 'Annuler la demande de co-écran'
                }
                className={cn(
                  'hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold shadow-card transition-colors sm:flex',
                  call.status === 'connected' || cobrowseStatus === 'active'
                    ? 'border-lagoon-300 bg-lagoon-50 text-lagoon-700 hover:bg-coral-50 hover:border-coral-300 hover:text-coral-600'
                    : 'border-sun-300 bg-sun-50 text-sun-700 hover:bg-sun-100'
                )}
              >
                <span className="h-2 w-2 animate-pulse rounded-full bg-current" aria-hidden />
                <span>
                  {call.status !== 'idle'
                    ? call.mode === 'screen_only'
                      ? call.status === 'connected'
                        ? 'Écran · Arrêter'
                        : 'Écran…'
                      : call.status === 'connected'
                        ? 'En appel · Fin'
                        : 'Appel…'
                    : cobrowseStatus === 'active'
                      ? 'Co-écran · Fin'
                      : 'Co-écran…'}
                </span>
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                disabled={quickToolBusy !== null}
                onClick={() => {
                  setAssignMenuOpen(false);
                  setAssistMenuOpen((v) => !v);
                }}
                aria-expanded={assistMenuOpen}
                aria-haspopup="menu"
                title="Outils d’assistance en direct, capture d’écran et diagnostics"
                className={cn(
                  'flex h-8 items-center gap-1.5 rounded-lg border text-xs font-medium shadow-card transition-colors disabled:opacity-50',
                  showDrawer ? 'px-2 2xl:px-2.5' : 'px-2.5',
                  assistMenuOpen
                    ? 'border-lagoon-400 bg-lagoon-50 text-lagoon-700'
                    : 'border-mist-300 bg-white text-ink-700 hover:border-mist-400 hover:bg-mist-50'
                )}
              >
                <Icon name="monitor" className="h-3.5 w-3.5 shrink-0 text-lagoon-600" />
                <span className={showDrawer ? 'hidden 2xl:inline' : 'hidden md:inline'}>Assistance</span>
                <Icon name="chevron-down" className={cn('h-3 w-3 text-ink-400 transition-transform', assistMenuOpen && 'rotate-180')} />
              </button>

              {assistMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40 bg-ink-950/35 backdrop-blur-[2px] sm:bg-ink-950/15 sm:backdrop-blur-none"
                    onClick={() => setAssistMenuOpen(false)}
                    aria-hidden
                  />
                  <div
                    role="menu"
                    aria-label="Outils d’assistance et diagnostics"
                    className={cn(
                      'fixed inset-x-3 top-[calc(env(safe-area-inset-top)+3.75rem)] z-50 max-h-[75dvh] overflow-y-auto animate-pop-in rounded-2xl border border-mist-300 bg-white p-2 shadow-panel ring-1 ring-ink/10 sm:absolute sm:inset-x-auto sm:top-10 sm:max-h-none sm:w-72 sm:overflow-visible',
                      showDrawer ? 'sm:right-0 xl:left-0 xl:right-auto 2xl:left-auto 2xl:right-0' : 'sm:right-0'
                    )}
                  >
                    <div className="mb-1.5 flex items-center justify-between border-b border-mist-200 px-2.5 pb-2 sm:hidden">
                      <span className="text-xs font-semibold text-ink">Outils d’assistance</span>
                      <button
                        type="button"
                        onClick={() => setAssistMenuOpen(false)}
                        aria-label="Fermer le menu"
                        className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-500 hover:bg-mist-100 hover:text-ink"
                      >
                        <Icon name="close" className="h-4 w-4" />
                      </button>
                    </div>
                    <p className="px-2.5 pb-1 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-400">
                      Assistance en direct
                    </p>
                    <div className="space-y-0.5">
                      <button
                        type="button"
                        role="menuitem"
                        disabled={call.busy || (call.status !== 'idle' && call.mode === 'screen_only')}
                        onClick={() => {
                          setAssistMenuOpen(false);
                          if (call.status === 'idle') call.startCall();
                          else call.hangup();
                        }}
                        className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-mist-50 disabled:opacity-40 sm:py-2"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-700">
                          <Icon name="phone" className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-ink">
                            {call.status !== 'idle' && call.mode === 'audio' ? 'Raccrocher l’appel' : 'Appeler (audio)'}
                          </span>
                          <span className="block text-[11px] text-ink-500">Appel vocal + partage d’écran à la demande</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        disabled={call.busy || (call.status !== 'idle' && call.mode === 'audio')}
                        onClick={() => {
                          setAssistMenuOpen(false);
                          if (call.status === 'idle') call.startScreenOnly();
                          else call.hangup();
                        }}
                        className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-mist-50 disabled:opacity-40 sm:py-2"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-700">
                          <Icon name="monitor" className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-ink">
                            {call.status !== 'idle' && call.mode === 'screen_only'
                              ? 'Arrêter le partage d’écran'
                              : 'Partage d’écran en direct'}
                          </span>
                          <span className="block text-[11px] text-ink-500">Voir l’écran complet sans appel audio</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void triggerQuickAssist('screenshot')}
                        className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-mist-50 sm:py-2"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-aurora-100/70 text-aurora-600">
                          <Icon name="camera" className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-ink">Demander une capture d’écran</span>
                          <span className="block text-[11px] text-ink-500">Photo instantanée en 1 clic dans le chat</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        disabled={cobrowseBusy}
                        onClick={() => {
                          setAssistMenuOpen(false);
                          if (cobrowseStatus === 'active' || cobrowseStatus === 'requested') stopCobrowse();
                          else requestCobrowse();
                        }}
                        className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-mist-50 disabled:opacity-40 sm:py-2"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-mist-100 text-ink-700">
                          <Icon name="compass" className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-ink">
                            {cobrowseStatus === 'active'
                              ? 'Arrêter le Co-écran'
                              : cobrowseStatus === 'requested'
                                ? 'Annuler la demande de Co-écran'
                                : 'Co-écran (guide sur la page)'}
                          </span>
                          <span className="block text-[11px] text-ink-500">Pointeur laser, dessin et navigation guidée</span>
                        </span>
                      </button>
                    </div>

                    <div className="my-1.5 h-px bg-mist-200" />
                    <p className="px-2.5 pb-1 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-400">
                      Diagnostics 1-clic
                    </p>
                    <div className="space-y-0.5">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void triggerQuickAssist('speed_test')}
                        className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-mist-50 sm:py-2"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-mist-100 text-ink-700">
                          <Icon name="gauge" className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-ink">Test de débit internet</span>
                          <span className="block text-[11px] text-ink-500">Mesure débit, ping et gigue en direct</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void triggerQuickAssist('media_test')}
                        className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-mist-50 sm:py-2"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-mist-100 text-ink-700">
                          <Icon name="mic" className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-ink">Test Micro &amp; Caméra</span>
                          <span className="block text-[11px] text-ink-500">Vérifie permissions et périphériques</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void triggerQuickAssist('diagnostic')}
                        className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-mist-50 sm:py-2"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-mist-100 text-ink-700">
                          <Icon name="activity" className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-semibold text-ink">Résumé technique</span>
                          <span className="block text-[11px] text-ink-500">Erreurs console JS, réseau et écran</span>
                        </span>
                      </button>
                    </div>

                    {detectedPhone && (
                      <>
                        <div className="my-1.5 h-px bg-mist-200" />
                        <a
                          href={`tel:${detectedPhone.replace(/[\s.-]/g, '')}`}
                          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-semibold text-lagoon-700 hover:bg-lagoon-50"
                        >
                          <Icon name="phone" className="h-3.5 w-3.5" />
                          <span>Téléphoner au {detectedPhone}</span>
                        </a>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>

            <span className={cn('h-5 w-px bg-mist-200', showDrawer ? 'hidden 2xl:inline-block' : 'hidden sm:inline-block')} aria-hidden />

            {/* Groupe 2 : Gestion du dossier (Prendre · Assigner · Pause · Résoudre) */}
            {canTake && (
              <button
                type="button"
                onClick={() => doAction('take')}
                title="Prendre la conversation en charge"
                aria-label="Prendre la conversation en charge"
                className={cn(
                  'flex h-8 items-center gap-1.5 rounded-lg bg-ink-900 text-xs font-medium text-white shadow-card transition-colors hover:bg-ink-800 active:translate-y-px',
                  showDrawer ? 'px-2 2xl:px-2.5' : 'px-2 sm:px-2.5'
                )}
              >
                <Icon name="user" className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Prendre</span>
              </button>
            )}

            {!resolved ? (
              <>
                <div className="relative hidden sm:block">
                  <button
                    type="button"
                    onClick={() => {
                      setAssistMenuOpen(false);
                      setAssignMenuOpen((v) => !v);
                    }}
                    aria-expanded={assignMenuOpen}
                    aria-haspopup="menu"
                    title="Assigner la conversation à un conseiller"
                    className={cn(
                      'flex h-8 items-center gap-1.5 rounded-lg border text-xs font-medium shadow-card transition-colors',
                      showDrawer ? 'px-2 2xl:px-2.5' : 'px-2.5',
                      assignMenuOpen
                        ? 'border-lagoon-400 bg-lagoon-50 text-lagoon-700'
                        : 'border-mist-300 bg-white text-ink-700 hover:border-mist-400 hover:bg-mist-50'
                    )}
                  >
                    <Icon name="user" className="h-3.5 w-3.5 shrink-0 text-ink-500" />
                    <span className={cn('max-w-[92px] truncate', showDrawer ? 'hidden 2xl:inline' : 'hidden xl:inline')}>
                      {assignedName ? assignedName.split(' ')[0] : 'Assigner'}
                    </span>
                    <Icon name="chevron-down" className={cn('h-3 w-3 text-ink-400 transition-transform', assignMenuOpen && 'rotate-180')} />
                  </button>

                  {assignMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40 bg-ink-950/35 backdrop-blur-[2px] sm:bg-ink-950/15 sm:backdrop-blur-none"
                        onClick={() => setAssignMenuOpen(false)}
                        aria-hidden
                      />
                      <div
                        role="menu"
                        aria-label="Choisir un conseiller"
                        className={cn(
                          'fixed inset-x-3 top-[calc(env(safe-area-inset-top)+3.75rem)] z-50 max-h-[75dvh] overflow-y-auto animate-pop-in rounded-2xl border border-mist-300 bg-white p-1.5 shadow-panel ring-1 ring-ink/10 sm:absolute sm:inset-x-auto sm:top-10 sm:max-h-none sm:w-56 sm:overflow-visible',
                          showDrawer ? 'sm:right-0 xl:left-0 xl:right-auto 2xl:left-auto 2xl:right-0' : 'sm:right-0'
                        )}
                      >
                        <div className="mb-1.5 flex items-center justify-between border-b border-mist-200 px-2.5 pb-2 sm:hidden">
                          <span className="text-xs font-semibold text-ink">Assigner à un conseiller</span>
                          <button
                            type="button"
                            onClick={() => setAssignMenuOpen(false)}
                            aria-label="Fermer le menu"
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-500 hover:bg-mist-100 hover:text-ink"
                          >
                            <Icon name="close" className="h-4 w-4" />
                          </button>
                        </div>
                        <p className="hidden px-2.5 pb-1 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-400 sm:block">
                          Assigner à un conseiller
                        </p>
                        <div className="max-h-60 space-y-0.5 overflow-y-auto">
                          {team.map((t) => {
                            const isCurrent = t.id === conv.assigned_agent_id;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setAssignMenuOpen(false);
                                  if (!isCurrent) void doAction('assign', t.id);
                                }}
                                className={cn(
                                  'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2.5 text-left text-xs transition-colors sm:py-1.5',
                                  isCurrent
                                    ? 'bg-lagoon-50 font-semibold text-lagoon-700'
                                    : 'text-ink-700 hover:bg-mist-50'
                                )}
                              >
                                <span className="truncate">{t.full_name ?? 'Conseiller'}</span>
                                {isCurrent && <Icon name="check" className="h-3.5 w-3.5 shrink-0 text-lagoon-600" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                <SnoozePopover snoozedUntil={conv.snoozed_until} compact={showDrawer} onSnooze={doSnooze} />

                <button
                  type="button"
                  onClick={() => doAction('resolve')}
                  title="Marquer la conversation comme résolue"
                  aria-label="Marquer la conversation comme résolue"
                  className="flex h-8 items-center gap-1.5 rounded-lg bg-lagoon-600 px-2 sm:px-3 text-xs font-semibold text-white shadow-card transition-colors hover:bg-lagoon-700 active:translate-y-px"
                >
                  <Icon name="check" className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                  <span className="hidden sm:inline">Résoudre</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => doAction('reopen')}
                title="Rouvrir la conversation"
                aria-label="Rouvrir la conversation"
                className="flex h-8 items-center gap-1.5 rounded-lg border border-mist-300 bg-white px-2 sm:px-3 text-xs font-medium text-ink-700 shadow-card transition-colors hover:bg-mist-50"
              >
                <Icon name="refresh" className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Rouvrir</span>
              </button>
            )}

            <span className={cn('h-5 w-px bg-mist-200', showDrawer && 'hidden 2xl:inline-block')} aria-hidden />

            {/* Groupe 3 : Tiroir contexte */}
            <button
              type="button"
              onClick={() => setShowDrawer(!showDrawer)}
              aria-pressed={showDrawer}
              aria-label="Afficher le contexte du visiteur"
              title="Contexte du visiteur"
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg border transition-colors',
                showDrawer
                  ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
                  : 'border-mist-300 bg-white text-ink-500 hover:bg-mist-50 hover:text-ink'
              )}
            >
              <Icon name="panel-right" />
            </button>
          </div>
          </div>
        </header>

        {quickToolNotice && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-lagoon-200 bg-lagoon-50 px-4 py-1.5 text-xs font-medium text-lagoon-700">
            <span className="flex items-center gap-1.5">
              <Icon name="check" className="h-3.5 w-3.5 shrink-0" />
              <span>{quickToolNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setQuickToolNotice(null)}
              aria-label="Fermer la notification"
              className="rounded p-0.5 text-lagoon-700 hover:bg-lagoon-100"
            >
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Bandeau co-écran : session active, attente ou échec de la demande */}
        {cobrowseStatus === 'active' && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-lagoon-200 bg-lagoon-50 px-4 py-1.5 text-xs text-lagoon-700">
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-lagoon-500" aria-hidden />
              <span className="font-medium">Co-écran actif</span>
              {cobrowseViewport?.title && <span className="hidden truncate text-ink-600 sm:inline">· {cobrowseViewport.title}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setShowDrawer(true);
                  setCobrowseFullscreen(true);
                }}
                className="h-7 rounded-md px-2 font-medium hover:bg-lagoon-100"
              >
                Plein écran
              </button>
              <button
                type="button"
                onClick={stopCobrowse}
                className="h-7 rounded-md bg-white px-2 font-medium text-coral-600 shadow-card hover:bg-coral-50"
              >
                Arrêter
              </button>
            </span>
          </div>
        )}
        {cobrowseStatus === 'requested' && (
          <div role="status" className="shrink-0 border-b border-sun-300/60 bg-sun-50 px-4 py-1.5 text-xs text-sun-700">
            Demande de co-écran envoyée : le widget s’ouvre chez le visiteur, qui doit l’accepter.
          </div>
        )}
        {cobrowseNotice && cobrowseStatus !== 'active' && (
          <div role="status" className="flex shrink-0 items-center justify-between gap-3 border-b border-mist-200 bg-mist-50 px-4 py-1.5 text-xs text-ink-600">
            <span>{cobrowseNotice}</span>
            <button
              type="button"
              onClick={() => setCobrowseNotice(null)}
              aria-label="Fermer le message"
              className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-mist-200"
            >
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <AgentCallPanel call={call} visitorLabel={visitor?.display_name ?? 'Visiteur'} />

        {/* Bandeau Mise en pause active */}
        {!resolved && conv.snoozed_until && new Date(conv.snoozed_until).getTime() > Date.now() && (
          <div
            role="status"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-sun-300/70 bg-sun-50 px-4 py-2 text-xs text-sun-700"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Icon name="pause" className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                <strong>Conversation en pause</strong> — retour dans « À traiter » prévu le{' '}
                {new Date(conv.snoozed_until).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} (ou dès un nouveau message).
              </span>
            </span>
            <button
              type="button"
              onClick={() => void doSnooze(null)}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-sun-300 bg-white px-2.5 font-semibold text-sun-700 shadow-card hover:bg-sun-100"
            >
              <Icon name="play" className="h-3 w-3" />
              <span>Reprendre maintenant</span>
            </button>
          </div>
        )}

        {/* Fiche de passation (Handoff Brief), rédigée par l'IA */}
        {conv.summary && (
          <div className="flex shrink-0 items-start gap-2 border-b border-aurora-300/50 bg-aurora-100/40 px-4 py-2">
            <Icon name="sparkles" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-aurora-600" />
            <p className="line-clamp-3 whitespace-pre-line text-xs text-ink-700">
              <span className="mr-1.5 font-semibold text-aurora-600">Handoff IA</span>
              {conv.summary}
            </p>
          </div>
        )}

        {/* Fil de discussion (avec Smart Scroll Lock + pilule flottante) */}
        <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={listRef}
          role="log"
          aria-label="Messages de la conversation"
          aria-live="polite"
          onScroll={() => {
            const el = listRef.current;
            if (!el) return;
            const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
            isAtBottomRef.current = atBottom;
            if (atBottom && unreadWhileScrolled > 0) setUnreadWhileScrolled(0);
          }}
          className="caustic-canvas min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 [overflow-anchor:none] md:px-6"
        >
          <div className="mx-auto w-full max-w-3xl">
          {messages.length > visibleMsgLimit && (
            <div className="mb-3 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleMsgLimit((n) => n + 40)}
                className="rounded-full border border-mist-300 bg-white px-3 py-1 text-2xs font-medium text-ink-600 shadow-card transition-colors hover:bg-mist-100 hover:text-ink"
              >
                Charger {Math.min(40, messages.length - visibleMsgLimit)} messages plus anciens ({messages.length - visibleMsgLimit} masqués)
              </button>
            </div>
          )}
          {messages.slice(-visibleMsgLimit).map((m, i, arr) => {
            if (!m) return null;
            const prev = arr[i - 1];
            const next = arr[i + 1];
            const prevDay = prev?.created_at ? formatDay(prev.created_at) : '';
            const curDay = m.created_at ? formatDay(m.created_at) : '';
            const nextDay = next?.created_at ? formatDay(next.created_at) : '';
            const newDay = !prev || (Boolean(curDay) && prevDay !== curDay);

            const groupedWithPrev =
              !newDay &&
              Boolean(prev) &&
              prev.sender === m.sender &&
              m.sender !== 'system' &&
              Boolean(prev.internal_note) === Boolean(m.internal_note) &&
              Math.abs(new Date(m.created_at).getTime() - new Date(prev.created_at).getTime()) < 120_000;

            const groupedWithNext =
              Boolean(next) &&
              curDay === nextDay &&
              next.sender === m.sender &&
              m.sender !== 'system' &&
              Boolean(next.internal_note) === Boolean(m.internal_note) &&
              Math.abs(new Date(next.created_at).getTime() - new Date(m.created_at).getTime()) < 120_000;

            const stableKey = clientKeys[m.id] ?? m.id;
            const msgCreatedMs = Date.parse(m.created_at);
            const isVisitorRead =
              m.sender === 'agent' &&
              !m.internal_note &&
              Boolean(visitorReadAt) &&
              Date.parse(visitorReadAt!) >= msgCreatedMs;
            const isVisitorDelivered =
              m.sender === 'agent' &&
              !m.internal_note &&
              (isVisitorRead || (Boolean(visitorDeliveredAt) && Date.parse(visitorDeliveredAt!) >= msgCreatedMs));
            const deliveryState: 'sending' | 'sent' | 'delivered' | 'read' | undefined =
              m.sender === 'agent' && !m.internal_note
                ? m.id.startsWith('tmp-')
                  ? 'sending'
                  : isVisitorRead
                    ? 'read'
                    : isVisitorDelivered
                      ? 'delivered'
                      : 'sent'
                : undefined;
            return (
              <div key={stableKey} className="animate-msg-in">
                {newDay && m.created_at && <DayDivider iso={m.created_at} />}
                <MessageRow
                  m={m}
                  feedback={feedback?.[m.id]}
                  onSaveCanned={openCannedDraft}
                  onReplyNote={handleReplyToNote}
                  canManage={m.sender === 'agent' && (m.agent_id === agent.id || agent.role === 'admin')}
                  editing={editingId === m.id}
                  editDraft={editDraft}
                  onChangeDraft={setEditDraft}
                  onStartEdit={startEdit}
                  onCancelEdit={cancelEdit}
                  onSaveEdit={saveEdit}
                  onDelete={deleteMessage}
                  busy={busyMessageId === m.id}
                  groupedWithPrev={groupedWithPrev}
                  groupedWithNext={groupedWithNext}
                  prevIsSystem={Boolean(prev && prev.sender === 'system')}
                  readByVisitor={isVisitorRead}
                  deliveryState={deliveryState}
                  visitorDeliveredAt={visitorDeliveredAt}
                  visitorReadAt={visitorReadAt}
                  autoTranslated={autoTranslateLang !== 'off' ? (autoTranslations[m.id] ?? null) : null}
                />
              </div>
            );
          })}

          {messages.length === 0 && (
            <div className="flex flex-col items-center py-16 text-center">
              <Icon name="inbox" className="h-5 w-5 text-ink-400" />
              <p className="mt-2 text-xs text-ink-500">Aucun message pour le moment.</p>
            </div>
          )}

          {visitorTyping && (
            <div className="flex items-end gap-2 pt-2 animate-fade-in">
              <span className="hidden w-[26px] shrink-0 sm:block" aria-hidden />
              <div className="max-w-[85%] rounded-2xl rounded-bl-md border border-dashed border-lagoon-300/80 bg-white/90 px-3.5 py-2 shadow-card sm:max-w-[72%]">
                <div className="flex items-center gap-2 text-2xs font-medium text-lagoon-700">
                  <TypingDots accent="#0B7A6E" />
                  <span>En train d’écrire…</span>
                </div>
                {visitorDraft && (
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs italic text-ink-600">
                    {visitorDraft}
                  </p>
                )}
              </div>
            </div>
          )}
          </div>
        </div>

        {unreadWhileScrolled > 0 && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="liquid-glass absolute bottom-3 left-1/2 z-20 -translate-x-1/2 animate-pop-in rounded-full px-3.5 py-1.5 text-xs font-semibold text-lagoon-700 shadow-pop transition hover:bg-white"
          >
            ↓ {unreadWhileScrolled} nouveau{unreadWhileScrolled > 1 ? 'x' : ''} message{unreadWhileScrolled > 1 ? 's' : ''}
          </button>
        )}
        </div>

        {/* Suggestion du Copilot (ouverte à la demande) */}
        {!resolved && copilotOpen && (
          <div className="shrink-0 animate-slide-up border-t border-mist-200 bg-white px-3 pt-3">
            <div className="mx-auto max-w-3xl rounded-xl border border-aurora-300/60 bg-gradient-to-b from-aurora-100/40 to-white p-3 shadow-card">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Icon name="sparkles" className="h-3.5 w-3.5 text-aurora-600" />
                    Copilot IA
                  </span>
                  {(
                    [
                      ['draft', 'Réponse'],
                      ['shorten', 'Court'],
                      ['empathetic', 'Empathique'],
                      ['rephrase', 'Reformuler'],
                      ['handoff_note', 'Note passation']
                    ] as const
                  ).map(([mKey, mLabel]) => (
                    <button
                      key={mKey}
                      type="button"
                      disabled={copilotBusy}
                      onClick={() => runCopilot(mKey)}
                      className={cn(
                        'h-6 rounded-md px-2 text-2xs font-medium transition-colors',
                        copilotMode === mKey
                          ? 'bg-aurora-600 text-white'
                          : 'bg-white text-ink-600 ring-1 ring-mist-200 hover:bg-mist-100'
                      )}
                    >
                      {mLabel}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setCopilotOpen(false)}
                  aria-label="Fermer la suggestion"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-ink-500 hover:bg-mist-100 hover:text-ink"
                >
                  <Icon name="close" className="h-3.5 w-3.5" />
                </button>
              </div>

              {copilotBusy && !copilotText ? (
                <div className="flex items-center gap-2 py-2 text-xs text-ink-500">
                  <TypingDots accent="#0B7A6E" />
                  <span>Analyse du dossier, des diagnostics et des articles…</span>
                </div>
              ) : copilotError ? (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-coral-300/70 bg-white px-3 py-2 text-xs text-coral-600">
                  <span className="flex min-w-0 flex-1 items-start gap-1.5">
                    <Icon name="alert" className="mt-px h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0">{copilotError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => runCopilot(copilotMode)}
                    className="flex h-7 items-center gap-1 rounded-md px-2 font-medium text-ink-700 hover:bg-mist-100"
                  >
                    <Icon name="refresh" className="h-3.5 w-3.5" />
                    Réessayer
                  </button>
                </div>
              ) : (
                <>
                  <p className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg border border-mist-200 bg-white p-2.5 text-ui text-ink">
                    {copilotText}
                    {copilotBusy && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-aurora-600 align-middle" />}
                  </p>

                  {copilotSources.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1 text-2xs text-ink-500">
                      <span>Sources :</span>
                      {copilotSources.map((s) => (
                        <span
                          key={s.id}
                          className="inline-flex items-center gap-1 rounded-md border border-mist-300/80 bg-white px-1.5 py-0.5 font-medium text-ink-700"
                        >
                          <Icon name="knowledge" className="h-3 w-3" />
                          {s.title}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={insertCopilot}
                      disabled={!copilotText || copilotBusy}
                      className="flex h-8 items-center gap-1.5 rounded-lg bg-lagoon-600 px-3 text-xs font-medium text-white shadow-card transition-colors hover:bg-lagoon-700 disabled:opacity-40"
                    >
                      {copilotMode === 'handoff_note' ? 'Insérer en note interne' : 'Insérer dans la réponse'}
                      <Icon name="arrow-right" className="h-3.5 w-3.5" />
                    </button>
                    {copilotMode !== 'handoff_note' && (
                      <button
                        type="button"
                        onClick={sendCopilotNow}
                        disabled={!copilotText || sending || copilotBusy}
                        className="flex h-8 items-center gap-1.5 rounded-lg border border-mist-300 bg-white px-2.5 text-xs font-medium text-ink-700 shadow-card transition-colors hover:bg-mist-50 disabled:opacity-40"
                      >
                        <Icon name="send" className="h-3.5 w-3.5" />
                        Envoyer tel quel
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={copilotBusy}
                      onClick={() => runCopilot(copilotMode)}
                      className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-ink-600 transition-colors hover:bg-mist-100 disabled:opacity-40"
                    >
                      <Icon name="refresh" className="h-3.5 w-3.5" />
                      Régénérer
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Zone de réponse : ambre en mode note, pour qu'on ne se trompe pas de destinataire */}
        <div
          className={cn(
            'shrink-0 border-t px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 transition-colors duration-200',
            noteMode ? 'border-sun-300/70 bg-sun-50' : 'border-mist-300/80 bg-mist-100/95'
          )}
        >
          <div className="mx-auto max-w-3xl">
          {/* Alerte anti-collision temps réel : un collègue rédige déjà une réponse */}
          {Object.keys(peersTyping).length > 0 && !noteMode && (
            <div
              role="alert"
              className="mb-2 flex items-center gap-2 rounded-xl border border-sun-300 bg-sun-50 px-3 py-2 text-xs font-semibold text-sun-700 animate-fade-in"
            >
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sun-500" />
              <Icon name="alert" className="h-3.5 w-3.5 shrink-0" />
              <span>
                {Object.values(peersTyping).join(', ')}{' '}
                {Object.keys(peersTyping).length > 1 ? 'sont' : 'est'} en train de rédiger une réponse à ce correspondant…
              </span>
            </div>
          )}
          {!resolved && (detectedForeignLang || autoTranslateLang !== 'off') && (
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-lagoon-200 bg-lagoon-50/70 px-3 py-1.5 text-xs">
              {autoTranslateLang === 'off' && detectedForeignLang ? (
                <>
                  <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                    <Icon name="globe" className="h-3.5 w-3.5 text-lagoon-600" />
                    <span>
                      Langue détectée : <strong>{detectedForeignLang.label}</strong>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setAutoTranslateLang(detectedForeignLang.code)}
                    className="rounded-lg bg-lagoon-600 px-3 py-1 text-[11px] font-semibold text-white shadow-card transition hover:bg-lagoon-700"
                  >
                    Activer la traduction auto
                  </button>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5 font-medium text-lagoon-700">
                    <Icon name="globe" className="h-3.5 w-3.5" />
                    <span>Traduction auto active ({detectedForeignLang?.label || autoTranslateLang.toUpperCase()} ⇄ Français)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setAutoTranslateLang('off')}
                    className="rounded-lg border border-lagoon-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-lagoon-700 hover:bg-lagoon-100"
                  >
                    Désactiver
                  </button>
                </>
              )}
            </div>
          )}
          {resolved ? (
            <div className="flex flex-wrap items-center justify-center gap-3 py-2 text-xs text-ink-500">
              <span className="inline-flex items-center gap-1.5">
                <Icon name="check" className="h-4 w-4 text-lagoon-600" />
                <span>Conversation résolue.</span>
              </span>
              {conv.escalated_at && messages.some((m) => m.sender === 'agent' && !m.internal_note) && (
                <button
                  type="button"
                  onClick={() => {
                    const lastAgentMsg = [...messages].reverse().find((m) => m.sender === 'agent' && !m.internal_note);
                    if (lastAgentMsg) openCannedDraft(lastAgentMsg);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-mist-300 bg-white px-2.5 py-1 font-medium text-ink-600 transition-colors hover:bg-mist-50 hover:text-ink"
                >
                  <Icon name="canned" className="h-3.5 w-3.5" />
                  Enregistrer comme modèle
                </button>
              )}
              <button type="button" onClick={() => doAction('reopen')} className="font-medium text-lagoon-700 hover:underline">
                Rouvrir pour répondre
              </button>
            </div>
          ) : (
            <>
              {error && (
                <p role="alert" className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-coral-600">
                  <Icon name="alert" className="h-3.5 w-3.5" />
                  {error}
                </p>
              )}
              <Composer
                ref={composerRef}
                conversationId={conversationId}
                botId={conv?.bot_id ?? null}
                visitorName={visitor?.display_name ?? 'Visiteur'}
                visitorEmail={visitor?.email ?? null}
                visitorCompany={(visitor as any)?.company ?? null}
                visitorPageUrl={conv?.source_url ?? null}
                ticketNumber={conv?.ticket_number ?? null}
                agentName={agent.full_name ?? ''}
                noteMode={noteMode}
                onToggleNoteMode={setNoteMode}
                replyingToNote={replyingToNote}
                onCancelReplyNote={() => setReplyingToNote(null)}
                onRunCopilot={() => runCopilot('draft')}
                copilotBusy={copilotBusy}
                sending={sending}
                onSubmit={send}
                onSubmitAndResolve={sendAndResolve}
                team={team}
                onTyping={onTyping}
              />
            </>
          )}
          </div>
        </div>
      </section>

      {/* ── Contexte du visiteur : panneau fixe dès 1280 px, tiroir en dessous ── */}
      {showDrawer && (
        <>
          <div
            className="fixed inset-0 z-40 animate-fade-in bg-ink-950/40 backdrop-blur-[2px] xl:hidden"
            onClick={() => setShowDrawer(false)}
            aria-hidden
          />
          <aside
            aria-label="Contexte du visiteur"
            className="fixed inset-y-0 right-0 z-50 flex w-[300px] 2xl:w-[340px] max-w-[92vw] animate-slide-left flex-col overflow-hidden border-l border-mist-300/80 bg-mist-100 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-panel xl:static xl:z-auto xl:pb-0 xl:pt-0 xl:shadow-none"
          >
            {/* En-tête compact + Carte identité toujours visible */}
            <div className="shrink-0 border-b border-mist-300/70 bg-mist-50/95 px-3.5 pb-2.5 pt-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={visitor?.display_name ?? 'Visiteur'} size={36} className="shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{visitor?.display_name ?? 'Visiteur anonyme'}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={conv.status} />
                      {conv.visitor_profile && conv.visitor_profile !== 'visiteur' && (() => {
                        const pk = normalizeProfileKey(conv.visitor_profile);
                        const pm = PROFILE_META[pk];
                        return (
                          <span className={cn('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold', pm.badgeClass)}>
                            <span>{pm.emoji}</span>
                            <span>{pm.short}</span>
                          </span>
                        );
                      })()}
                      <span className="rounded bg-mist-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-500">
                        {formatTicketRef(conv.ticket_number, conv.id)}
                      </span>
                      {(visitor as any)?.identify_status === 'incomplete' && (
                        <span
                          title={
                            Array.isArray((visitor as any)?.identify_issues) && (visitor as any).identify_issues.length > 0
                              ? (visitor as any).identify_issues.map((c: string) => formatIdentifyIssue(c)).join(' · ')
                              : 'Données identify() incomplètes ou invalides'
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-sun-300 bg-sun-50 px-1.5 py-0.5 text-[10px] font-semibold text-sun-700"
                        >
                          <Icon name="alert" className="h-3 w-3 shrink-0" />
                          <span>Identification incomplète</span>
                        </span>
                      )}
                      {(visitor as any)?.identify_status === 'missing' &&
                        !visitor?.email &&
                        !(visitor as any)?.external_id &&
                        (!visitor?.display_name || visitor.display_name === 'Visiteur') && (
                          <span
                            title="Aucun appel window.Luminae.identify() reçu pour ce visiteur"
                            className="inline-flex items-center rounded-md border border-mist-300 bg-mist-100 px-1.5 py-0.5 text-[10px] font-medium text-ink-600"
                          >
                            Non identifié
                          </span>
                        )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDrawer(false)}
                  aria-label="Fermer le panneau de contexte"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-mist-100 hover:text-ink"
                >
                  <Icon name="close" className="h-4 w-4" />
                </button>
              </div>

              {/* Coordonnées rapides en puces cliquables */}
              {(visitor?.email || visitor?.phone || detectedPhone || visitor?.company) && (
                <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
                  {visitor?.email && (
                    <a
                      href={`mailto:${visitor.email}`}
                      title={visitor.email}
                      className="inline-flex max-w-full items-center gap-1 truncate rounded-md border border-mist-200 bg-mist-50 px-2 py-0.5 font-medium text-lagoon-700 hover:bg-lagoon-50"
                    >
                      <span className="truncate">{visitor.email}</span>
                    </a>
                  )}
                  {(visitor?.phone || detectedPhone) && (
                    <a
                      href={`tel:${(visitor?.phone || detectedPhone || '').replace(/[\s.-]/g, '')}`}
                      className="inline-flex items-center gap-1 rounded-md border border-mist-200 bg-mist-50 px-2 py-0.5 font-medium tabular-nums text-lagoon-700 hover:bg-lagoon-50"
                    >
                      <Icon name="phone" className="h-3 w-3 shrink-0" />
                      <span>{visitor?.phone || detectedPhone}</span>
                    </a>
                  )}
                  {visitor?.company && (
                    <span className="inline-flex items-center rounded-md border border-mist-200 bg-mist-50 px-2 py-0.5 text-ink-600">
                      {visitor.company}
                    </span>
                  )}
                </div>
              )}

              {visitor?.subject && (
                <p className="mt-2 truncate rounded-md bg-mist-50 px-2 py-1 text-2xs text-ink-600" title={visitor.subject}>
                  <span className="font-semibold text-ink-500">Objet : </span>
                  {visitor.subject}
                </p>
              )}

              {!resolved && (
                <label className="mt-2 flex items-center justify-between gap-2 text-xs sm:hidden">
                  <span className="text-ink-500">Assignée à</span>
                  <select
                    value={conv.assigned_agent_id ?? ''}
                    onChange={(e) => e.target.value && doAction('assign', e.target.value)}
                    className="h-7 max-w-[60%] rounded-lg border border-mist-300 bg-white px-2 text-xs text-ink-700 outline-none"
                  >
                    <option value="">Personne</option>
                    {team.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name ?? 'Conseiller'}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {/* Onglets visuels 1-clic (zéro scroll inutile) */}
              <div role="tablist" aria-label="Sections du contexte" className="mt-3 grid grid-cols-3 gap-1 rounded-lg bg-mist-100 p-0.5">
                {(
                  [
                    ['overview', 'Aperçu'],
                    ['support', 'Support'],
                    ['history', `Passés (${visitorHistory.length})`]
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === key}
                    onClick={() => setDrawerTab(key)}
                    className={cn(
                      'h-7 rounded-md text-2xs font-semibold transition-all',
                      drawerTab === key ? 'bg-white text-ink shadow-card' : 'text-ink-500 hover:text-ink'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Contenu de l'onglet actif */}
            <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
              {drawerTab === 'overview' && (
                <>
                  {/* Grille visuelle Environnement & Appareil (versions exactes) */}
                  <section className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-mist-200 bg-white p-2.5 shadow-card">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400">
                        <Icon name="globe" className="h-3 w-3 text-lagoon-600" />
                        <span>Navigateur</span>
                      </div>
                      <p className="mt-1 truncate text-xs font-semibold text-ink" title={conv.browser ?? 'Inconnu'}>
                        {conv.browser || 'Inconnu'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-mist-200 bg-white p-2.5 shadow-card">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400">
                        <Icon name="cpu" className="h-3 w-3 text-aurora-600" />
                        <span>Système</span>
                      </div>
                      <p className="mt-1 truncate text-xs font-semibold text-ink" title={conv.os ?? 'Inconnu'}>
                        {conv.os || 'Inconnu'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-mist-200 bg-white p-2.5 shadow-card">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400">
                        <Icon name={conv.device_type === 'mobile' ? 'smartphone' : 'laptop'} className="h-3 w-3 text-ink-500" />
                        <span>Appareil</span>
                      </div>
                      <p className="mt-1 truncate text-xs font-semibold capitalize text-ink">
                        {conv.device_type === 'desktop' ? 'Ordinateur' : conv.device_type || 'Inconnu'}
                      </p>
                    </div>

                    <div className="rounded-xl border border-mist-200 bg-white p-2.5 shadow-card">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-ink-400">
                        <Icon name="activity" className="h-3 w-3 text-sun-600" />
                        <span>Activité</span>
                      </div>
                      <p className="mt-1 truncate text-xs font-semibold text-ink">
                        {visitor?.last_seen_at ? timeAgo(visitor.last_seen_at) : 'À l’instant'}
                      </p>
                    </div>
                  </section>

                    {(() => {
                      if (!externalCard?.enabled) return null;
                      const cardUrl = buildExternalCardUrl(externalCard.url_template, {
                        visitorId: visitor?.id ?? conv.visitor_id,
                        externalId: (visitor as any)?.external_id ?? null,
                        email: visitor?.email ?? null,
                        conversationId: conv.id
                      });
                      if (!cardUrl) return null;
                      return (
                        <section className="rounded-xl border border-mist-200 bg-white p-3 shadow-card">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <h3 className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-500">
                              <Icon name="integrations" className="h-3.5 w-3.5 text-lagoon-600" />
                              <span className="truncate">{externalCard.title || 'Fiche métier externe'}</span>
                            </h3>
                            <a
                              href={cardUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="shrink-0 text-[11px] font-medium text-lagoon-700 hover:underline"
                            >
                              Ouvrir
                            </a>
                          </div>
                          <iframe
                            src={cardUrl}
                            title={externalCard.title || 'Fiche métier externe'}
                            sandbox="allow-scripts allow-same-origin allow-forms"
                            referrerPolicy="no-referrer"
                            style={{ height: `${externalCard.height}px` }}
                            className="w-full rounded-lg border border-mist-200 bg-mist-50"
                          />
                        </section>
                      );
                    })()}

                  {/* Contexte métier structuré (custom_context transmis par window.Luminae.identify) */}
                  {(conv as any).custom_context &&
                    typeof (conv as any).custom_context === 'object' &&
                    Object.keys((conv as any).custom_context).length > 0 && (
                      <section className="rounded-xl border border-mist-200 bg-white p-3 shadow-card">
                        <h3 className="mb-2 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-500">
                          <Icon name="sparkles" className="h-3.5 w-3.5 text-aurora-600" />
                          <span>Contexte métier</span>
                        </h3>
                        <dl className="grid grid-cols-1 gap-1.5 text-xs">
                          {Object.entries((conv as any).custom_context as Record<string, unknown>)
                            .slice(0, 12)
                            .map(([k, v]) => (
                              <div key={k} className="flex items-center justify-between gap-2 rounded-lg bg-mist-50 px-2 py-1">
                                <dt className="truncate font-medium text-ink-500">{k}</dt>
                                <dd className="truncate font-mono text-2xs font-semibold text-ink" title={String(v ?? '')}>
                                  {String(v ?? '')}
                                </dd>
                              </div>
                            ))}
                        </dl>
                      </section>
                    )}

                  {/* Historique COMPLET des pages consultées */}
                  <section className="rounded-xl border border-mist-200 bg-white p-3 shadow-card">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-ink-500">
                        <Icon name="compass" className="h-3.5 w-3.5 text-lagoon-600" />
                        <span>Parcours pages ({visitedPages.length})</span>
                      </h3>
                      {visitor?.first_seen_at && !isNaN(new Date(visitor.first_seen_at).getTime()) && (
                        <span className="text-[10px] text-ink-400">
                          1re visite {new Date(visitor.first_seen_at).toLocaleDateString('fr-FR')}
                        </span>
                      )}
                    </div>

                    {visitedPages.length === 0 ? (
                      <p className="text-xs text-ink-400">Aucune page enregistrée.</p>
                    ) : (
                      <ol className="relative max-h-52 space-y-1.5 overflow-y-auto pl-3 before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-px before:bg-mist-200">
                        {visitedPages.map((pg, idx) => {
                          const isCurrent = idx === 0;
                          return (
                            <li key={`${pg.url}-${idx}`} className="relative pl-2">
                              <span
                                aria-hidden
                                className={cn(
                                  'absolute -left-[9px] top-2 h-2 w-2 rounded-full ring-2 ring-white',
                                  isCurrent ? 'bg-lagoon-500 animate-pulse' : 'bg-mist-300'
                                )}
                              />
                              <a
                                href={safeHref(pg.url)}
                                target="_blank"
                                rel="noreferrer"
                                title={pg.url}
                                className={cn(
                                  'group flex items-start justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors',
                                  isCurrent
                                    ? 'border border-lagoon-200/80 bg-lagoon-50/70 hover:bg-lagoon-50'
                                    : 'hover:bg-mist-50'
                                )}
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center gap-1.5">
                                    <span className={cn('truncate text-xs font-medium', isCurrent ? 'text-lagoon-700' : 'text-ink-700')}>
                                      {pg.title || pg.pathname}
                                    </span>
                                    {isCurrent && (
                                      <span className="shrink-0 rounded bg-lagoon-600 px-1 py-0.5 text-[9px] font-semibold text-white">
                                        Actuelle
                                      </span>
                                    )}
                                  </span>
                                  <span className="block truncate font-mono text-[10px] text-ink-500">
                                    {pg.pathname}
                                  </span>
                                </span>
                                <span className="shrink-0 text-[10px] tabular-nums text-ink-400">
                                  {pg.at ? formatTime(pg.at) : ''}
                                </span>
                              </a>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </section>
                </>
              )}

              {drawerTab === 'support' && (
                <>
                  <SupportDrawerTools
                    key={`${conv.id}-${visitor?.id ?? ''}-support`}
                    section="support"
                    conv={conv}
                    visitor={visitor}
                    visitorHistory={visitorHistory}
                    onConversationUpdated={(fresh) => setConv(fresh)}
                    onVisitorNotesSaved={(notes) => setVisitor((v) => (v ? { ...v, notes } : v))}
                    onMerged={(targetId) => {
                      window.location.href = `/inbox/${targetId}`;
                    }}
                  />

                  {agent.role === 'admin' && visitor?.display_name && (
                    <DrawerSection icon="shield" title="Données personnelles (RGPD)">
                      <p className="text-2xs text-ink-500">Droit à l’oubli : anonymise les données nominatives du visiteur.</p>
                      <button
                        type="button"
                        onClick={handlePurgeRgpd}
                        className="mt-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-coral-300 bg-white text-xs font-medium text-coral-600 transition-colors hover:bg-coral-50"
                      >
                        <Icon name="trash" className="h-3.5 w-3.5" />
                        Anonymiser ce visiteur
                      </button>
                    </DrawerSection>
                  )}
                </>
              )}

              {drawerTab === 'history' && (
                <section className="space-y-2.5">
                  {visitorHistory.length === 0 ? (
                    <div className="rounded-xl border border-mist-200 bg-white p-6 text-center shadow-card">
                      <Icon name="clock" className="mx-auto h-5 w-5 text-ink-400" />
                      <p className="mt-2 text-xs font-medium text-ink-600">Premier échange avec ce visiteur</p>
                      <p className="mt-0.5 text-2xs text-ink-400">Ses futures conversations apparaîtront ici.</p>
                    </div>
                  ) : (
                    <>
                      {expandedHistoryId && (
                        <div className="flex items-center justify-end gap-0.5 rounded-lg bg-mist-200/70 p-0.5 text-2xs">
                          {(['all', 'visitor', 'notes'] as const).map((f) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => setHistoryFilter(f)}
                              className={cn(
                                'rounded-md px-2 py-0.5 font-medium transition-colors',
                                historyFilter === f ? 'bg-white text-ink shadow-card' : 'text-ink-500 hover:text-ink'
                              )}
                            >
                              {f === 'all' ? 'Tous' : f === 'visitor' ? 'Client' : 'Notes'}
                            </button>
                          ))}
                        </div>
                      )}
                      {visitorHistory.map((hc) => {
                        const isOpen = expandedHistoryId === hc.id;
                        const filteredMsgs = hc.messages.filter((hm) => {
                          if (historyFilter === 'visitor') return hm.sender === 'visitor' && !hm.internal_note;
                          if (historyFilter === 'notes') return hm.internal_note;
                          return hm.sender !== 'system';
                        });
                        const preview =
                          hc.summary ||
                          hc.messages.find((hm) => hm.sender === 'visitor' && !hm.internal_note)?.content ||
                          'Aucun message';
                        return (
                          <div key={hc.id} className="overflow-hidden rounded-xl border border-mist-200 bg-white shadow-card">
                            <button
                              type="button"
                              onClick={() => setExpandedHistoryId(isOpen ? null : hc.id)}
                              className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-mist-50"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <StatusBadge status={hc.status} />
                                  <span className="text-2xs tabular-nums text-ink-500">{timeAgo(hc.created_at)}</span>
                                </div>
                                <p className="mt-1 line-clamp-2 text-xs text-ink-700">{preview}</p>
                              </div>
                              <Icon
                                name="chevron-down"
                                className={cn('mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-400 transition-transform', isOpen && 'rotate-180')}
                              />
                            </button>

                            {isOpen && (
                              <div className="max-h-60 space-y-1.5 overflow-y-auto border-t border-mist-200 bg-mist-50/40 p-2.5">
                                {filteredMsgs.length === 0 ? (
                                  <p className="text-2xs italic text-ink-500">Aucun message pour ce filtre.</p>
                                ) : (
                                  filteredMsgs.map((hm) => (
                                    <div
                                      key={hm.id}
                                      className={cn(
                                        'group rounded-lg px-2.5 py-1.5 text-xs',
                                        hm.internal_note
                                          ? 'border border-sun-300/60 bg-sun-50 text-ink'
                                          : hm.sender === 'visitor'
                                            ? 'bg-white text-ink shadow-card'
                                            : 'bg-lagoon-50 text-ink'
                                      )}
                                    >
                                      <div className="flex items-center justify-between gap-2 text-2xs text-ink-500">
                                        <span className="font-medium">
                                          {hm.internal_note ? 'Note interne' : hm.sender === 'visitor' ? 'Visiteur' : hm.sender === 'bot' ? 'Lumi' : 'Conseiller'}
                                        </span>
                                        <span className="flex items-center gap-1.5">
                                          <span>{formatTime(hm.created_at)}</span>
                                          {!resolved && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                composerRef.current?.insertText(`« ${hm.content.slice(0, 180)} » `);
                                                composerRef.current?.focus();
                                              }}
                                              className="font-medium text-lagoon-700 opacity-0 transition-opacity hover:underline group-hover:opacity-100"
                                              title="Citer ce message dans la réponse en cours"
                                            >
                                              Citer
                                            </button>
                                          )}
                                        </span>
                                      </div>
                                      <p className="mt-0.5 whitespace-pre-wrap leading-relaxed text-ink-700">{hm.content}</p>
                                    </div>
                                  ))
                                )}
                                <div className="pt-1 text-right">
                                  <Link href={`/inbox/${hc.id}`} className="text-2xs font-medium text-lagoon-700 hover:underline">
                                    Ouvrir la conversation complète →
                                  </Link>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </>
                  )}
                </section>
              )}
            </div>
          </aside>
        </>
      )}

      {/* Modale : enregistrer une réponse comme modèle prédéfini */}
      {cannedDraft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="canned-modal-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setCannedDraft(null);
          }}
        >
          <div className="w-full max-w-lg animate-slide-up rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-panel sm:rounded-2xl sm:p-6">
            <h3 id="canned-modal-title" className="font-display text-base font-bold text-ink">
              Enregistrer comme modèle de réponse
            </h3>
            <p className="mt-1 text-xs text-ink-500">
              Réutilisez cette réponse en un clic dans le composeur via son raccourci <code className="rounded bg-mist-100 px-1 font-mono text-ink">/</code>.
            </p>

            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-600">Titre du modèle</span>
                <input
                  className="w-full rounded-xl border border-mist-300 px-3.5 py-2 text-xs outline-none focus:border-lagoon-400"
                  value={cannedDraft.title}
                  onChange={(e) => setCannedDraft({ ...cannedDraft, title: e.target.value })}
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-ink-600">Raccourci (/)</span>
                  <input
                    className="w-full rounded-xl border border-mist-300 px-3.5 py-2 font-mono text-xs outline-none focus:border-lagoon-400"
                    value={cannedDraft.shortcode}
                    onChange={(e) =>
                      setCannedDraft({
                        ...cannedDraft,
                        shortcode: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40)
                      })
                    }
                    placeholder="ex. bonjour-support"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-ink-600">Dossier</span>
                  <input
                    className="w-full rounded-xl border border-mist-300 px-3.5 py-2 text-xs outline-none focus:border-lagoon-400"
                    value={cannedDraft.folder}
                    onChange={(e) => setCannedDraft({ ...cannedDraft, folder: e.target.value })}
                    placeholder="Général"
                  />
                </label>
              </div>

              {agent.role === 'admin' && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-ink-600">Visibilité :</span>
                  {(
                    [
                      ['shared', 'Partagé avec l’équipe'],
                      ['personal', 'Personnel']
                    ] as const
                  ).map(([vis, lbl]) => (
                    <button
                      key={vis}
                      type="button"
                      onClick={() => setCannedDraft({ ...cannedDraft, visibility: vis })}
                      className={cn(
                        'rounded-lg border px-2.5 py-1 text-2xs font-medium transition-colors',
                        cannedDraft.visibility === vis
                          ? 'border-lagoon-600 bg-lagoon-50 text-lagoon-700'
                          : 'border-mist-300 bg-white text-ink-600 hover:bg-mist-50'
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              )}

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-600">Contenu du modèle</span>
                <textarea
                  rows={5}
                  className="w-full resize-y rounded-xl border border-mist-300 px-3.5 py-2 text-xs leading-relaxed outline-none focus:border-lagoon-400 font-sans"
                  value={cannedDraft.content}
                  onChange={(e) => setCannedDraft({ ...cannedDraft, content: e.target.value })}
                />
              </label>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-mist-300/60 pt-4">
              <button
                type="button"
                onClick={() => setCannedDraft(null)}
                className="rounded-xl border border-mist-300 px-4 py-2 text-xs font-semibold text-ink-600 hover:bg-mist"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={saveCannedDraft}
                disabled={sending || !cannedDraft.title.trim() || !cannedDraft.shortcode.trim() || !cannedDraft.content.trim()}
                className="rounded-xl bg-lagoon-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-lagoon-700 disabled:opacity-40 shadow-glow-sm"
              >
                {sending ? 'Enregistrement…' : 'Enregistrer le modèle'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Co-écran en plein écran */}
      {cobrowseFullscreen && cobrowseStatus === 'active' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cobrowse-fullscreen-title"
          className="fixed inset-0 z-50 flex animate-fade-in flex-col bg-ink-950/60 p-3 backdrop-blur-sm sm:p-6"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setCobrowseFullscreen(false);
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col gap-3 rounded-2xl border border-mist-300/70 bg-white p-4 shadow-panel">
            <div className="flex shrink-0 items-center justify-between gap-3">
              <h3 id="cobrowse-fullscreen-title" className="flex items-center gap-2 text-sm font-semibold text-ink">
                <span className="h-2 w-2 rounded-full bg-lagoon-500" aria-hidden />
                Écran de {visitor?.display_name ?? 'votre visiteur'}
              </h3>
              <div className="flex items-center gap-1.5">
                {cobrowseViewport?.url && (
                  <a
                    href={safeHref(cobrowseViewport.url)}
                    target="_blank"
                    rel="noreferrer"
                    className="hidden h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-lagoon-700 hover:bg-lagoon-50 sm:flex"
                  >
                    Ouvrir la page
                    <Icon name="external" className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={stopCobrowse}
                  className="h-8 rounded-lg px-2.5 text-xs font-medium text-coral-600 hover:bg-coral-50"
                >
                  Arrêter
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={() => setCobrowseFullscreen(false)}
                  aria-label="Fermer le plein écran"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 hover:bg-mist-100 hover:text-ink"
                >
                  <Icon name="close" />
                </button>
              </div>
            </div>
            <CobrowseStage
              fullscreen
              viewport={cobrowseViewport}
              fallbackUrl={conv.source_url}
              laser={cobrowseLaser}
              mode={cobrowseMode}
              onToggleMode={() => setCobrowseMode((m) => (m === 'dom' ? 'iframe' : 'dom'))}
              onPoint={sendPointer}
              onScroll={sendCobrowseScroll}
              onScrollTop={sendCobrowseScrollTop}
              onRefresh={sendCobrowseRefresh}
              onDraw={sendCobrowseDraw}
              onClearDraw={sendCobrowseClearDraw}
              onFillField={sendCobrowseFill}
              onNavigateUrl={sendCobrowseNavigate}
              onStartScreenShare={
                call.status === 'idle'
                  ? () => {
                      setCobrowseFullscreen(false);
                      call.startScreenOnly();
                    }
                  : undefined
              }
              interactiveClick={cobrowseInteractive}
              onToggleInteractive={() => setCobrowseInteractive((v) => !v)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Panneau de contexte : briques ───────────────────────────────────────── */

function DrawerSection({
  icon,
  title,
  aside,
  children
}: {
  icon: IconName;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-mist-300/70 bg-white p-3.5 shadow-card">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <Icon name={icon} className="h-3.5 w-3.5 text-ink-400" />
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function DataRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-ink-500">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium text-ink-700">{children}</dd>
    </div>
  );
}
