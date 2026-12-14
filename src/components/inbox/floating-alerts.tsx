'use client';

/**
 * Pile de notifications flottantes « verre nocturne » (web ordinateur, tablette et mobile) :
 * - Mode compact : aperçu discret, action rapide Répondre / Ouvrir / Fermer, pause au survol,
 *   glisser vers le haut pour fermer sur tactile.
 * - Mode déployé : affiche le message complet (et les 3 derniers échanges) avec zone de
 *   réponse directe sans quitter l'écran courant (`POST /api/agent/messages`).
 */

import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';

export interface FloatingAlert {
  key: string;
  conversationId: string | null;
  notifId?: string;
  eyebrow: string;
  title: string;
  subtitle?: string | null;
  preview: string;
  at: number;
}

interface RecentMessageItem {
  id: string;
  sender: string;
  content: string;
  internal_note?: boolean;
  created_at: string;
}

export function FloatingAlertsStack({
  alerts,
  onOpen,
  onDismiss,
  onPause,
  onResume,
  onReplied
}: {
  alerts: FloatingAlert[];
  onOpen: (alert: FloatingAlert) => void;
  onDismiss: (key: string) => void;
  onPause: (key: string) => void;
  onResume: (key: string, delayMs?: number) => void;
  onReplied: (conversationId: string, notifId?: string) => void;
}) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const touchStartYRef = useRef<{ key: string; y: number } | null>(null);

  if (alerts.length === 0) return null;

  const hasExpanded = Boolean(expandedKey && alerts.some((a) => a.key === expandedKey));

  return (
    <div
      aria-live="polite"
      aria-label="Notifications en temps réel"
      className={cn(
        'pointer-events-none fixed inset-x-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[60] mx-auto flex max-w-md flex-col gap-2.5 transition-[width] duration-200 ease-out-soft lg:inset-x-auto lg:right-5 lg:top-4 lg:mx-0',
        hasExpanded ? 'lg:w-[430px]' : 'lg:w-[390px]'
      )}
    >
      {alerts.map((alert) => (
        <FloatingAlertCard
          key={alert.key}
          alert={alert}
          expanded={expandedKey === alert.key}
          onExpand={() => {
            onPause(alert.key);
            setExpandedKey(alert.key);
          }}
          onCollapse={() => {
            setExpandedKey(null);
            onResume(alert.key, 6000);
          }}
          onOpen={() => {
            if (expandedKey === alert.key) setExpandedKey(null);
            onOpen(alert);
          }}
          onDismiss={() => {
            if (expandedKey === alert.key) setExpandedKey(null);
            onDismiss(alert.key);
          }}
          onMouseEnter={() => onPause(alert.key)}
          onMouseLeave={() => {
            if (expandedKey !== alert.key) onResume(alert.key, 5000);
          }}
          onTouchStart={(y) => {
            if (expandedKey !== alert.key) touchStartYRef.current = { key: alert.key, y };
          }}
          onTouchEnd={(y) => {
            const start = touchStartYRef.current;
            touchStartYRef.current = null;
            if (start && start.key === alert.key && expandedKey !== alert.key && y - start.y < -30) {
              onDismiss(alert.key);
            }
          }}
          onReplied={(convId, notifId) => {
            setExpandedKey((cur) => (cur === alert.key ? null : cur));
            onReplied(convId, notifId);
          }}
        />
      ))}
    </div>
  );
}

