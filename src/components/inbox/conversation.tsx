'use client';

/** Espace de travail de conversation haute performance : fil, actions intelligentes, Copilot RAG et tiroir contexte. */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { supabaseBrowser } from '@/lib/supabase/client';
import { BotOrb, TypingDots } from '@/components/widget/parts';
import { cn, formatDay, formatTime, timeAgo } from '@/lib/utils';
import { parseNavigationDetails, safeHref } from '@/lib/safe-url';
import { sanitizeHtml } from '@/lib/sanitize';
import { formatAgentPublicName, type CoBrowseElementSummary } from '@/lib/cobrowse';
import type { Agent, Attachment, Conversation, Message, Visitor } from '@/lib/types';
import { Avatar, DayDivider, StatusBadge } from './parts';
import { Composer, type ComposerHandle, type PendingAttachment } from './composer';
import { playAgentNotificationSound } from '@/lib/browser-notify';

interface TeamMember {
  id: string;
  full_name: string | null;
  role: string;
}

/** Convertit un texte brut en HTML sûr (échappement + sauts de ligne). */
function texteVersHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br/>');
}

/** Texte exploitable d'un HTML — sert à refuser un message vide (balises seules). */
function htmlEnTexte(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .trim();
}

export function ConversationView({ conversationId, agent }: { conversationId: string; agent: Agent }) {
  const supabase = supabaseBrowser();
  const [conv, setConv] = useState<Conversation | null>(null);
  const [visitor, setVisitor] = useState<Visitor | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [visitorTyping, setVisitorTyping] = useState(false);
  const [realtimeDown, setRealtimeDown] = useState(false);
  const [noteMode, setNoteMode] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDrawer, setShowDrawer] = useState(true);

  // Édition / suppression d'un message d'agent (répercutée en temps réel chez le visiteur).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);

  // Co-navigation en direct (DOM Co-browsing RGPD)
  const [cobrowseStatus, setCobrowseStatus] = useState<'idle' | 'requested' | 'active' | 'rejected'>('idle');
  const [cobrowseViewport, setCobrowseViewport] = useState<{
    url: string;
    title: string;
    scrollX: number;
    scrollY: number;
    viewportWidth: number;
    viewportHeight: number;
    docWidth: number;
    docHeight: number;
    elementsSummary?: CoBrowseElementSummary[];
  } | null>(null);
  const [cobrowseMode, setCobrowseMode] = useState<'dom' | 'iframe'>('dom');
  const [cobrowseLaser, setCobrowseLaser] = useState<{ x: number; y: number } | null>(null);
  const [cobrowseBusy, setCobrowseBusy] = useState(false);
  const [cobrowseScreenOpen, setCobrowseScreenOpen] = useState(true);
  const [cobrowseFullscreen, setCobrowseFullscreen] = useState(false);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const lastCursorSentRef = useRef<number>(0);

  // Copilot IA
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copilotText, setCopilotText] = useState('');
  const [copilotSources, setCopilotSources] = useState<{ id: string; title: string }[]>([]);

  // Brouillon « transformer en article »
  const [articleDraft, setArticleDraft] = useState<{
    title: string;
    category: string;
    tags: string;
    content: string;
  } | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const typingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);
  const composerRef = useRef<ComposerHandle>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/agent/conversations/${conversationId}`, { cache: 'no-store' });
    if (!res.ok) {
      setError('Conversation introuvable.');
      return;
    }
    const j = await res.json();
    setConv(j.conversation);
    setVisitor(j.visitor);
    if (Array.isArray(j.messages)) {
      setMessages((prev) => {
        if (prev.length > 0 && j.messages.length > prev.length) {
          const lastNew = j.messages[j.messages.length - 1];
          if (lastNew?.sender === 'visitor') {
            playAgentNotificationSound();
          }
        }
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
        return pendingTemps.length > 0 ? [...deduped, ...pendingTemps] : deduped;
      });
    }
    setFeedback(j.feedback ?? {});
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

  useEffect(() => {
    fetch('/api/agent/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setTeam(j.team ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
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
      ch.on('broadcast', { event: 'message:new' }, reloadFromServer)
        .on('broadcast', { event: 'note:new' }, reloadFromServer)
        .on('broadcast', { event: 'message:update' }, reloadFromServer)
        .on('broadcast', { event: 'message:delete' }, reloadFromServer)
        .on('broadcast', { event: 'conversation:update' }, reloadFromServer)
        .on('broadcast', { event: 'typing' }, ({ payload }: { payload: { from?: string; on?: boolean } }) => {
          if (payload?.from === 'visitor') setVisitorTyping(!!payload.on);
        })
        .on('broadcast', { event: 'cobrowse:accepted' }, () => {
          setCobrowseStatus('active');
          setShowDrawer(true);
          setCobrowseScreenOpen(true);
        })
        .on('broadcast', { event: 'cobrowse:rejected' }, () => {
          setCobrowseStatus('rejected');
        })
        .on('broadcast', { event: 'cobrowse:stop' }, () => {
          setCobrowseStatus('idle');
          setCobrowseViewport(null);
          setCobrowseLaser(null);
        })
        .on('broadcast', { event: 'cobrowse:viewport' }, ({ payload }: { payload: any }) => {
          if (payload) {
            setCobrowseViewport(payload);
          }
        })
        .subscribe((status) => {
          // Abonnement refusé ou perdu : le rechargement de secours passe à 4 s.
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setRealtimeDown(true);
          else if (status === 'SUBSCRIBED') setRealtimeDown(false);
        });

      internalCh = supabase.channel(`conv:internal:${conversationId}`, { config: { private: true } });
      internalCh
        .on('broadcast', { event: 'note:new' }, ({ payload }: { payload: Message }) => append(payload))
        .on('broadcast', { event: 'message:update' }, ({ payload }: { payload: Message }) => {
          if (!payload?.id) return;
          setMessages((ms) => ms.map((m) => (m.id === payload.id ? { ...m, ...payload } : m)));
        })
        .on('broadcast', { event: 'message:delete' }, ({ payload }: { payload: { id?: string } }) => {
          if (!payload?.id) return;
          setMessages((ms) => ms.filter((m) => m.id !== payload.id));
        })
        .subscribe();
    })();

    return () => {
      disposed = true;
      channelRef.current = null;
      if (reloadTimer) clearTimeout(reloadTimer);
      if (ch) supabase.removeChannel(ch);
      if (internalCh) supabase.removeChannel(internalCh);
    };
  }, [supabase, conversationId]);

  // Synchronisation de secours : allégée quand WebSocket est actif ou l'onglet en arrière-plan.
  useEffect(() => {
    const intervalMs = realtimeDown ? 4000 : 15000;
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      load();
    }, intervalMs);
    return () => clearInterval(id);
  }, [load, realtimeDown]);

  const visitorText = (messages || [])
    .filter((m) => m && m.sender === 'visitor')
    .map((m) => m.content || '')
    .join(' ');

  const visitorSentiment = useMemo(() => {
    if (!visitorText.trim()) return null;
    const lower = visitorText.toLowerCase();
    if (
      lower.includes('inadmissible') ||
      lower.includes('marre') ||
      lower.includes('arnaque') ||
      lower.includes('plainte') ||
      lower.includes('incompétent') ||
      lower.includes('remboursement') ||
      lower.includes('urgent') ||
      lower.includes('bloqué') ||
      lower.includes('panne') ||
      lower.includes('scandaleux') ||
      lower.includes('déçu')
    ) {
      return {
        label: 'Frustration / Urgence',
        icon: '😠',
        cls: 'bg-coral-50 text-coral-600 border-coral-300',
        advice: 'Adopter un ton empathique, s’excuser pour la gêne et apporter une solution concrète sans délai.'
      };
    }
    if (
      lower.includes('merci') ||
      lower.includes('parfait') ||
      lower.includes('super') ||
      lower.includes('génial') ||
      lower.includes('impeccable') ||
      lower.includes('résolu') ||
      lower.includes('top')
    ) {
      return {
        label: 'Satisfait',
        icon: '😊',
        cls: 'bg-lagoon-50 text-lagoon-700 border-lagoon-300',
        advice: 'Remercier chaleureusement et inviter à laisser une évaluation CSAT.'
      };
    }
    return {
      label: 'Neutre',
      icon: '😐',
      cls: 'bg-mist-200 text-ink-700 border-mist-300',
      advice: 'Répondre avec clarté et précision professionnelle.'
    };
  }, [visitorText]);

  async function doAction(action: string, agent_id?: string) {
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
  }

  function emitTyping(on: boolean) {
    fetch('/api/agent/typing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, on })
    }).catch(() => {});
  }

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

  async function send(payload: { contentHtml: string; attachments: PendingAttachment[] }) {
    if (sending || (!payload.contentHtml && payload.attachments.length === 0)) return;
    setSending(true);
    setError(null);
    const tempId = `tmp-${Date.now()}`;
    const optimistic: Message = {
      id: tempId,
      conversation_id: conversationId,
      sender: 'agent',
      agent_id: agent.id,
      agent_name: agent.full_name ?? agent.email,
      content: payload.contentHtml.replace(/<[^>]*>/g, ''),
      content_html: payload.contentHtml,
      internal_note: noteMode,
      created_at: new Date().toISOString(),
      attachments: []
    };
    setMessages((ms) => [...ms, optimistic]);

    const res = await fetch('/api/agent/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId,
        contentHtml: payload.contentHtml,
        internalNote: noteMode,
        attachments: payload.attachments
      })
    });
    if (!res.ok) {
      setMessages((ms) => ms.filter((m) => m.id !== tempId));
      setError('Le message n’a pas pu être envoyé.');
    } else {
      const j = await res.json();
      if (j.message?.id) {
        setMessages((ms) => {
          const withoutTemp = ms.filter((m) => m.id !== tempId);
          if (withoutTemp.some((m) => m.id === j.message.id)) {
            return withoutTemp.map((m) => (m.id === j.message.id ? j.message : m));
          }
          return [...withoutTemp, j.message];
        });
      }
      if (j.conversation) setConv(j.conversation);
    }
    setSending(false);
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

  // Copilot IA
  async function runCopilot() {
    setCopilotOpen(true);
    setCopilotBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/agent/conversations/${conversationId}/copilot`, { method: 'POST' });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? 'Suggestion indisponible.');
      setCopilotText(j.suggestion ?? '');
      setCopilotSources(j.sources ?? []);
    } catch (e) {
      setCopilotText('');
      setError(e instanceof Error ? e.message : 'Suggestion indisponible.');
      setCopilotOpen(false);
    } finally {
      setCopilotBusy(false);
    }
  }

  function insertCopilot() {
    setNoteMode(false);
    composerRef.current?.insertText(copilotText);
    composerRef.current?.focus();
    setCopilotOpen(false);
  }

  async function sendCopilotNow() {
    if (!copilotText.trim() || sending) return;
    setNoteMode(false);
    setCopilotOpen(false);
    const escaped = copilotText
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br/>');
    await send({ contentHtml: `<p>${escaped}</p>`, attachments: [] });
  }

  // Transformer en article
  function openArticleDraft(agentMessage: Message) {
    const idx = messages.findIndex((m) => m.id === agentMessage.id);
    let question = '';
    for (let i = idx - 1; i >= 0; i--) {
      if (messages[i].sender === 'visitor' && !messages[i].internal_note) {
        question = messages[i].content;
        break;
      }
    }
    setArticleDraft({
      title: question.slice(0, 120) || 'Nouvel article',
      category: '',
      tags: '',
      content: agentMessage.content
    });
  }

  async function saveArticleDraft() {
    if (!articleDraft) return;
    setSending(true);
    setError(null);
    const res = await fetch('/api/agent/articles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: articleDraft.title,
        content: articleDraft.content,
        category: articleDraft.category,
        tags: articleDraft.tags.split(',').map((t) => t.trim()).filter(Boolean)
      })
    });
    const j = await res.json().catch(() => ({}));
    setSending(false);
    if (res.ok) {
      setArticleDraft(null);
      setError(j.indexError ? 'Article créé (indexation à refaire plus tard).' : null);
    } else {
      setError(j.error ?? 'L’article n’a pas pu être créé.');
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
        alert('Données personnelles du visiteur anonymisées avec succès.');
        load();
      } else {
        alert('Erreur lors de la purge RGPD.');
      }
    } catch {
      alert('Erreur de communication.');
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
        {/* En-tête de commande compact (1 seule ligne, sans écrasement) */}
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-mist-300/80 bg-white px-3.5 py-2 md:px-5 shadow-sm">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Link
              href="/inbox"
              aria-label="Retour"
              className="-ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-ink-500 transition hover:bg-mist md:hidden"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </Link>

            <Avatar name={visitor?.display_name ?? 'Visiteur'} size={32} className="shrink-0" />

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate font-display text-sm font-bold text-ink">
                  {visitor?.display_name ?? 'Visiteur anonyme'}
                </span>
                <span className="shrink-0">
                  <StatusBadge status={conv.status} />
                </span>

                {visitorSentiment && (
                  <span
                    className={cn(
                      'hidden xl:inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border',
                      visitorSentiment.cls
                    )}
                    title={`Sentiment client estimé par l'IA : ${visitorSentiment.label}`}
                  >
                    <span>{visitorSentiment.icon}</span>
                    <span>{visitorSentiment.label}</span>
                  </span>
                )}

                {csatScore && (
                  <span
                    title={`Satisfaction client : ${csatScore}/5`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sun-100 px-2 py-0.5 text-[10.5px] font-bold text-sun-700 border border-sun-300"
                  >
                    <span>⭐</span>
                    <span>{csatScore}/5</span>
                  </span>
                )}
              </div>

              <p className="truncate text-[11px] text-ink-400">
                {assignedName ? `Assignée à ${assignedName}` : canTake ? 'Non assignée' : 'En cours'}
                {conv.escalated_at ? ` · escaladée ${timeAgo(conv.escalated_at)}` : ''}
              </p>
            </div>
          </div>

          {/* Cluster d'actions rapides compact */}
          <div className="flex shrink-0 items-center gap-1.5">
            {detectedPhone && (
              <a
                href={`tel:${detectedPhone.replace(/[\s.-]/g, '')}`}
                title={`Lancer un appel Quicktalk vers ${detectedPhone}`}
                className="hidden lg:flex items-center gap-1 rounded-lg border border-lagoon-300 bg-lagoon-50 px-2.5 py-1.5 text-xs font-semibold text-lagoon-700 transition hover:bg-lagoon-100"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
                <span>{detectedPhone}</span>
              </a>
            )}

            {canTake && (
              <button
                onClick={() => doAction('take')}
                className="flex items-center gap-1 rounded-lg bg-lagoon-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-lagoon-500"
              >
                <span>⚡</span>
                <span>Prendre</span>
              </button>
            )}

            {!resolved ? (
              <>
                <select
                  value=""
                  onChange={(e) => e.target.value && doAction('assign', e.target.value)}
                  className="max-w-[115px] truncate rounded-lg border border-mist-300 bg-white px-2 py-1.5 text-xs text-ink-600 outline-none hover:border-lagoon-400 transition"
                  title="Assigner à un conseiller"
                >
                  <option value="">Assigner…</option>
                  {team.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name ?? t.id}
                    </option>
                  ))}
                </select>

                <button
                  onClick={() => doAction('resolve')}
                  className="flex items-center gap-1 rounded-lg border border-mist-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-lagoon-300 hover:text-lagoon-700 hover:bg-lagoon-50/50"
                >
                  <span>✓</span>
                  <span>Résoudre</span>
                </button>
              </>
            ) : (
              <button
                onClick={() => doAction('reopen')}
                className="rounded-lg border border-mist-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-lagoon-300"
              >
                Rouvrir
              </button>
            )}

            <button
              type="button"
              disabled={cobrowseBusy}
              onClick={async () => {
                if (cobrowseStatus === 'active') {
                  setCobrowseBusy(true);
                  try {
                    await fetch('/api/agent/cobrowse', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ conversationId, action: 'stop' })
                    });
                    setCobrowseStatus('idle');
                    setCobrowseViewport(null);
                  } catch {}
                  setCobrowseBusy(false);
                } else if (cobrowseStatus === 'idle' || cobrowseStatus === 'rejected') {
                  setCobrowseBusy(true);
                  try {
                    await fetch('/api/agent/cobrowse', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ conversationId, action: 'request' })
                    });
                    setCobrowseStatus('requested');
                  } catch {}
                  setCobrowseBusy(false);
                }
              }}
              className={cn(
                'flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-50',
                cobrowseStatus === 'active'
                  ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700 hover:bg-lagoon-100'
                  : cobrowseStatus === 'requested'
                  ? 'border-sun-500 bg-sun-50 text-sun-700 animate-pulse'
                  : 'border-lagoon-300 bg-lagoon-50 text-lagoon-700 hover:bg-lagoon-100 hover:border-lagoon-400'
              )}
              title="Lancer une assistance en direct avec co-navigation (RGPD compliant)"
            >
              <span>🖥️</span>
              <span className="hidden sm:inline">
                {cobrowseStatus === 'active'
                  ? 'Co-écran actif'
                  : cobrowseStatus === 'requested'
                  ? 'Attente…'
                  : 'Co-écran'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowDrawer(!showDrawer)}
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg border transition',
                showDrawer
                  ? 'border-lagoon-300 bg-lagoon-50 text-lagoon-700'
                  : 'border-mist-300 bg-white text-ink-400 hover:text-ink'
              )}
              title="Afficher/Masquer le contexte client"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 16v-4" />
                <path d="M12 8h.01" />
              </svg>
            </button>
          </div>
        </header>

        {/* Bannière Co-navigation active */}
        {cobrowseStatus === 'active' && (
          <div className="shrink-0 border-b border-lagoon-300 bg-lagoon-50/90 px-4 py-1.5 flex items-center justify-between text-xs text-ink-900">
            <div className="flex items-center gap-2 min-w-0">
              <span className="h-2 w-2 shrink-0 rounded-full bg-lagoon-500 animate-pulse" />
              <span className="font-bold truncate">Assistance interactive active</span>
              {cobrowseViewport?.url && (
                <span className="text-[11px] font-mono text-lagoon-700 truncate max-w-xs hidden sm:inline">
                  ({cobrowseViewport.url})
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowDrawer(true);
                  setCobrowseScreenOpen((v) => !v);
                }}
                className="font-medium text-lagoon-700 underline hover:text-ink"
              >
                {cobrowseScreenOpen ? 'Réduire' : 'Agrandir'}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await fetch('/api/agent/cobrowse', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ conversationId, action: 'stop' })
                    });
                    setCobrowseStatus('idle');
                    setCobrowseViewport(null);
                  } catch {}
                }}
                className="rounded-md bg-coral-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-coral-500 transition"
              >
                Terminer
              </button>
            </div>
          </div>
        )}

        {/* Résumé automatique de prise en charge */}
        {conv.summary && (
          <div className="shrink-0 flex items-start gap-2 border-b border-aurora-300/60 bg-gradient-to-r from-aurora-100/50 to-white px-4 py-2">
            <span className="text-xs mt-0.5">✨</span>
            <p className="text-xs leading-snug text-ink-700 line-clamp-2">
              <span className="font-bold text-lagoon-700 mr-1.5">Résumé IA :</span>
              {conv.summary}
            </p>
          </div>
        )}

        {/* Fil de discussion (espace maximal garanti) */}
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3 md:px-5 space-y-2">
          {messages.map((m, i) => {
            if (!m) return null;
            const prev = messages[i - 1];
            const prevDay = prev?.created_at ? formatDay(prev.created_at) : '';
            const curDay = m.created_at ? formatDay(m.created_at) : '';
            const newDay = !prev || (Boolean(curDay) && prevDay !== curDay);
            return (
              <div key={m.id} className="animate-msg-in">
                {newDay && m.created_at && <DayDivider iso={m.created_at} />}
                <MessageRow
                  m={m}
                  feedback={feedback?.[m.id]}
                  onMakeArticle={openArticleDraft}
                  canManage={m.sender === 'agent' && (m.agent_id === agent.id || agent.role === 'admin')}
                  editing={editingId === m.id}
                  editDraft={editDraft}
                  onChangeDraft={setEditDraft}
                  onStartEdit={startEdit}
                  onCancelEdit={cancelEdit}
                  onSaveEdit={saveEdit}
                  onDelete={deleteMessage}
                  busy={busyMessageId === m.id}
                />
              </div>
            );
          })}

          {messages.length === 0 && (
            <p className="py-12 text-center text-xs text-ink-400">Aucun message pour le moment.</p>
          )}

          {visitorTyping && (
            <div className="flex items-center gap-2 pt-2 text-xs text-ink-500">
              <TypingDots accent="#0B7A6E" />
              <span className="italic">Le visiteur est en train d’écrire…</span>
            </div>
          )}
        </div>

        {/* Panneau de suggestion Copilot IA (affiché uniquement lorsqu'il est ouvert) */}
        {!resolved && copilotOpen && (
          <div className="shrink-0 border-t border-aurora-300/80 bg-aurora-100/30 px-3.5 py-2.5 animate-slide-up">
            <div className="rounded-xl border border-aurora-300/80 bg-white p-3 shadow-glow-sm">
              <div className="mb-1.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs">✨</span>
                  <span className="font-display text-[11px] font-bold uppercase tracking-wider text-lagoon-700">
                    Suggestion Copilot IA (RAG Hybride)
                  </span>
                </div>
                <button
                  onClick={() => setCopilotOpen(false)}
                  className="rounded-md px-1.5 py-0.5 text-[11px] text-ink-400 hover:bg-mist hover:text-ink"
                >
                  ✕ Fermer
                </button>
              </div>

              {copilotBusy ? (
                <div className="flex items-center gap-2 py-2 text-xs text-ink-500">
                  <TypingDots accent="#0B7A6E" />
                  <span>Analyse de la conversation et des articles…</span>
                </div>
              ) : (
                <>
                  <p className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg bg-mist-50 p-2.5 text-xs leading-relaxed text-ink-800 border border-mist-200">
                    {copilotText}
                  </p>

                  {copilotSources.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10.5px] text-ink-500">
                      <span className="font-semibold uppercase text-ink-400">Sources :</span>
                      {copilotSources.map((s) => (
                        <span
                          key={s.id}
                          className="inline-flex items-center gap-1 rounded border border-mist-300 bg-white px-1.5 py-0.5 text-[10.5px] text-ink-700 font-medium"
                        >
                          📖 {s.title}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={insertCopilot}
                      disabled={!copilotText}
                      className="rounded-lg bg-lagoon-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-lagoon-500 disabled:opacity-40"
                    >
                      Insérer dans l&apos;éditeur &rarr;
                    </button>
                    <button
                      onClick={sendCopilotNow}
                      disabled={!copilotText || sending}
                      className="rounded-lg border border-lagoon-300 bg-lagoon-50 px-2.5 py-1.5 text-xs font-semibold text-lagoon-700 transition hover:bg-lagoon-100 disabled:opacity-40"
                    >
                      ⚡ Envoyer direct
                    </button>
                    <button
                      onClick={runCopilot}
                      className="rounded-lg border border-mist-300 bg-white px-2.5 py-1.5 text-xs font-medium text-ink-600 transition hover:bg-mist"
                    >
                      Régénérer
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Composeur de message compact & unifié */}
        <div
          className={cn(
            'shrink-0 border-t px-3.5 py-2 transition-colors',
            noteMode ? 'border-sun-300 bg-sun-50/70' : 'border-mist-300 bg-white'
          )}
        >
          {resolved ? (
            <div className="flex items-center justify-center gap-3 py-1.5 text-xs text-ink-500">
              <span>Conversation résolue.</span>
              <button
                onClick={() => doAction('reopen')}
                className="font-semibold text-lagoon-600 hover:underline"
              >
                Rouvrir pour répondre
              </button>
            </div>
          ) : (
            <>
              {error && <p className="mb-1 text-xs text-coral-600 font-medium">{error}</p>}
              <Composer
                ref={composerRef}
                conversationId={conversationId}
                visitorName={visitor?.display_name ?? 'Visiteur'}
                agentName={agent.full_name ?? ''}
                noteMode={noteMode}
                onToggleNoteMode={setNoteMode}
                onRunCopilot={runCopilot}
                copilotBusy={copilotBusy}
                sending={sending}
                onSubmit={send}
                onTyping={onTyping}
              />
            </>
          )}
        </div>
      </section>

      {/* ── Tiroir Latéral Droit : Contexte Client & Intelligence Haute Définition (Slide-over Mobile & Desktop) ────────────── */}
      {showDrawer && (
        <>
          {/* Backdrop mobile & tablette */}
          <div
            className="fixed inset-0 z-40 bg-ink-950/40 backdrop-blur-xs xl:hidden"
            onClick={() => setShowDrawer(false)}
            aria-hidden
          />
          <aside
            className={cn(
              'fixed inset-y-0 right-0 z-50 flex flex-col border-l border-mist-300 bg-white p-3.5 shadow-2xl xl:static xl:shadow-none xl:z-auto xl:bg-mist-50/50 overflow-y-auto space-y-3 transition-all duration-200 animate-slide-left',
              cobrowseStatus === 'active' && cobrowseScreenOpen
                ? 'w-[440px] max-w-[95vw]'
                : 'w-[265px] max-w-[85vw]'
            )}
          >
            {/* Header du panneau */}
            <div className="flex items-center justify-between pb-2 border-b border-mist-200">
              <div className="flex items-center gap-2">
                <span className="font-display text-xs font-bold uppercase tracking-wider text-ink-700">
                  Profil Visiteur
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-lagoon-50 px-2 py-0.5 text-[10px] font-bold text-lagoon-700 border border-lagoon-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-lagoon-500 animate-pulse" />
                  En direct
                </span>
              </div>
              <button
                onClick={() => setShowDrawer(false)}
                className="text-ink-400 hover:text-ink text-xs p-1 rounded-lg hover:bg-mist transition"
                title="Fermer le panneau"
              >
                ✕
              </button>
            </div>

            {/* Carte 1 : Identité Principale (compacte horizontale) */}
            <div className="rounded-xl border border-mist-300/80 bg-white p-3 shadow-sm">
              <div className="flex items-center gap-2.5">
                <Avatar name={visitor?.display_name ?? 'Visiteur'} size={36} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <h4 className="font-display text-xs font-bold text-ink truncate">
                    {visitor?.display_name ?? 'Visiteur anonyme'}
                  </h4>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <StatusBadge status={conv.status} />
                  </div>
                </div>
              </div>

              {detectedPhone && (
                <div className="mt-2.5 pt-2.5 border-t border-mist-100">
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-ink-400 font-medium">Téléphone</span>
                    <span className="font-mono text-xs font-bold text-ink">{detectedPhone}</span>
                  </div>
                  <a
                    href={`tel:${detectedPhone.replace(/[\s.-]/g, '')}`}
                    className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-lagoon-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-lagoon-500"
                  >
                    <span>📞 Appeler via Quicktalk</span>
                  </a>
                </div>
              )}
            </div>

            {/* Carte Co-navigation / Écran Visiteur en Direct */}
            {cobrowseStatus === 'active' && (
              <div className="rounded-2xl border-2 border-lagoon-500 bg-white p-4 shadow-panel space-y-3 animate-fade-in">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
                    <span className="h-2 w-2 rounded-full bg-lagoon-500 animate-pulse" />
                    <span>Écran visiteur en direct</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-bold text-lagoon-700 bg-lagoon-50 px-2 py-0.5 rounded-full border border-lagoon-200">
                      RGPD actif
                    </span>
                    <button
                      type="button"
                      onClick={() => setCobrowseFullscreen(true)}
                      className="flex items-center gap-1 text-[11px] font-semibold text-lagoon-700 hover:text-lagoon-700 bg-lagoon-50 hover:bg-lagoon-100 border border-lagoon-200 rounded-lg px-2 py-0.5 transition"
                      title="Ouvrir en plein écran haute définition"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                      </svg>
                      <span>Plein écran</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCobrowseScreenOpen((v) => !v)}
                      className="text-[11px] font-semibold text-ink-500 hover:text-ink px-1"
                      title={cobrowseScreenOpen ? 'Réduire la vue' : 'Agrandir la vue'}
                    >
                      {cobrowseScreenOpen ? '▲' : '▼'}
                    </button>
                  </div>
                </div>

                {cobrowseScreenOpen && (
                  <div className="rounded-xl border border-mist-200 bg-mist-50 p-2.5 text-xs space-y-2.5">
                    {/* Détails de la page visitée, mode de rendu et position de défilement */}
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-ink-600 pb-1.5 border-b border-mist-200">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="shrink-0 text-xs">🌐</span>
                        <span className="font-semibold truncate max-w-[160px]" title={cobrowseViewport?.title || 'Page du visiteur'}>
                          {cobrowseViewport?.title || 'Page du visiteur'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setCobrowseMode((m) => (m === 'dom' ? 'iframe' : 'dom'))}
                          className={cn(
                            'rounded px-1.5 py-0.5 text-[10px] font-bold border transition',
                            cobrowseMode === 'dom'
                              ? 'bg-lagoon-50 text-lagoon-700 border-lagoon-300'
                              : 'bg-white text-ink-600 border-mist-300 hover:bg-mist-100'
                          )}
                          title="Basculer entre le miroir DOM RGPD (sans X-Frame-Options) et l'aperçu Web"
                        >
                          {cobrowseMode === 'dom' ? '🧬 DOM RGPD' : '🌐 Aperçu Web'}
                        </button>
                        <span className="shrink-0 font-mono text-[10px] text-lagoon-700 font-semibold bg-white px-1.5 py-0.5 rounded border border-mist-200">
                          {cobrowseViewport?.scrollY ?? 0}px
                        </span>
                      </div>
                    </div>

                    {/* Canevas interactif haute fidélité avec vue sur la page du client */}
                    <div
                      onClick={async (e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const x = ((e.clientX - rect.left) / rect.width) * 100;
                        const y = ((e.clientY - rect.top) / rect.height) * 100;
                        setCobrowseLaser({ x, y });

                        // 1. Broadcast instantané via WebSocket pour affichage immédiat chez le client
                        if (channelRef.current) {
                          try {
                            channelRef.current.send({
                              type: 'broadcast',
                              event: 'cobrowse:click',
                              payload: {
                                agent_name: formatAgentPublicName(agent.full_name),
                                x,
                                y
                              }
                            });
                          } catch {}
                        }

                        // 2. Persistance & relais backend
                        try {
                          await fetch('/api/agent/cobrowse', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              conversationId,
                              action: 'click',
                              x,
                              y
                            })
                          });
                        } catch {}
                      }}
                      onMouseMove={async (e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const x = ((e.clientX - rect.left) / rect.width) * 100;
                        const y = ((e.clientY - rect.top) / rect.height) * 100;
                        setCobrowseLaser({ x, y });

                        const now = Date.now();
                        if (now - lastCursorSentRef.current < 40) return;
                        lastCursorSentRef.current = now;

                        // 1. Broadcast direct via WebSocket pour fluidité 60fps sans lag
                        if (channelRef.current) {
                          try {
                            channelRef.current.send({
                              type: 'broadcast',
                              event: 'cobrowse:cursor',
                              payload: {
                                agent_name: formatAgentPublicName(agent.full_name),
                                x,
                                y
                              }
                            });
                          } catch {}
                        }

                        // 2. Relais HTTP throttlé
                        try {
                          fetch('/api/agent/cobrowse', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              conversationId,
                              action: 'cursor',
                              x,
                              y
                            })
                          }).catch(() => {});
                        } catch {}
                      }}
                      className="group relative h-64 w-full cursor-crosshair overflow-hidden rounded-xl border border-mist-300 bg-white shadow-inner"
                      title="Cliquez ou survolez pour guider la souris et pointer un élément chez le visiteur"
                    >
                      {cobrowseMode === 'dom' && cobrowseViewport?.elementsSummary && cobrowseViewport.elementsSummary.length > 0 ? (
                        <DomWireframeMirror
                          elements={cobrowseViewport.elementsSummary}
                          viewportWidth={cobrowseViewport.viewportWidth}
                          viewportHeight={cobrowseViewport.viewportHeight}
                        />
                      ) : (cobrowseViewport?.url || conv.source_url) ? (
                        <div className="absolute inset-0 pointer-events-none select-none overflow-hidden">
                          <div
                            style={{
                              transform: `translate(${-Math.round((cobrowseViewport?.scrollX ?? 0) * 0.5)}px, ${-Math.round((cobrowseViewport?.scrollY ?? 0) * 0.5)}px)`
                            }}
                            className="w-full h-full transition-transform duration-150"
                          >
                            <iframe
                              src={safeHref(cobrowseViewport?.url || conv.source_url)}
                              title="Aperçu écran visiteur"
                              sandbox="allow-scripts"
                              referrerPolicy="no-referrer"
                              className="w-[200%] h-[400%] origin-top-left scale-50 border-0 pointer-events-none"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-mist-50/80">
                          <span className="text-2xl mb-1">🖥️</span>
                          <p className="font-semibold text-ink-700 text-xs">En attente de transmission de l&apos;écran…</p>
                        </div>
                      )}

                      {/* Couche d'interaction et de guidage */}
                      <div className="absolute inset-0 bg-transparent" />

                      {/* Indicateur laser projeté */}
                      {cobrowseLaser && (
                        <div
                          style={{
                            left: `${cobrowseLaser.x}%`,
                            top: `${cobrowseLaser.y}%`
                          }}
                          className="absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-coral-500 shadow-glow pointer-events-none transition-transform ring-4 ring-coral-300/60"
                        />
                      )}

                      {/* Badge flottant d'instruction */}
                      <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between rounded-lg bg-ink-950/80 px-2 py-1 text-[10px] text-white backdrop-blur-xs pointer-events-none">
                        <span>🎯 Cliquez ou survolez pour pointer chez le client</span>
                        <span className="font-semibold text-lagoon-300">Direct</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-0.5">
                      <p className="text-[10px] text-ink-400 leading-tight">
                        🔒 Données bancaires et champs mots de passe masqués (RGPD).
                      </p>
                      {cobrowseViewport?.url && (
                        <a
                          href={safeHref(cobrowseViewport.url)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[10.5px] font-semibold text-lagoon-700 hover:underline flex items-center gap-1"
                        >
                          <span>Ouvrir l&apos;URL</span>
                          <span>↗</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Carte 2 : Navigation & Contexte en direct */}
            <div className="rounded-2xl border border-mist-300/80 bg-white p-4 shadow-panel space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <span>🧭</span>
                <span>Navigation en direct</span>
              </div>

              {conv.source_url ? (() => {
                const nav = parseNavigationDetails(`🧭 Page consultée : ${conv.source_url}`);
                return (
                  <div className="rounded-xl border border-lagoon-200 bg-lagoon-50/70 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-lagoon-700">
                        Page en cours de visite
                      </span>
                      {nav && (
                        <span className="rounded bg-white px-1.5 py-0.5 text-[9.5px] font-mono text-ink-600 border border-lagoon-200">
                          {nav.hostname}
                        </span>
                      )}
                    </div>

                    <a
                      href={safeHref(conv.source_url)}
                      target="_blank"
                      rel="noreferrer"
                      title={`Ouvrir dans un nouvel onglet :\n${conv.source_url}`}
                      className="group block rounded-lg bg-white p-2 border border-lagoon-200/80 hover:border-lagoon-400 hover:shadow-sm transition"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-mono font-semibold text-lagoon-700 break-all group-hover:underline">
                          {nav ? nav.pathname || '/' : conv.source_url}
                        </span>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-lagoon-600">
                          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3" />
                        </svg>
                      </div>
                      {nav?.search && (
                        <div className="mt-1 text-[10.5px] font-mono text-sun-600 break-all">
                          {nav.search}
                        </div>
                      )}
                    </a>

                    <div className="text-[10px] font-mono text-ink-400 truncate">
                      {conv.source_url}
                    </div>
                  </div>
                );
              })() : (
                <p className="text-xs text-ink-400 italic">Aucune page source enregistrée.</p>
              )}

              <div className="grid grid-cols-2 gap-2 text-xs pt-1">
                {visitor && (
                  <>
                    <div className="rounded-xl bg-mist-50 p-2 border border-mist-200">
                      <span className="block text-[10px] text-ink-400 font-medium">1ère visite</span>
                      <span className="font-semibold text-ink-800">
                        {visitor.first_seen_at && !isNaN(new Date(visitor.first_seen_at).getTime())
                          ? new Date(visitor.first_seen_at).toLocaleDateString('fr-FR')
                          : 'Récemment'}
                      </span>
                    </div>
                    <div className="rounded-xl bg-mist-50 p-2 border border-mist-200">
                      <span className="block text-[10px] text-ink-400 font-medium">Dernier passage</span>
                      <span className="font-semibold text-ink-800">
                        {visitor.last_seen_at ? timeAgo(visitor.last_seen_at) : 'En cours'}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {conv.escalated_at && (
                <div className="rounded-xl bg-aurora-100/60 p-2 border border-aurora-300 text-xs">
                  <span className="block text-[10px] text-lagoon-700 font-bold uppercase">Escalade vers agent</span>
                  <span className="font-semibold text-ink-800">{timeAgo(conv.escalated_at)}</span>
                </div>
              )}
            </div>

            {/* Coordonnées déclarées dans le pré-chat (colonnes dédiées, migration 0017) */}
            {visitor && (visitor.subject || visitor.email || visitor.phone || visitor.company) && (
              <div className="rounded-2xl border border-mist-300/80 bg-white p-4 shadow-panel space-y-2.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <span>👤</span>
                  <span>Coordonnées du visiteur</span>
                </div>
                <div className="space-y-1.5 text-xs">
                  {visitor.subject && (
                    <div className="rounded-xl bg-mist-50 p-2 border border-mist-200">
                      <span className="block text-[10px] text-ink-400 font-medium">Objet de la demande</span>
                      <span className="font-semibold text-ink-800">{visitor.subject}</span>
                    </div>
                  )}
                  {visitor.email && (
                    <div className="flex items-center justify-between gap-2 py-1 border-b border-mist-100">
                      <span className="text-ink-400">E-mail</span>
                      <a href={`mailto:${visitor.email}`} className="font-medium text-lagoon-700 hover:underline truncate">
                        {visitor.email}
                      </a>
                    </div>
                  )}
                  {visitor.phone && (
                    <div className="flex items-center justify-between gap-2 py-1 border-b border-mist-100">
                      <span className="text-ink-400">Téléphone</span>
                      <a
                        href={`tel:${visitor.phone.replace(/[\s.-]/g, '')}`}
                        className="font-mono font-medium text-lagoon-700 hover:underline"
                      >
                        {visitor.phone}
                      </a>
                    </div>
                  )}
                  {visitor.company && (
                    <div className="flex items-center justify-between gap-2 py-1">
                      <span className="text-ink-400">Société</span>
                      <span className="font-medium text-ink-700">{visitor.company}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Carte 3 : Environnement Technique */}
            <div className="rounded-2xl border border-mist-300/80 bg-white p-4 shadow-panel space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <span>💻</span>
                <span>Environnement technique</span>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between py-1 border-b border-mist-100">
                  <span className="text-ink-400">Système</span>
                  <span className="font-mono font-medium text-ink-700">{conv.os ?? 'Non spécifié'}</span>
                </div>
                <div className="flex items-center justify-between py-1 border-b border-mist-100">
                  <span className="text-ink-400">Navigateur</span>
                  <span className="font-mono font-medium text-ink-700">{conv.browser ?? 'Web'}</span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <span className="text-ink-400">Appareil</span>
                  <span className="font-mono font-medium text-ink-700">{conv.device_type ?? 'Ordinateur'}</span>
                </div>
              </div>
            </div>

            {/* Carte 4 : Analyse de Sentiment Client & Frustration (IA) */}
            {visitorSentiment && (
              <div className="rounded-2xl border border-mist-300/80 bg-white p-4 shadow-panel space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-ink flex items-center gap-1.5">
                    <span>🎭</span>
                    <span>Sentiment Client (IA)</span>
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10.5px] font-bold border flex items-center gap-1',
                      visitorSentiment.cls
                    )}
                  >
                    <span>{visitorSentiment.icon}</span>
                    <span>{visitorSentiment.label}</span>
                  </span>
                </div>
                <div className="rounded-xl border border-mist-200 bg-mist-50/70 p-2.5 text-[11px] leading-relaxed text-ink-700 space-y-1">
                  <span className="font-bold text-lagoon-700 block">💡 Posture Conseillée :</span>
                  <p className="italic">{visitorSentiment.advice}</p>
                </div>
              </div>
            )}

            {/* Carte 5 : Conformité & RGPD (réservée aux administrateurs) */}
            {agent.role === 'admin' && visitor?.display_name && (
              <div className="rounded-2xl border border-mist-300/80 bg-white p-4 shadow-panel">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-ink">Sécurité & RGPD</span>
                  <span className="text-[10px] text-ink-400">Droit à l&apos;oubli</span>
                </div>
                <button
                  onClick={handlePurgeRgpd}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-coral-300 bg-coral-50/70 px-3 py-2 text-xs font-semibold text-coral-600 shadow-sm transition hover:bg-coral-100"
                  title="Anonymise ou supprime les données nominatives du visiteur"
                >
                  <span>🔒</span>
                  <span>Purger les données (RGPD)</span>
                </button>
              </div>
            )}
          </aside>
        </>
      )}

      {/* Modale : transformer une réponse en article */}
      {articleDraft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="article-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setArticleDraft(null);
          }}
        >
          <div className="w-full max-w-lg animate-slide-up rounded-2xl bg-white p-6 shadow-panel">
            <h3 id="article-modal-title" className="font-display text-base font-bold text-ink">
              Créer un article de connaissances
            </h3>
            <p className="mt-1 text-xs text-ink-500">
              Cet article sera automatiquement indexé et utilisé par le bot pour répondre instantanément aux questions similaires.
            </p>

            <div className="mt-4 space-y-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-600">Titre de l&apos;article</span>
                <input
                  className="w-full rounded-xl border border-mist-300 px-3.5 py-2.5 text-xs outline-none focus:border-lagoon-400"
                  value={articleDraft.title}
                  onChange={(e) => setArticleDraft({ ...articleDraft, title: e.target.value })}
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-ink-600">Catégorie</span>
                  <input
                    className="w-full rounded-xl border border-mist-300 px-3.5 py-2.5 text-xs outline-none focus:border-lagoon-400"
                    value={articleDraft.category}
                    onChange={(e) => setArticleDraft({ ...articleDraft, category: e.target.value })}
                    placeholder="Ex. Facturation"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-ink-600">Tags contextuels</span>
                  <input
                    className="w-full rounded-xl border border-mist-300 px-3.5 py-2.5 text-xs outline-none focus:border-lagoon-400"
                    value={articleDraft.tags}
                    onChange={(e) => setArticleDraft({ ...articleDraft, tags: e.target.value })}
                    placeholder="windows, safari"
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-600">Contenu de la solution</span>
                <textarea
                  rows={6}
                  className="w-full resize-y rounded-xl border border-mist-300 px-3.5 py-2.5 text-xs leading-relaxed outline-none focus:border-lagoon-400 font-sans"
                  value={articleDraft.content}
                  onChange={(e) => setArticleDraft({ ...articleDraft, content: e.target.value })}
                />
              </label>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-mist-300/60 pt-4">
              <button
                onClick={() => setArticleDraft(null)}
                className="rounded-xl border border-mist-300 px-4 py-2 text-xs font-semibold text-ink-600 hover:bg-mist"
              >
                Annuler
              </button>
              <button
                onClick={saveArticleDraft}
                disabled={sending || !articleDraft.title.trim() || !articleDraft.content.trim()}
                className="rounded-xl bg-lagoon-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-lagoon-500 disabled:opacity-40 shadow-glow-sm"
              >
                {sending ? 'Indexation en cours…' : 'Enregistrer dans la base de connaissances'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modale plein écran haute définition de co-navigation */}
      {cobrowseFullscreen && cobrowseStatus === 'active' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cobrowse-fullscreen-title"
          className="fixed inset-0 z-50 flex flex-col bg-ink-950/90 backdrop-blur-md p-4 sm:p-6 animate-fade-in"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setCobrowseFullscreen(false);
          }}
        >
          {/* Header de la modale plein écran */}
          <div className="flex items-center justify-between pb-3 border-b border-white/10 text-white shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-lagoon-400 animate-pulse" />
                <h3 id="cobrowse-fullscreen-title" className="font-display text-sm font-bold text-white tracking-wide">
                  Co-navigation en direct (Plein écran)
                </h3>
              </div>
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-lagoon-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-lagoon-300 border border-lagoon-500/30">
                🔒 RGPD actif (champs sensibles masqués)
              </span>
              {(cobrowseViewport?.title || conv.source_url) && (
                <span className="hidden md:block truncate max-w-sm text-xs text-white/70 font-mono">
                  {cobrowseViewport?.title || cobrowseViewport?.url || conv.source_url}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setCobrowseMode((m) => (m === 'dom' ? 'iframe' : 'dom'))}
                className={cn(
                  'rounded-xl px-3 py-1.5 text-xs font-semibold border transition',
                  cobrowseMode === 'dom'
                    ? 'bg-lagoon-500/20 text-lagoon-200 border-lagoon-400/40'
                    : 'bg-white/10 text-white border-white/20 hover:bg-white/20'
                )}
              >
                {cobrowseMode === 'dom' ? '🧬 Miroir DOM RGPD' : '🌐 Aperçu Web'}
              </button>
              {cobrowseViewport?.scrollY !== undefined && (
                <span className="rounded-lg bg-white/10 px-2.5 py-1 text-xs font-mono text-lagoon-300 border border-white/10">
                  Défilement : {cobrowseViewport.scrollY}px
                </span>
              )}
              {cobrowseViewport?.url && (
                <a
                  href={safeHref(cobrowseViewport.url)}
                  target="_blank"
                  rel="noreferrer"
                  className="hidden sm:flex items-center gap-1 rounded-xl bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-semibold text-white transition"
                >
                  <span>Ouvrir l&apos;URL</span>
                  <span>↗</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => setCobrowseFullscreen(false)}
                className="flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 px-3 py-1.5 text-xs font-semibold text-white transition"
                title="Quitter le plein écran (Échap)"
              >
                <span>✕</span>
                <span>Réduire</span>
              </button>
            </div>
          </div>

          {/* Corps plein écran interactif */}
          <div className="relative flex-1 mt-3 w-full rounded-2xl overflow-hidden border border-white/15 bg-white shadow-2xl flex flex-col">
            <div
              onClick={async (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = ((e.clientX - rect.left) / rect.width) * 100;
                const y = ((e.clientY - rect.top) / rect.height) * 100;
                setCobrowseLaser({ x, y });

                // 1. WebSocket direct
                if (channelRef.current) {
                  try {
                    channelRef.current.send({
                      type: 'broadcast',
                      event: 'cobrowse:click',
                      payload: {
                        agent_name: formatAgentPublicName(agent.full_name),
                        x,
                        y
                      }
                    });
                  } catch {}
                }

                // 2. Relais HTTP
                try {
                  await fetch('/api/agent/cobrowse', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      conversationId,
                      action: 'click',
                      x,
                      y
                    })
                  });
                } catch {}
              }}
              onMouseMove={async (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const x = ((e.clientX - rect.left) / rect.width) * 100;
                const y = ((e.clientY - rect.top) / rect.height) * 100;
                setCobrowseLaser({ x, y });

                const now = Date.now();
                if (now - lastCursorSentRef.current < 40) return;
                lastCursorSentRef.current = now;

                if (channelRef.current) {
                  try {
                    channelRef.current.send({
                      type: 'broadcast',
                      event: 'cobrowse:cursor',
                      payload: {
                        agent_name: formatAgentPublicName(agent.full_name),
                        x,
                        y
                      }
                    });
                  } catch {}
                }

                try {
                  fetch('/api/agent/cobrowse', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      conversationId,
                      action: 'cursor',
                      x,
                      y
                    })
                  }).catch(() => {});
                } catch {}
              }}
              className="relative w-full h-full cursor-crosshair overflow-hidden select-none"
            >
              {cobrowseMode === 'dom' && cobrowseViewport?.elementsSummary && cobrowseViewport.elementsSummary.length > 0 ? (
                <DomWireframeMirror
                  elements={cobrowseViewport.elementsSummary}
                  viewportWidth={cobrowseViewport.viewportWidth}
                  viewportHeight={cobrowseViewport.viewportHeight}
                  fullscreen
                />
              ) : (cobrowseViewport?.url || conv.source_url) ? (
                <div className="absolute inset-0 pointer-events-none select-none overflow-hidden">
                  <div
                    style={{
                      transform: `translate(${-Math.round(cobrowseViewport?.scrollX ?? 0)}px, ${-Math.round(cobrowseViewport?.scrollY ?? 0)}px)`
                    }}
                    className="w-full h-[300%] transition-transform duration-150"
                  >
                    <iframe
                      src={safeHref(cobrowseViewport?.url || conv.source_url)}
                      title="Aperçu écran visiteur plein écran"
                      sandbox="allow-scripts"
                      referrerPolicy="no-referrer"
                      className="w-full h-full border-0 pointer-events-none"
                    />
                  </div>
                </div>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-mist-50">
                  <span className="text-4xl mb-2">🖥️</span>
                  <p className="font-semibold text-ink-700 text-sm">En attente de transmission de l&apos;écran du visiteur…</p>
                </div>
              )}

              {/* Pointeur laser projeté en plein écran */}
              {cobrowseLaser && (
                <div
                  style={{
                    left: `${cobrowseLaser.x}%`,
                    top: `${cobrowseLaser.y}%`
                  }}
                  className="absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-coral-500 shadow-glow pointer-events-none transition-transform ring-4 ring-coral-300/80"
                />
              )}

              {/* Badge flottant d'aide pour l'agent */}
              <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between rounded-xl bg-ink-950/85 px-4 py-2 text-xs text-white backdrop-blur-sm pointer-events-none shadow-lg">
                <div className="flex items-center gap-2">
                  <span>🎯 Survolez ou cliquez sur n&apos;importe quelle zone pour guider le visiteur en direct</span>
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-lagoon-300">
                  <span>Latence ultra-faible WebSocket</span>
                  <span>•</span>
                  <span>Direct 60fps</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Miroir DOM RGPD zéro-iframe : reconstitue en direct la maquette proportionnelle
 * des éléments visibles chez le visiteur (titres, boutons, liens, cartes, champs masqués)
 * sans jamais être bloqué par X-Frame-Options ou CSP frame-ancestors.
 */
function DomWireframeMirror({
  elements,
  viewportWidth = 1280,
  viewportHeight = 800,
  fullscreen = false
}: {
  elements: CoBrowseElementSummary[];
  viewportWidth?: number;
  viewportHeight?: number;
  fullscreen?: boolean;
}) {
  const vw = Math.max(320, viewportWidth || 1280);
  const vh = Math.max(320, viewportHeight || 800);

  return (
    <div className="absolute inset-0 pointer-events-none select-none overflow-hidden bg-gradient-to-b from-mist-50 to-white">
      {elements.map((el, idx) => {
        const isButton = el.kind === 'button';
        const isInput = el.kind === 'input';
        const isMasked = el.kind === 'masked';
        const isHeading = el.kind === 'heading';
        const isLink = el.kind === 'link';

        const x = Math.max(0, Math.min(98, (el.left / vw) * 100));
        const y = Math.max(0, Math.min(98, (el.top / vh) * 100));
        const w = Math.max(2, Math.min(100 - x, (el.width / vw) * 100));
        const h = Math.max(2, Math.min(100 - y, (el.height / vh) * 100));

        return (
          <div
            key={`${el.tag}-${idx}-${Math.round(x)}-${Math.round(y)}`}
            style={{
              left: `${x}%`,
              top: `${y}%`,
              width: `${w}%`,
              height: `${h}%`
            }}
            className={cn(
              'absolute overflow-hidden rounded transition-all duration-150 flex items-center px-1.5',
              isButton && 'bg-lagoon-600/90 text-white font-semibold justify-center shadow-sm border border-lagoon-700',
              isInput && 'bg-white text-ink-600 border border-mist-300 shadow-inner',
              isMasked && 'bg-sun-50 text-ink-500 border border-dashed border-sun-300 font-mono',
              isHeading && 'bg-transparent text-ink-900 font-display font-bold',
              isLink && 'bg-lagoon-50/70 text-lagoon-700 underline border border-lagoon-200/60',
              !isButton && !isInput && !isMasked && !isHeading && !isLink && 'bg-mist-100/70 text-ink-700 border border-mist-200/80'
            )}
          >
            <span className={cn('truncate leading-tight', fullscreen ? 'text-xs' : 'text-[9.5px]')}>
              {isMasked ? '🔒 •••••••• (RGPD)' : el.text || el.tag}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Ligne de message du fil avec identité nette et micro-actions. */
function MessageRow({
  m,
  feedback,
  onMakeArticle,
  canManage = false,
  editing = false,
  editDraft = '',
  onChangeDraft,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  busy = false
}: {
  m: Message;
  feedback?: string;
  onMakeArticle?: (m: Message) => void;
  canManage?: boolean;
  editing?: boolean;
  editDraft?: string;
  onChangeDraft?: (value: string) => void;
  onStartEdit?: (m: Message) => void;
  onCancelEdit?: () => void;
  onSaveEdit?: (id: string) => void;
  onDelete?: (m: Message) => void;
  busy?: boolean;
}) {
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  const [detectedLang, setDetectedLang] = useState<string>('Auto');
  const [translating, setTranslating] = useState(false);

  if (m.sender === 'system') {
    const rawContent = m.content || '';
    const navDetails = parseNavigationDetails(rawContent);

    if (navDetails) {
      return (
        <div className="my-3 flex justify-center animate-fade-in px-2">
          <a
            href={safeHref(navDetails.url)}
            target="_blank"
            rel="noopener noreferrer"
            title={`Ouvrir la page consultée par le visiteur dans un nouvel onglet :\n${navDetails.url}`}
            className="group block w-full max-w-lg rounded-2xl border border-lagoon-200/90 bg-gradient-to-br from-lagoon-50/90 via-white to-lagoon-50/50 p-3 shadow-sm transition-all hover:border-lagoon-400 hover:shadow-md hover:-translate-y-0.5"
          >
            <div className="flex items-center justify-between gap-2 border-b border-lagoon-100/80 pb-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-lagoon-100 text-xs text-lagoon-700 shadow-sm">
                  🧭
                </span>
                <span className="text-[11px] font-bold uppercase tracking-wider text-lagoon-700">
                  Changement de page détecté
                </span>
                <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-mono text-ink-500 border border-lagoon-200/60 shrink-0">
                  {navDetails.hostname}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 text-[10.5px] font-medium text-lagoon-700 group-hover:text-lagoon-600">
                <span className="hidden sm:inline">Visiter</span>
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                >
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3" />
                </svg>
              </div>
            </div>

            <div className="mt-2 space-y-1">
              {navDetails.title ? (
                <p className="text-xs font-bold text-ink truncate group-hover:text-lagoon-700 transition-colors">
                  {navDetails.title}
                </p>
              ) : (
                <p className="text-xs font-semibold text-ink-600 truncate">
                  Page sans titre spécifié
                </p>
              )}

              <div className="flex items-center gap-1.5 text-[11px] text-ink-500 font-mono break-all line-clamp-2">
                <span className="text-lagoon-600 font-semibold">{navDetails.pathname || '/'}</span>
                {navDetails.search && (
                  <span className="text-sun-600 font-semibold">{navDetails.search}</span>
                )}
              </div>
            </div>

            <div className="mt-2 flex items-center justify-between pt-1.5 border-t border-lagoon-100/60 text-[10px] text-ink-400">
              <span className="truncate max-w-[70%] font-mono text-ink-400/80">
                {navDetails.url}
              </span>
              <span className="shrink-0">{formatTime(m.created_at)}</span>
            </div>
          </a>
        </div>
      );
    }

    return (
      <div className="my-2.5 flex justify-center">
        <span className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[11px] font-medium shadow-sm border border-mist-300 bg-white text-ink-500">
          {rawContent}
        </span>
      </div>
    );
  }

  const isAgent = m.sender === 'agent' && !m.internal_note;
  const isNote = m.internal_note;
  const isBot = m.sender === 'bot';

  async function handleTranslate() {
    if (translatedText) {
      setTranslatedText(null);
      return;
    }
    setTranslating(true);
    try {
      const res = await fetch('/api/agent/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: m.content || m.content_html?.replace(/<[^>]*>/g, '') || '', targetLanguage: 'fr' })
      });
      const data = await res.json();
      if (data.translatedText) {
        setTranslatedText(data.translatedText);
        setDetectedLang(data.detectedLanguage || 'Inconnue');
      }
    } catch {
      alert('Erreur lors de la traduction.');
    } finally {
      setTranslating(false);
    }
  }

  if (isNote) {
    return (
      <div className="my-2.5 flex justify-center animate-fade-in">
        <div className="w-full max-w-[88%] rounded-2xl border border-sun-300 bg-gradient-to-br from-sun-50 via-sun-50/95 to-sun-100/60 p-4 shadow-sm">
          <div className="mb-2 flex items-center justify-between border-b border-sun-300/60 pb-2">
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-md bg-sun-100 text-xs border border-sun-300">
                🔒
              </span>
              <span className="font-display text-xs font-bold text-sun-700">
                Note Interne Privée
              </span>
              {m.agent_name && (
                <span className="rounded-md bg-sun-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-sun-700 border border-sun-300/60">
                  {m.agent_name}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[10.5px] font-mono text-sun-600">
              {m.edited_at && (
                <span
                  className="italic"
                  title={`Modifiée le ${new Date(m.edited_at).toLocaleString('fr-FR')}`}
                >
                  (modifiée)
                </span>
              )}
              <span>{formatTime(m.created_at)}</span>
              <span className="rounded bg-sun-100 px-1.5 py-0.5 text-[9.5px] font-bold border border-sun-300/60">ÉQUIPE SEULEMENT</span>
            </div>
          </div>

          {editing ? (
            <MessageEditBox
              initialHtml={editDraft}
              onChange={onChangeDraft}
              onSave={() => onSaveEdit?.(m.id)}
              onCancel={onCancelEdit}
              busy={busy}
            />
          ) : (
            <>
              <div className="text-xs leading-relaxed text-ink font-sans">
                {m.content_html ? (
                  <div className="rich-content" dangerouslySetInnerHTML={{ __html: sanitizeHtml(m.content_html) }} />
                ) : m.content ? (
                  <p className="whitespace-pre-wrap">{m.content}</p>
                ) : null}
              </div>

              {m.attachments && m.attachments.length > 0 && (
                <AttachmentList attachments={m.attachments} light={false} />
              )}

              {canManage && (
                <div className="mt-2 flex items-center justify-end gap-2 border-t border-sun-300/60 pt-1.5 text-[10.5px]">
                  <MessageActions
                    m={m}
                    onStartEdit={onStartEdit}
                    onDelete={onDelete}
                    busy={busy}
                    dark={false}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  const isCsat = typeof feedback === 'string' && feedback.startsWith('csat:');
  const csatRating = isCsat && feedback ? feedback.split(':')[1] : null;
  const csatComment = isCsat && feedback && feedback.split(':').length > 2 ? feedback.split(':').slice(2).join(':') : null;

  return (
    <div className={cn('flex gap-2.5 py-1', isAgent ? 'justify-end' : 'justify-start')}>
      {isBot && (
        <div className="mt-0.5 shrink-0">
          <BotOrb size={28} glow={false} />
        </div>
      )}

      {isAgent && <Avatar name={m.agent_name ?? 'Agent'} size={28} className="mt-0.5 shrink-0" />}

      <div
        className={cn(
          'group relative max-w-[72%] rounded-2xl p-3.5 text-xs leading-relaxed shadow-bubble',
          isAgent && 'rounded-br-sm bg-lagoon-600 text-white',
          isBot && 'rounded-bl-sm border border-aurora-300/70 bg-white text-ink shadow-sm',
          m.sender === 'visitor' && 'rounded-bl-sm border border-mist-300 bg-white text-ink'
        )}
      >
        {isBot && (
          <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-aurora-600">
            Lumi · Assistant IA
          </div>
        )}

        {editing ? (
          <MessageEditBox
            initialHtml={editDraft}
            onChange={onChangeDraft}
            onSave={() => onSaveEdit?.(m.id)}
            onCancel={onCancelEdit}
            busy={busy}
          />
        ) : (
          <>
            {m.content_html ? (
              <div className="rich-content" dangerouslySetInnerHTML={{ __html: sanitizeHtml(m.content_html) }} />
            ) : m.content ? (
              <p className="whitespace-pre-wrap">{m.content}</p>
            ) : null}

            {m.attachments && m.attachments.length > 0 && (
              <AttachmentList attachments={m.attachments} light={isAgent} />
            )}
          </>
        )}

        <div
          className={cn(
            'mt-1.5 flex items-center gap-2 text-[10px]',
            isAgent ? 'text-white/75' : 'text-ink-400'
          )}
        >
          <span>{formatTime(m.created_at)}</span>
          {isBot && feedback === 'up' && <span className="font-semibold text-lagoon-600">👍 utile</span>}
          {isBot && feedback === 'down' && <span className="font-semibold text-coral-600">👎 à revoir</span>}

          {isCsat && (
            <span className="inline-flex items-center gap-1 rounded-full bg-sun-100 px-2 py-0.5 text-[10.5px] font-bold text-sun-700 border border-sun-300">
              <span>⭐</span>
              <span>CSAT {csatRating}/5</span>
              {csatComment && <span className="font-normal italic">· « {csatComment} »</span>}
            </span>
          )}

          {isAgent && (
            <div className="ml-auto flex items-center gap-2">
              {m.edited_at && (
                <span
                  className="italic text-white/70"
                  title={`Modifié le ${new Date(m.edited_at).toLocaleString('fr-FR')}`}
                >
                  (modifié)
                </span>
              )}
              <div className="flex items-center gap-2 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                {canManage && !editing && (
                  <MessageActions
                    m={m}
                    onStartEdit={onStartEdit}
                    onDelete={onDelete}
                    busy={busy}
                    dark
                  />
                )}
                {onMakeArticle && (
                  <button
                    onClick={() => onMakeArticle(m)}
                    className="text-white/90 underline-offset-2 transition hover:text-white hover:underline"
                    title="Enregistrer cette solution dans la base de connaissances"
                  >
                    + En faire un article
                  </button>
                )}
              </div>
            </div>
          )}

          {m.sender === 'visitor' && (
            <button
              onClick={handleTranslate}
              disabled={translating}
              className="ml-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-[10px] text-lagoon-600 hover:underline transition flex items-center gap-1"
              title="Traduire ce message en français avec l'IA"
            >
              <span>🌐</span>
              <span>{translating ? 'Traduction…' : translatedText ? 'Masquer trad.' : 'Traduire'}</span>
            </button>
          )}
        </div>

        {/* Bloc de Traduction IA en français */}
        {translatedText && (
          <div className="mt-2.5 rounded-xl border border-aurora-300/80 bg-aurora-100/90 p-2.5 text-xs text-ink shadow-sm animate-slide-up">
            <div className="flex items-center justify-between text-[10.5px] font-bold text-lagoon-700 mb-1">
              <span className="flex items-center gap-1">
                <span>🌐</span>
                <span>Traduction IA ({detectedLang} ➔ Français)</span>
              </span>
              <button
                type="button"
                onClick={() => setTranslatedText(null)}
                className="text-ink-400 hover:text-ink text-[10px]"
              >
                ✕
              </button>
            </div>
            <p className="whitespace-pre-wrap leading-relaxed text-ink-800">{translatedText}</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** Édition en ligne d'un message d'agent : éditeur riche (HTML préservé). */
function MessageEditBox({
  initialHtml,
  onChange,
  onSave,
  onCancel,
  busy
}: {
  initialHtml: string;
  onChange?: (value: string) => void;
  onSave: () => void;
  onCancel?: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Initialisé une seule fois : la valeur initiale ne doit pas réécraser la saisie.
  const [empty, setEmpty] = useState(() => htmlEnTexte(initialHtml).length === 0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = initialHtml;
    el.focus();
    // Place le curseur en fin de contenu (comme une reprise d'édition).
    const selection = window.getSelection();
    if (selection) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function sync() {
    const html = ref.current?.innerHTML ?? '';
    onChange?.(html);
    setEmpty(htmlEnTexte(html).length === 0);
  }

  function exec(command: string) {
    ref.current?.focus();
    document.execCommand(command, false);
    sync();
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <EditToolButton label="Gras (Ctrl+B)" onClick={() => exec('bold')}>
          <span className="text-xs font-bold">B</span>
        </EditToolButton>
        <EditToolButton label="Italique (Ctrl+I)" onClick={() => exec('italic')}>
          <span className="font-serif text-xs italic">I</span>
        </EditToolButton>
        <EditToolButton label="Liste à puces" onClick={() => exec('insertUnorderedList')}>
          <span className="text-xs">•</span>
        </EditToolButton>
        <EditToolButton label="Liste numérotée" onClick={() => exec('insertOrderedList')}>
          <span className="text-xs">1.</span>
        </EditToolButton>
      </div>
      <div
        ref={ref}
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label="Modifier le message"
        suppressContentEditableWarning
        onInput={sync}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel?.();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onSave();
          }
        }}
        className="rich-content min-h-[64px] w-full overflow-y-auto rounded-xl border border-mist-300 bg-white px-3 py-2 text-xs leading-relaxed text-ink outline-none focus:border-lagoon-400"
      />
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-[10px] text-ink-400">
          Ctrl/Cmd + Entrée pour enregistrer · Échap pour annuler
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-mist-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-ink-600 transition hover:bg-mist"
        >
          Annuler
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={busy || empty}
          className="rounded-lg bg-lagoon-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-lagoon-500 disabled:opacity-40"
        >
          {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </div>
  );
}

/** Bouton de mise en forme de l'éditeur : n'arrache pas la sélection au clic. */
function EditToolButton({
  label,
  onClick,
  children
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-[11px] text-ink-600 transition hover:bg-mist hover:text-ink"
    >
      {children}
    </button>
  );
}

/** Micro-actions d'un message : modifier / supprimer (répercutées chez le correspondant). */
function MessageActions({
  m,
  onStartEdit,
  onDelete,
  busy,
  dark
}: {
  m: Message;
  onStartEdit?: (m: Message) => void;
  onDelete?: (m: Message) => void;
  busy: boolean;
  dark: boolean;
}) {
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => onStartEdit?.(m)}
        className={cn(
          'font-semibold underline-offset-2 transition hover:underline disabled:opacity-40',
          dark ? 'text-white/85 hover:text-white' : 'text-lagoon-600 hover:text-lagoon-700'
        )}
        title="Modifier ce message : la correction est répercutée chez le correspondant"
      >
        Modifier
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => onDelete?.(m)}
        className={cn(
          'font-semibold underline-offset-2 transition hover:underline disabled:opacity-40',
          dark ? 'text-white/85 hover:text-coral-300' : 'text-coral-600'
        )}
        title="Supprimer ce message : il disparaît aussi chez le correspondant"
      >
        Supprimer
      </button>
    </>
  );
}

function AttachmentList({ attachments, light }: { attachments: Attachment[]; light: boolean }) {
  return (
    <div className={cn('mt-2 flex flex-wrap gap-1.5', attachments.length > 0 && 'first:mt-0')}>
      {attachments.map((a) => {
        const isImage = (a.mime_type ?? '').startsWith('image/');
        if (isImage && a.url) {
          return (
            <a key={a.id} href={safeHref(a.url)} target="_blank" rel="noopener noreferrer" className="block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={a.url}
                alt={a.file_name ?? 'Pièce jointe'}
                className="max-h-40 max-w-[220px] rounded-xl border border-black/10 object-cover"
              />
            </a>
          );
        }
        return (
          <a
            key={a.id}
            href={safeHref(a.url) ?? '#'}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition',
              light ? 'border-white/30 text-white hover:bg-white/10' : 'border-mist-300 text-ink-600 hover:bg-mist'
            )}
          >
            📄 {a.file_name ?? 'Fichier'}
          </a>
        );
      })}
    </div>
  );
}

function Info({ label, value, isLink }: { label: string; value: string; isLink?: boolean }) {
  return (
    <div>
      <dt className="text-[10px] font-bold uppercase tracking-wider text-ink-400">{label}</dt>
      <dd className="mt-0.5 break-words text-xs font-medium text-ink-700">
        {isLink ? (
          <a href={safeHref(value)} target="_blank" rel="noreferrer" className="text-lagoon-600 hover:underline">
            {value}
          </a>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}