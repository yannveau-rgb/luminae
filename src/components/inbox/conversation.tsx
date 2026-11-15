'use client';

/** Espace de travail de conversation haute performance : fil, actions intelligentes, Copilot RAG et tiroir contexte. */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { supabaseBrowser } from '@/lib/supabase/client';
import { BotOrb, TypingDots } from '@/components/widget/parts';
import { cn, formatDay, formatTime, timeAgo } from '@/lib/utils';
import { parseNavigationDetails, safeHref } from '@/lib/safe-url';
import { formatAgentPublicName, sanitizeElementsSummary } from '@/lib/cobrowse';
import type { Agent, Attachment, Conversation, Message, Visitor } from '@/lib/types';
import { Avatar, DayDivider, StatusBadge } from './parts';
import { Icon } from '@/components/icons';
import { MessageRow, htmlEnTexte } from './messages';
import { CobrowseStage, type CobrowseViewport } from './cobrowse';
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
  const [cobrowseViewport, setCobrowseViewport] = useState<CobrowseViewport | null>(null);
  // Message à l'agent quand la demande n'aboutit pas (refus, délai, erreur).
  const [cobrowseNotice, setCobrowseNotice] = useState<string | null>(null);
  // Lu par les gestionnaires temps réel (fermetures figées) : une page arrivée
  // APRÈS l'arrêt ne doit pas faire réapparaître le miroir.
  const cobrowseStatusRef = useRef(cobrowseStatus);
  useEffect(() => {
    cobrowseStatusRef.current = cobrowseStatus;
  }, [cobrowseStatus]);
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

  // Temps réel conversationnel
  useEffect(() => {
    let ch: ReturnType<typeof supabase.channel> | null = null;
    let internalCh: ReturnType<typeof supabase.channel> | null = null;
    let disposed = false;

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
      ch.on('broadcast', { event: 'message:new' }, ({ payload }: { payload: Message }) => {
        if (payload?.internal_note) return;
        append(payload);
      })
        .on('broadcast', { event: 'note:new' }, ({ payload }: { payload: Message }) => append(payload))
        .on('broadcast', { event: 'message:update' }, ({ payload }: { payload: Message }) => {
          // Les notes internes transitent par `conv:internal:` (fuite RGPD sinon).
          if (payload?.internal_note || !payload?.id) return;
          setMessages((ms) => ms.map((m) => (m.id === payload.id ? { ...m, ...payload } : m)));
        })
        .on('broadcast', { event: 'message:delete' }, ({ payload }: { payload: { id?: string } }) => {
          if (!payload?.id) return;
          setMessages((ms) => ms.filter((m) => m.id !== payload.id));
        })
        .on('broadcast', { event: 'conversation:update' }, ({ payload }: { payload: Partial<Conversation> }) => {
          setConv((c) => (c ? { ...c, ...payload } : c));
        })
        .on('broadcast', { event: 'typing' }, ({ payload }: { payload: { from?: string; on?: boolean } }) => {
          if (payload?.from === 'visitor') setVisitorTyping(!!payload.on);
        })
        .on('broadcast', { event: 'cobrowse:accepted' }, () => {
          setCobrowseStatus('active');
          setCobrowseNotice(null);
          setShowDrawer(true);
          setCobrowseScreenOpen(true);
        })
        .on('broadcast', { event: 'cobrowse:rejected' }, () => {
          setCobrowseStatus('rejected');
          setCobrowseNotice('Le visiteur a refusé le co-écran.');
        })
        .on('broadcast', { event: 'cobrowse:stop' }, () => {
          setCobrowseStatus('idle');
          setCobrowseViewport(null);
          setCobrowseLaser(null);
        })
        .on('broadcast', { event: 'cobrowse:viewport' }, ({ payload }: { payload: any }) => {
          if (!payload || cobrowseStatusRef.current !== 'active') return;
          // Le widget émet aussi directement sur le WebSocket, sans passer par
          // l'assainissement serveur : on applique le même filtre à la réception.
          setCobrowseViewport({
            url: typeof payload.url === 'string' ? payload.url.slice(0, 500) : undefined,
            title: typeof payload.title === 'string' ? payload.title.slice(0, 150) : undefined,
            scrollX: Number(payload.scrollX) || 0,
            scrollY: Number(payload.scrollY) || 0,
            viewportWidth: Number(payload.viewportWidth) || 0,
            viewportHeight: Number(payload.viewportHeight) || 0,
            docWidth: Number(payload.docWidth) || 0,
            docHeight: Number(payload.docHeight) || 0,
            elementsSummary: sanitizeElementsSummary(payload.elementsSummary)
          });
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

  // Une demande sans réponse ne bloque plus le bouton indéfiniment.
  useEffect(() => {
    if (cobrowseStatus !== 'requested') return;
    const t = setTimeout(() => {
      setCobrowseStatus('idle');
      setCobrowseNotice('Pas de réponse du visiteur. Vous pouvez renouveler la demande.');
    }, 90000);
    return () => clearTimeout(t);
  }, [cobrowseStatus]);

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
      setCobrowseStatus('requested');
    } catch {
      setCobrowseNotice('La demande de co-écran n’a pas pu être envoyée.');
    }
    setCobrowseBusy(false);
  }

  async function stopCobrowse() {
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

  /** Pointeur chez le visiteur : WebSocket, et API seulement si le canal manque
   *  (les deux à la fois doublaient chaque mouvement). */
  function sendPointer(kind: 'cursor' | 'click', x: number, y: number) {
    setCobrowseLaser({ x, y });
    if (kind === 'cursor') {
      const now = Date.now();
      if (now - lastCursorSentRef.current < 40) return;
      lastCursorSentRef.current = now;
    }
    const payload = { agent_name: formatAgentPublicName(agent.full_name), x, y };
    if (channelRef.current) {
      try {
        channelRef.current.send({ type: 'broadcast', event: `cobrowse:${kind}`, payload });
        return;
      } catch {}
    }
    fetch('/api/agent/cobrowse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, action: kind, x, y })
    }).catch(() => {});
  }

  const cobrowseButton = (
    <button
      type="button"
      disabled={cobrowseBusy || cobrowseStatus === 'requested'}
      onClick={() => (cobrowseStatus === 'active' ? stopCobrowse() : requestCobrowse())}
      aria-pressed={cobrowseStatus === 'active'}
      title={
        cobrowseStatus === 'active'
          ? 'Arrêter le co-écran'
          : cobrowseStatus === 'requested'
            ? 'En attente de l’accord du visiteur'
            : 'Proposer au visiteur de partager sa page (avec son accord)'
      }
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium shadow-card transition-colors disabled:cursor-default',
        cobrowseStatus === 'active'
          ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700 hover:bg-lagoon-100'
          : cobrowseStatus === 'requested'
            ? 'border-sun-300/70 bg-sun-50 text-sun-700'
            : 'border-mist-300 bg-white text-ink-700 hover:border-mist-400 hover:bg-mist-50'
      )}
    >
      {cobrowseStatus === 'requested' ? (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
      ) : (
        <Icon name="monitor" className="h-3.5 w-3.5" />
      )}
      <span className="hidden sm:inline">
        {cobrowseStatus === 'active' ? 'Co-écran actif' : cobrowseStatus === 'requested' ? 'En attente…' : 'Co-écran'}
      </span>
    </button>
  );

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
        {/* En-tête : identité du visiteur, état, actions */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-mist-200 bg-white/90 px-3 backdrop-blur-xl md:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Link
              href="/inbox"
              aria-label="Retour aux conversations"
              className="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-mist-100 hover:text-ink md:hidden"
            >
              <Icon name="arrow-left" />
            </Link>

            <Avatar name={visitor?.display_name ?? 'Visiteur'} size={32} className="shrink-0" />

            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <h2 className="truncate text-sm font-semibold text-ink">{visitor?.display_name ?? 'Visiteur anonyme'}</h2>
                <StatusBadge status={conv.status} />
                {visitorSentiment && visitorSentiment.label !== 'Neutre' && (
                  <span
                    className={cn(
                      'hidden h-5 shrink-0 items-center rounded-md border px-1.5 text-2xs font-medium xl:inline-flex',
                      visitorSentiment.cls
                    )}
                    title="Estimé à partir de mots-clés dans les messages du visiteur"
                  >
                    {visitorSentiment.label}
                  </span>
                )}
                {csatScore && (
                  <span
                    title={`Satisfaction donnée par le visiteur : ${csatScore}/5`}
                    className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md border border-sun-300/60 bg-sun-50 px-1.5 text-2xs font-medium text-sun-700"
                  >
                    <Icon name="star" className="h-3 w-3" />
                    {csatScore}/5
                  </span>
                )}
              </div>
              <p className="truncate text-2xs text-ink-500">
                {assignedName ? `Assignée à ${assignedName}` : canTake ? 'Non assignée' : 'En cours'}
                {conv.escalated_at ? ` · escaladée ${timeAgo(conv.escalated_at)}` : ''}
              </p>
            </div>
          </div>

          {/* Actions : l'action principale (Prendre) est la seule en aplat. */}
          <div className="flex shrink-0 items-center gap-1">
            {detectedPhone && (
              <a
                href={`tel:${detectedPhone.replace(/[\s.-]/g, '')}`}
                title={`Appeler ${detectedPhone}`}
                className="hidden h-8 items-center gap-1.5 rounded-lg border border-mist-300 bg-white px-2.5 text-xs font-medium text-ink-700 shadow-card transition-colors hover:border-mist-400 hover:bg-mist-50 lg:flex"
              >
                <Icon name="phone" className="h-3.5 w-3.5" />
                {detectedPhone}
              </a>
            )}

            {canTake && (
              <button
                type="button"
                onClick={() => doAction('take')}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-lagoon-600 px-2.5 text-xs font-medium text-white shadow-card transition-colors hover:bg-lagoon-700 active:translate-y-px"
              >
                <Icon name="user" className="h-3.5 w-3.5" />
                Prendre
              </button>
            )}

            {!resolved ? (
              <>
                <select
                  value=""
                  onChange={(e) => e.target.value && doAction('assign', e.target.value)}
                  aria-label="Assigner à un conseiller"
                  title="Assigner à un conseiller"
                  className="hidden h-8 max-w-[130px] cursor-pointer truncate rounded-lg border border-mist-300 bg-white px-2 text-xs text-ink-700 shadow-card outline-none transition-colors hover:border-mist-400 focus:border-lagoon-500 sm:block"
                >
                  <option value="">Assigner…</option>
                  {team.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name ?? t.id}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => doAction('resolve')}
                  title="Marquer la conversation comme résolue"
                  className="flex h-8 items-center gap-1.5 rounded-lg border border-mist-300 bg-white px-2.5 text-xs font-medium text-ink-700 shadow-card transition-colors hover:border-lagoon-200 hover:bg-lagoon-50 hover:text-lagoon-700"
                >
                  <Icon name="check" className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Résoudre</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => doAction('reopen')}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-mist-300 bg-white px-2.5 text-xs font-medium text-ink-700 shadow-card transition-colors hover:bg-mist-50"
              >
                <Icon name="refresh" className="h-3.5 w-3.5" />
                Rouvrir
              </button>
            )}

            {cobrowseButton}

            <button
              type="button"
              onClick={() => setShowDrawer(!showDrawer)}
              aria-pressed={showDrawer}
              aria-label="Afficher le contexte du visiteur"
              title="Contexte du visiteur"
              className={cn(
                'flex h-8 w-8 items-center justify-center rounded-lg transition-colors',
                showDrawer ? 'bg-lagoon-50 text-lagoon-700' : 'text-ink-500 hover:bg-mist-100 hover:text-ink'
              )}
            >
              <Icon name="panel-right" />
            </button>
          </div>
        </header>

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

            {/* Co-écran en direct */}
            {cobrowseStatus === 'active' && (
              <section className="space-y-2.5 rounded-xl border border-lagoon-200 bg-white p-3.5 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <span className="h-2 w-2 rounded-full bg-lagoon-500" aria-hidden />
                    Écran du visiteur
                  </h3>
                  <span className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => setCobrowseFullscreen(true)}
                      className="h-7 rounded-md px-2 text-2xs font-medium text-lagoon-700 hover:bg-lagoon-50"
                    >
                      Plein écran
                    </button>
                    <button
                      type="button"
                      onClick={() => setCobrowseScreenOpen((v) => !v)}
                      aria-expanded={cobrowseScreenOpen}
                      aria-label={cobrowseScreenOpen ? 'Réduire' : 'Déplier'}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-ink-500 hover:bg-mist-100"
                    >
                      <Icon name="chevron-down" className={cn('h-3.5 w-3.5 transition-transform', !cobrowseScreenOpen && '-rotate-90')} />
                    </button>
                  </span>
                </div>
                {cobrowseScreenOpen && (
                  <CobrowseStage
                    viewport={cobrowseViewport}
                    fallbackUrl={conv.source_url}
                    laser={cobrowseLaser}
                    mode={cobrowseMode}
                    onToggleMode={() => setCobrowseMode((m) => (m === 'dom' ? 'iframe' : 'dom'))}
                    onPoint={sendPointer}
                  />
                )}
                <p className="flex items-center gap-1.5 text-2xs text-ink-500">
                  <Icon name="lock" className="h-3 w-3 shrink-0" />
                  Mots de passe et champs bancaires masqués avant l’envoi.
                </p>
              </section>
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
            />
          </div>
        </div>
      )}
    </div>
  );
}