function FloatingAlertCard({
  alert,
  expanded,
  onExpand,
  onCollapse,
  onOpen,
  onDismiss,
  onMouseEnter,
  onMouseLeave,
  onTouchStart,
  onTouchEnd,
  onReplied
}: {
  alert: FloatingAlert;
  expanded: boolean;
  onExpand: () => void;
  onCollapse: () => void;
  onOpen: () => void;
  onDismiss: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onTouchStart: (clientY: number) => void;
  onTouchEnd: (clientY: number) => void;
  onReplied: (conversationId: string, notifId?: string) => void;
}) {
  const [recentMessages, setRecentMessages] = useState<RecentMessageItem[] | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentOk, setSentOk] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const focusTimer = setTimeout(() => textareaRef.current?.focus(), 40);

    if (!alert.conversationId) {
      return () => clearTimeout(focusTimer);
    }

    const controller = new AbortController();
    fetch(`/api/agent/conversations/${alert.conversationId}`, {
      cache: 'no-store',
      signal: controller.signal
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (controller.signal.aborted || !j?.messages) return;
        const raw = Array.isArray(j.messages) ? (j.messages as RecentMessageItem[]) : [];
        const filtered = raw
          .filter((m) => m.sender !== 'system' && (!m.internal_note || alert.eyebrow === 'Mention'))
          .slice(-3);
        setRecentMessages(filtered);
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoadingContext(false);
      });

    return () => {
      clearTimeout(focusTimer);
      controller.abort();
    };
  }, [expanded, alert.conversationId, alert.eyebrow]);

  async function submitReply() {
    const content = replyText.trim();
    if (!alert.conversationId || !content || sending) return;
    setSending(true);
    setSendError(null);
    try {
      const res = await fetch('/api/agent/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversationId: alert.conversationId,
          content
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSendError(j.error ?? 'Envoi impossible.');
        setSending(false);
        return;
      }
      setSending(false);
      setSentOk(true);
      setReplyText('');
      const convId = alert.conversationId;
      setTimeout(() => {
        onReplied(convId, alert.notifId);
      }, 1200);
    } catch {
      setSendError('Erreur réseau. Réessayez.');
      setSending(false);
    }
  }

  return (
    <div
      role="status"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onTouchStart={(e) => {
        if (e.touches.length === 1) onTouchStart(e.touches[0].clientY);
      }}
      onTouchEnd={(e) => {
        if (e.changedTouches[0]) onTouchEnd(e.changedTouches[0].clientY);
      }}
      className={cn(
        'liquid-glass-ink pointer-events-auto animate-slide-up rounded-2xl border p-3 text-white shadow-panel transition-all duration-200 ease-out-soft',
        expanded ? 'border-aurora-300/60 ring-1 ring-aurora-300/25' : 'border-aurora-300/35'
      )}
    >
      {/* En-tête de la notification */}
      <div className="flex items-center gap-3">
        <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-lagoon-600/30 font-display text-sm font-bold text-aurora-300 ring-1 ring-aurora-300/30">
          {(alert.title || 'L').trim().charAt(0).toUpperCase()}
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 animate-ping rounded-full bg-coral-500 opacity-75" aria-hidden />
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-coral-500 ring-2 ring-ink-900" aria-hidden />
        </span>

        <button
          type="button"
          onClick={() => {
            if (expanded) onOpen();
            else if (alert.conversationId) {
              setLoadingContext(true);
              onExpand();
            } else onOpen();
          }}
          className="min-w-0 flex-1 text-left"
          title={expanded ? 'Ouvrir toute la conversation' : 'Voir le message et répondre'}
        >
          <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-aurora-300">
            <span>{alert.eyebrow}</span>
            {alert.subtitle ? (
              <span className="truncate font-medium normal-case text-mist-300">· {alert.subtitle}</span>
            ) : null}
          </p>
          <p className="mt-0.5 truncate text-xs font-semibold text-white">{alert.title}</p>
          {!expanded && <p className="mt-0.5 line-clamp-2 text-2xs text-mist-300">{alert.preview}</p>}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {!expanded && alert.conversationId && (
            <button
              type="button"
              onClick={() => {
                setLoadingContext(true);
                onExpand();
              }}
              className="inline-flex h-8 items-center gap-1 rounded-xl border border-aurora-300/35 bg-white/10 px-2.5 text-2xs font-semibold text-aurora-300 transition-colors hover:bg-white/15 hover:text-white"
              title="Déplier pour lire et répondre"
            >
              <Icon name="reply" className="h-3 w-3" />
              <span className="hidden sm:inline">Répondre</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpen}
            className="inline-flex h-8 items-center gap-1 rounded-xl bg-lagoon-600 px-2.5 text-2xs font-semibold text-white shadow-card transition-colors hover:bg-lagoon-700"
            title="Ouvrir la conversation"
          >
            <span>Ouvrir</span>
            <Icon name="arrow-right" className="h-3 w-3" />
          </button>
          {expanded && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Réduire la notification"
              title="Réduire"
              className="flex h-8 w-8 items-center justify-center rounded-xl text-mist-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Icon name="chevron-down" className="h-3.5 w-3.5 rotate-180" />
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Fermer l’alerte"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-mist-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Corps déployé : contexte complet du message + champ de réponse rapide */}
      {expanded && (
        <div className="mt-3 space-y-2.5 border-t border-white/10 pt-2.5">
          <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-white/10 bg-ink-950/60 p-2.5">
            {recentMessages && recentMessages.length > 0 ? (
              recentMessages.map((m) => {
                const isVisitor = m.sender === 'visitor';
                return (
                  <div
                    key={m.id}
                    className={cn(
                      'rounded-lg px-2.5 py-1.5 text-xs leading-relaxed whitespace-pre-wrap break-words',
                      isVisitor
                        ? 'bg-white/10 text-white'
                        : 'ml-4 border border-lagoon-400/25 bg-lagoon-600/25 text-mist-100'
                    )}
                  >
                    <span className="mb-0.5 block text-[10px] font-semibold text-aurora-300">
                      {isVisitor ? alert.title : m.sender === 'bot' ? 'Assistant' : 'Conseiller'}
                    </span>
                    {m.content}
                  </div>
                );
              })
            ) : (
              <p className="text-xs leading-relaxed text-mist-100 whitespace-pre-wrap break-words">
                {alert.preview}
              </p>
            )}
            {loadingContext && (
              <p className="text-[10px] text-mist-400">Chargement du contexte…</p>
            )}
          </div>

          {sentOk ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-lagoon-400/40 bg-lagoon-600/25 py-2 text-xs font-semibold text-aurora-300">
              <Icon name="check" className="h-3.5 w-3.5" />
              <span>Réponse envoyée au correspondant</span>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitReply();
              }}
              className="space-y-2"
            >
              <textarea
                ref={textareaRef}
                value={replyText}
                onChange={(e) => {
                  setReplyText(e.target.value);
                  if (sendError) setSendError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void submitReply();
                  } else if (e.key === 'Escape') {
                    e.stopPropagation();
                    onCollapse();
                  }
                }}
                rows={2}
                maxLength={4000}
                placeholder={`Répondre directement à ${alert.title}…`}
                aria-label="Réponse rapide"
                className="w-full resize-none rounded-xl border border-white/15 bg-ink-950/70 px-3 py-2 text-xs leading-relaxed text-white placeholder:text-mist-400 focus:border-aurora-300 focus:outline-none"
              />

              {sendError && (
                <p role="alert" className="text-2xs font-medium text-coral-300">
                  {sendError}
                </p>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="hidden text-[10px] text-mist-400 sm:inline">
                  Entrée pour envoyer · Maj+Entrée ligne
                </span>
                <button
                  type="submit"
                  disabled={!replyText.trim() || sending}
                  className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-xl bg-lagoon-600 px-3.5 text-xs font-semibold text-white shadow-card transition-colors hover:bg-lagoon-700 disabled:opacity-45"
                >
                  <Icon name="send" className="h-3.5 w-3.5" />
                  <span>{sending ? 'Envoi…' : 'Envoyer'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
