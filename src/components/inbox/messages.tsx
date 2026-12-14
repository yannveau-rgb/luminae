'use client';

/**
 * Rendu d'un message du fil de conversation (côté conseiller).
 *
 * Extrait de `conversation.tsx` sans changer la logique : édition riche,
 * suppression logique, traduction, transformation en article, CSAT.
 *
 * Choix visuels :
 *  - le visiteur à gauche sur blanc, le conseiller à droite en turquoise, le
 *    bot à gauche sur blanc avec sa signature « Lumi » ;
 *  - la note interne est une carte ambre pleine largeur, impossible à
 *    confondre avec un message envoyé au visiteur ;
 *  - les actions d'un message apparaissent au survol sur ordinateur, mais
 *    restent visibles au toucher, où le survol n'existe pas.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BotOrb } from '@/components/widget/parts';
import { Icon, type IconName } from '@/components/icons';
import { cn, formatTime } from '@/lib/utils';
import { parseNavigationDetails, safeHref } from '@/lib/safe-url';
import { parseMarkdownMedia } from '@/lib/markdown-media';
import { formatEscalationReason } from '@/lib/decision-trace-pure';
import { sanitizeHtml } from '@/lib/sanitize';
import type { Attachment, Message } from '@/lib/types';
import { Avatar } from './parts';

/** Retire les anciens emojis en début de ligne ou de libellé pour un rendu uniforme par icônes SVG. */
function stripLeadingEmoji(raw: string): string {
  return raw.replace(/^[\s\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]+/gu, '').trim();
}

/** Choisit une icône vectorielle sémantique pour chaque événement système du fil. */
function systemEventIcon(text: string): IconName {
  const lower = text.toLowerCase();
  if (lower.includes('partage d’écran') || lower.includes("partage d'écran") || lower.includes('écran')) return 'monitor';
  if (lower.includes('appel')) return 'phone';
  if (lower.includes('co-écran') || lower.includes('co-navigation')) return 'compass';
  if (lower.includes('micro') || lower.includes('caméra')) return 'mic';
  if (lower.includes('débit')) return 'gauge';
  if (lower.includes('pause') || lower.includes('attente') || lower.includes('snooze')) return 'pause';
  if (lower.includes('résolu') || lower.includes('réouvert') || lower.includes('clôtur')) return 'check';
  if (lower.includes('assign') || lower.includes('pris en charge')) return 'user';
  if (lower.includes('tag')) return 'tag';
  if (lower.includes('priorité')) return 'flame';
  if (lower.includes('e-mail') || lower.includes('email')) return 'mail';
  if (lower.includes('rgpd') || lower.includes('anonymis') || lower.includes('effacement')) return 'shield';
  return 'info';
}

/** Texte exploitable d'un HTML — sert à refuser un message vide (balises seules). */
export function htmlEnTexte(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .trim();
}

/** Actions secondaires : révélées au survol sur ordinateur ; masquées au toucher (remplacées par appui long). */
const HOVER_REVEAL =
  'opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:hidden';

export function MessageRow({
  m,
  feedback,
  onSaveCanned,
  onReplyNote,
  canManage = false,
  editing = false,
  editDraft = '',
  onChangeDraft,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  busy = false,
  groupedWithPrev = false,
  groupedWithNext = false,
  prevIsSystem = false,
  readByVisitor = false,
  deliveryState,
  visitorDeliveredAt = null,
  visitorReadAt = null,
  autoTranslated = null
}: {
  m: Message;
  feedback?: string;
  onSaveCanned?: (m: Message) => void;
  onReplyNote?: (m: Message) => void;
  canManage?: boolean;
  editing?: boolean;
  editDraft?: string;
  onChangeDraft?: (value: string) => void;
  onStartEdit?: (m: Message) => void;
  onCancelEdit?: () => void;
  onSaveEdit?: (id: string) => void;
  onDelete?: (m: Message) => void;
  busy?: boolean;
  groupedWithPrev?: boolean;
  groupedWithNext?: boolean;
  prevIsSystem?: boolean;
  /** Confirmation de lecture côté correspondant (visible uniquement côté agent). */
  readByVisitor?: boolean;
  /** État détaillé d'acheminement (sens unique agent -> correspondant). */
  deliveryState?: 'sending' | 'sent' | 'delivered' | 'read';
  visitorDeliveredAt?: string | null;
  visitorReadAt?: string | null;
  /** Traduction automatique en français (quand le mode Traduction auto est actif). */
  autoTranslated?: { text: string; lang?: string } | null;
}) {
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  const [detectedLang, setDetectedLang] = useState<string>('Auto');
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState(false);
  const [touchMenuOpen, setTouchMenuOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!touchMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTouchMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [touchMenuOpen]);

  /* ── Événements système ────────────────────────────────────────────────── */
  if (m.sender === 'system') {
    const rawContent = m.content || '';
    const nav = parseNavigationDetails(rawContent);

    if (nav) {
      return (
        <div className="my-2 flex justify-center px-2">
          <a
            href={safeHref(nav.url)}
            target="_blank"
            rel="noopener noreferrer"
            title={`Ouvrir la page consultée par le visiteur :\n${nav.url}`}
            className="group flex max-w-full items-center gap-2 rounded-full border border-mist-300/70 bg-white/80 py-1 pl-1.5 pr-3 text-2xs text-ink-500 shadow-card transition-colors hover:border-lagoon-200 hover:text-ink"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-mist-100 text-ink-500 group-hover:bg-lagoon-50 group-hover:text-lagoon-600">
              <Icon name="globe" className="h-3 w-3" />
            </span>
            <span className="shrink-0">A consulté</span>
            <span className="min-w-0 truncate font-medium text-ink-700 group-hover:text-lagoon-700">
              {nav.title || `${nav.hostname}${nav.pathname || '/'}`}
            </span>
            <span className="shrink-0 tabular-nums">{formatTime(m.created_at)}</span>
            <Icon name="external" className="h-3 w-3 shrink-0 opacity-60" />
          </a>
        </div>
      );
    }

    // ── Carte visuelle riche : Test de débit internet ──────────────────────
    const cleanRaw = stripLeadingEmoji(rawContent);
    if (cleanRaw.startsWith('Rapport Test de débit internet')) {
      const verdictMatch = /Qualité audio\/visio\s*:\s*(.+)/i.exec(rawContent);
      const downMatch = /Débit descendant\s*:\s*([0-9.,]+)\s*Mbps/i.exec(rawContent);
      const upMatch = /Montant\s*:\s*([0-9.,]+)\s*Mbps/i.exec(rawContent);
      const pingMatch = /Latence \(ping\)\s*:\s*([0-9.,]+)\s*ms/i.exec(rawContent);
      const jitterMatch = /Gigue\s*:\s*([0-9.,]+)\s*ms/i.exec(rawContent);
      const lossMatch = /Perte\s*:\s*([0-9.,]+)\s*%/i.exec(rawContent);
      const netMatch = /Réseau\s*:\s*([^\n·]+)/i.exec(rawContent);
      const serverMatch = /Serveur\s*:\s*([^\n·]+)/i.exec(rawContent);

      const verdict = (verdictMatch?.[1] ?? 'Mesuré').trim();
      const down = downMatch ? Number(downMatch[1].replace(',', '.')) : null;
      const up = upMatch ? Number(upMatch[1].replace(',', '.')) : null;
      const ping = pingMatch ? Number(pingMatch[1].replace(',', '.')) : null;
      const isGood = /excellente|bonne|fluide|stable/i.test(verdict);
      const isBad = /faible|instable|insuffisant|lent|mauvaise/i.test(verdict);

      return (
        <div className="my-3 flex justify-center px-2">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-lagoon-50 text-lagoon-600">
                  <Icon name="gauge" className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-bold text-ink">Test de débit internet</p>
                  <p className="text-[11px] text-ink-500">
                    {netMatch ? `${netMatch[1].trim()} · ` : ''}
                    {serverMatch ? `${serverMatch[1].trim()} · ` : ''}
                    {formatTime(m.created_at)}
                  </p>
                </div>
              </div>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                  isGood
                    ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
                    : isBad
                      ? 'border-coral-300/70 bg-coral-50 text-coral-600'
                      : 'border-sun-300/70 bg-sun-50 text-sun-700'
                )}
              >
                <Icon name="wifi" className="h-3 w-3" />
                <span>{netMatch ? `${netMatch[1].trim()} · ${verdict}` : verdict}</span>
              </span>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-1.5 sm:gap-2.5">
              <div className="rounded-xl border border-mist-200/80 bg-mist-50/70 px-1.5 py-2 text-center sm:px-3 sm:py-2.5">
                <p className="text-[11px] font-medium text-ink-500">Download</p>
                <p className="mt-0.5 font-display text-sm font-bold tabular-nums text-ink">
                  {down !== null ? `${down}` : '—'}
                  <span className="ml-1 text-[11px] font-normal text-ink-500">Mbps</span>
                </p>
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-mist-200">
                  <div
                    className={cn('h-full rounded-full', (down ?? 0) >= 15 ? 'bg-lagoon-600' : (down ?? 0) >= 5 ? 'bg-sun-500' : 'bg-coral-500')}
                    style={{ width: `${Math.min(100, Math.max(8, (Math.log10(Math.max(1, down ?? 0) + 1) / Math.log10(501)) * 100))}%` }}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-mist-200/80 bg-mist-50/70 px-1.5 py-2 text-center sm:px-3 sm:py-2.5">
                <p className="text-[11px] font-medium text-ink-500">Upload</p>
                <p className="mt-0.5 font-display text-sm font-bold tabular-nums text-ink">
                  {up !== null ? `${up}` : '—'}
                  <span className="ml-1 text-[11px] font-normal text-ink-500">Mbps</span>
                </p>
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-mist-200">
                  <div
                    className={cn('h-full rounded-full', (up ?? 0) >= 5 ? 'bg-lagoon-600' : (up ?? 0) >= 1.5 ? 'bg-sun-500' : 'bg-coral-500')}
                    style={{ width: `${Math.min(100, Math.max(8, (Math.log10(Math.max(1, up ?? 0) + 1) / Math.log10(251)) * 100))}%` }}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-mist-200/80 bg-mist-50/70 px-1.5 py-2 text-center sm:px-3 sm:py-2.5">
                <p className="text-[11px] font-medium text-ink-500">Ping</p>
                <p className="mt-0.5 font-display text-sm font-bold tabular-nums text-ink">
                  {ping !== null ? `${ping}` : '—'}
                  <span className="ml-1 text-[11px] font-normal text-ink-500">ms</span>
                </p>
                <p className="mt-1 text-[10px] text-ink-400">
                  {jitterMatch ? `Gigue ${jitterMatch[1]} ms` : ping !== null && ping <= 60 ? 'Stable' : 'Élevé'}
                  {lossMatch && Number(lossMatch[1].replace(',', '.')) > 0 ? ` · Perte ${lossMatch[1]} %` : ''}
                </p>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // ── Carte visuelle riche : Test Micro & Caméra ─────────────────────────
    if (cleanRaw.startsWith('Rapport Test Micro & Caméra')) {
      const micLine = /•\s*Micro\s*:\s*([^\n]+)/i.exec(rawContent)?.[1] ?? '';
      const camLine = /•\s*Caméra\s*:\s*([^\n]+)/i.exec(rawContent)?.[1] ?? '';
      const errLine = /•\s*Erreur navigateur\s*:\s*([^\n]+)/i.exec(rawContent)?.[1] ?? '';
      const micList = /Liste micros\s*:\s*([^\n]+)/i.exec(rawContent)?.[1] ?? '';
      const camList = /Liste caméras\s*:\s*([^\n]+)/i.exec(rawContent)?.[1] ?? '';

      const micOk = /Autorisé/i.test(micLine);
      const micBlocked = /Bloqué/i.test(micLine);
      const voiceDetected = /Signal vocal capté|Son capté/i.test(micLine);
      const camOk = /Autorisé/i.test(camLine);
      const camBlocked = /Bloqué/i.test(camLine);
      const activeMic = /Sélectionné\s*:\s*([^·]+)/i.exec(micLine)?.[1]?.trim();
      const activeCam = /Sélectionnée\s*:\s*([^·]+)/i.exec(camLine)?.[1]?.trim();

      return (
        <div className="my-3 flex justify-center px-2">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-lagoon-50 text-lagoon-600">
                  <Icon name="mic" className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-bold text-ink">Diagnostic Micro &amp; Caméra</p>
                  <p className="text-[11px] text-ink-500">Test effectué côté correspondant · {formatTime(m.created_at)}</p>
                </div>
              </div>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                  micOk && camOk
                    ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
                    : micBlocked || camBlocked
                      ? 'border-coral-300/70 bg-coral-50 text-coral-600'
                      : 'border-sun-300/70 bg-sun-50 text-sun-700'
                )}
              >
                <Icon name={micOk && camOk ? 'check' : 'alert'} className="h-3 w-3" />
                <span>{micOk && camOk ? 'Matériel prêt · OK' : micBlocked || camBlocked ? 'Accès bloqué' : 'À vérifier'}</span>
              </span>
            </div>

            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-mist-200/80 bg-mist-50/70 p-3">
                <div className="flex items-center gap-2">
                  <Icon name="mic" className="h-3.5 w-3.5 shrink-0 text-ink-600" />
                  <p className="truncate text-xs font-semibold text-ink" title={activeMic || micList}>
                    {activeMic || (micList ? micList.split('|')[0]?.trim() : 'Microphone')}
                  </p>
                </div>
                <p className={cn('mt-1 pl-5 text-[11px] font-medium', micOk ? 'text-lagoon-700' : micBlocked ? 'text-coral-600' : 'text-ink-500')}>
                  {micOk ? (voiceDetected ? 'Autorisé · Prêt (voix captée)' : 'Autorisé · Prêt') : micBlocked ? 'Bloqué' : 'À demander'}
                </p>
              </div>

              <div className="rounded-xl border border-mist-200/80 bg-mist-50/70 p-3">
                <div className="flex items-center gap-2">
                  <Icon name="video" className="h-3.5 w-3.5 shrink-0 text-ink-600" />
                  <p className="truncate text-xs font-semibold text-ink" title={activeCam || camList}>
                    {activeCam || (camList ? camList.split('|')[0]?.trim() : 'Caméra')}
                  </p>
                </div>
                <p className={cn('mt-1 pl-5 text-[11px] font-medium', camOk ? 'text-lagoon-700' : camBlocked ? 'text-coral-600' : 'text-ink-500')}>
                  {camOk ? 'Autorisée · Prête' : camBlocked ? 'Bloquée' : 'À demander'}
                </p>
              </div>
            </div>

            {errLine && (
              <div className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-coral-300/70 bg-coral-50 px-3 py-2 text-[11px] font-medium text-coral-600">
                <Icon name="alert" className="h-3.5 w-3.5 shrink-0" />
                <span>Erreur navigateur : {errLine}</span>
              </div>
            )}
          </div>
        </div>
      );
    }

    // ── Carte visuelle riche : Résumé technique / Diagnostic navigateur ────
    if (cleanRaw.startsWith('Diagnostic technique reçu')) {
      const detail = cleanRaw.replace(/^Diagnostic technique reçu\s*/i, '').replace(/^\(/, '').replace(/\)\.?\s*$/, '');
      return (
        <div className="my-3 flex justify-center px-2">
          <div className="flex w-full max-w-lg items-center gap-3 rounded-2xl border border-mist-200 bg-white px-4 py-3 shadow-card">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-aurora-100/70 text-aurora-600">
              <Icon name="sparkles" className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-ink">Résumé technique (IA Copilot)</p>
              <p className="mt-0.5 truncate text-[11px] text-ink-500" title={detail}>
                {detail || cleanRaw}
              </p>
            </div>
            <span className="shrink-0 text-[11px] tabular-nums text-ink-400">{formatTime(m.created_at)}</span>
          </div>
        </div>
      );
    }

    const displaySystem = cleanRaw.replace(/✓/g, '').trim() || rawContent;
    const evIcon = systemEventIcon(displaySystem);

    return (
      <div className={cn('flex flex-col items-center px-4', prevIsSystem ? 'pb-1.5' : 'my-1.5')}>
        {prevIsSystem && <span aria-hidden className="mb-1.5 h-3 w-px bg-mist-200" />}
        <div className="inline-flex max-w-full items-center gap-2 text-center text-xs text-ink-600">
          <Icon name={evIcon} className="h-3.5 w-3.5 shrink-0 text-ink-400" />
          <span className="min-w-0 truncate sm:whitespace-normal">{displaySystem}</span>
          <span className="shrink-0 tabular-nums text-ink-400">· {formatTime(m.created_at)}</span>
        </div>
      </div>
    );
  }

  const isAgent = m.sender === 'agent' && !m.internal_note;
  const isNote = m.internal_note;
  const isBot = m.sender === 'bot';
  const isVisitor = m.sender === 'visitor';

  const hasTouchActions =
    !editing &&
    ((isNote && (Boolean(onReplyNote) || canManage)) ||
      isVisitor ||
      (isAgent && (canManage || Boolean(onSaveCanned))));

  function cancelLongPress() {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchStartPosRef.current = null;
  }

  function handleBubbleTouchStart(e: React.TouchEvent) {
    if (!hasTouchActions || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('a, button, video, input, textarea')) return;
    const t = e.touches[0];
    touchStartPosRef.current = { x: t.clientX, y: t.clientY };
    cancelLongPress();
    touchStartPosRef.current = { x: t.clientX, y: t.clientY };
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      touchStartPosRef.current = null;
      try {
        navigator.vibrate?.(12);
      } catch {}
      setTouchMenuOpen(true);
    }, 420);
  }

  function handleBubbleTouchMove(e: React.TouchEvent) {
    const start = touchStartPosRef.current;
    if (!start || !longPressTimerRef.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) {
      cancelLongPress();
    }
  }

  async function handleTranslate() {
    if (translatedText) {
      setTranslatedText(null);
      return;
    }
    setTranslating(true);
    setTranslateError(false);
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
      } else {
        setTranslateError(true);
      }
    } catch {
      // Message en ligne plutôt qu'une alerte bloquante du navigateur.
      setTranslateError(true);
    } finally {
      setTranslating(false);
    }
  }

  const parsedMedia = !editing && !m.content_html && m.content ? parseMarkdownMedia(m.content) : null;

  const body = editing ? (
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
        // Assaini AUSSI au rendu (liste blanche, même code que le serveur) : un
        // contenu arrivé par un autre chemin que l'API ne peut rien exécuter.
        <div className="rich-content" dangerouslySetInnerHTML={{ __html: sanitizeHtml(m.content_html) }} />
      ) : parsedMedia ? (
        <>
          {parsedMedia.text && <p className="whitespace-pre-wrap">{parsedMedia.text}</p>}
          {parsedMedia.images.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {parsedMedia.images.map((img, idx) => (
                <a key={idx} href={img.url} target="_blank" rel="noopener noreferrer" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img.url}
                    alt={img.alt || 'Image'}
                    loading="lazy"
                    className="max-h-48 max-w-[240px] rounded-xl border border-mist-300 bg-white object-contain"
                  />
                </a>
              ))}
            </div>
          )}
        </>
      ) : null}
      {m.attachments && m.attachments.length > 0 && <AttachmentList attachments={m.attachments} light={isAgent} />}
    </>
  );

  const touchSheet =
    touchMenuOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setTouchMenuOpen(false);
            }}
            className="fixed inset-0 z-[85] flex items-end justify-center bg-ink-950/50 backdrop-blur-[2px] animate-fade-in"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Actions sur le message"
              className="w-full max-w-md rounded-t-2xl border-t border-mist-200 bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-panel animate-slide-up"
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-mist-300" aria-hidden />
              <p className="mb-3 line-clamp-2 rounded-xl bg-mist-50 px-3 py-2 text-xs text-ink-600">
                {htmlEnTexte(m.content_html || m.content || '') || 'Pièce jointe'}
              </p>
              <div className="space-y-1">
                {isNote && onReplyNote && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setTouchMenuOpen(false);
                      onReplyNote(m);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink transition-colors active:bg-mist-100"
                  >
                    <Icon name="reply" className="h-4 w-4 text-sun-600" />
                    <span>Répondre en note interne</span>
                  </button>
                )}
                {isVisitor && (
                  <button
                    type="button"
                    disabled={translating}
                    onClick={() => {
                      setTouchMenuOpen(false);
                      void handleTranslate();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink transition-colors active:bg-mist-100"
                  >
                    <Icon name="globe" className="h-4 w-4 text-lagoon-600" />
                    <span>{translatedText ? 'Masquer la traduction' : 'Traduire en français'}</span>
                  </button>
                )}
                {canManage && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setTouchMenuOpen(false);
                      onStartEdit?.(m);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink transition-colors active:bg-mist-100"
                  >
                    <Icon name="edit" className="h-4 w-4 text-lagoon-600" />
                    <span>Modifier le message</span>
                  </button>
                )}
                {isAgent && onSaveCanned && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setTouchMenuOpen(false);
                      onSaveCanned(m);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-ink transition-colors active:bg-mist-100"
                  >
                    <Icon name="canned" className="h-4 w-4 text-ink-500" />
                    <span>Enregistrer comme modèle</span>
                  </button>
                )}
                {canManage && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setTouchMenuOpen(false);
                      onDelete?.(m);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-coral-600 transition-colors active:bg-coral-50"
                  >
                    <Icon name="trash" className="h-4 w-4" />
                    <span>Supprimer le message</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setTouchMenuOpen(false)}
                className="mt-3 w-full rounded-xl bg-mist-100 py-2.5 text-xs font-semibold text-ink-700 active:bg-mist-200"
              >
                Annuler
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  /* ── Note interne ──────────────────────────────────────────────────────── */
  if (isNote) {
    return (
      <div className="group my-2 flex justify-end">
        <div
          onTouchStart={handleBubbleTouchStart}
          onTouchMove={handleBubbleTouchMove}
          onTouchEnd={cancelLongPress}
          onTouchCancel={cancelLongPress}
          className="w-full max-w-[min(88%,640px)] rounded-xl border border-sun-300/70 bg-sun-50 px-3.5 py-2.5 shadow-card select-none sm:select-text"
        >
          <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs">
            <span className="inline-flex items-center gap-1 font-semibold text-sun-700">
              <Icon name="lock" className="h-3 w-3" />
              Note interne
            </span>
            <span className="text-sun-700">· visible par l’équipe uniquement</span>
            {m.agent_name && <span className="font-medium text-ink-600">{m.agent_name}</span>}
            <span className="ml-auto flex items-center gap-1.5 tabular-nums text-ink-500">
              {m.edited_at && (
                <span className="italic" title={`Modifiée le ${new Date(m.edited_at).toLocaleString('fr-FR')}`}>
                  modifiée
                </span>
              )}
              {formatTime(m.created_at)}
            </span>
          </div>
          <div className="text-ui text-ink [&_blockquote]:mb-2 [&_blockquote]:rounded-r-lg [&_blockquote]:border-l-2 [&_blockquote]:border-sun-500 [&_blockquote]:bg-white/80 [&_blockquote]:px-2.5 [&_blockquote]:py-1.5 [&_blockquote]:text-xs [&_blockquote]:text-ink-600">
            {body}
          </div>
          {!editing && (onReplyNote || canManage) && (
            <div className="mt-2 hidden flex-wrap items-center justify-end gap-3 text-2xs [@media(hover:hover)]:flex">
              {onReplyNote && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onReplyNote(m)}
                  className="inline-flex items-center gap-1 rounded-md border border-sun-300/70 bg-white px-2 py-0.5 font-semibold text-sun-700 transition-colors hover:bg-sun-100 disabled:opacity-40"
                  title="Répondre en note interne (jamais visible par le correspondant)"
                >
                  <Icon name="reply" className="h-3 w-3" />
                  <span>Répondre</span>
                </button>
              )}
              {canManage && (
                <span className={cn('inline-flex items-center gap-3', HOVER_REVEAL)}>
                  <MessageActions m={m} onStartEdit={onStartEdit} onDelete={onDelete} busy={busy} dark={false} />
                </span>
              )}
            </div>
          )}
        </div>
        {touchSheet}
      </div>
    );
  }

  /* ── Bulles visiteur / bot / conseiller ────────────────────────────────── */
  const isCsat = typeof feedback === 'string' && feedback.startsWith('csat:');
  const csatRating = isCsat && feedback ? feedback.split(':')[1] : null;
  const csatComment = isCsat && feedback && feedback.split(':').length > 2 ? feedback.split(':').slice(2).join(':') : null;

  return (
    <div
      className={cn(
        'group flex items-end gap-2',
        groupedWithPrev ? 'pt-0.5' : 'pt-2',
        groupedWithNext ? 'pb-0.5' : 'pb-1',
        isAgent ? 'justify-end' : 'justify-start'
      )}
    >
      {isBot && (
        <div className={cn('w-[26px] shrink-0', groupedWithNext ? 'mb-0' : 'mb-5')}>
          {!groupedWithNext && <BotOrb size={26} glow={false} />}
        </div>
      )}
      {isVisitor && <span className="hidden w-[26px] shrink-0 sm:block" aria-hidden />}

      <div className={cn('flex min-w-0 max-w-[85%] flex-col sm:max-w-[72%]', isAgent ? 'items-end' : 'items-start')}>
        {isBot && !groupedWithPrev && (
          <span className="mb-1 inline-flex items-center gap-1 pl-1 text-2xs font-medium text-aurora-600">
            <Icon name="sparkles" className="h-3 w-3" />
            Lumi · assistant IA
          </span>
        )}

        <div
          onTouchStart={handleBubbleTouchStart}
          onTouchMove={handleBubbleTouchMove}
          onTouchEnd={cancelLongPress}
          onTouchCancel={cancelLongPress}
          className={cn(
            'relative max-w-full rounded-2xl px-3.5 py-2.5 text-ui',
            hasTouchActions && 'select-none sm:select-text',
            isAgent && 'rounded-br-md bg-lagoon-600 text-white shadow-[0_1px_2px_rgba(8,22,36,0.12)]',
            isBot && 'rounded-bl-md border border-aurora-300/60 bg-white text-ink shadow-card',
            isVisitor && 'rounded-bl-md border border-mist-300/70 bg-white text-ink shadow-card'
          )}
        >
          {body}

          {(translatedText || autoTranslated?.text) && (
            <div className="mt-2.5 animate-fade-in rounded-lg border border-aurora-300/60 bg-aurora-100/60 px-2.5 py-2 text-ui text-ink">
              <div className="mb-1 flex items-center justify-between gap-2 text-2xs font-medium text-aurora-600">
                <span className="inline-flex items-center gap-1">
                  <Icon name="globe" className="h-3 w-3" />
                  {translatedText
                    ? `Traduction IA · ${detectedLang} → français`
                    : `Traduit auto · ${autoTranslated?.lang || 'Auto'} → français`}
                </span>
                {translatedText && (
                  <button
                    type="button"
                    onClick={() => setTranslatedText(null)}
                    aria-label="Masquer la traduction"
                    className="flex h-5 w-5 items-center justify-center rounded text-ink-500 hover:bg-white hover:text-ink"
                  >
                    <Icon name="close" className="h-3 w-3" />
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap">{translatedText || autoTranslated?.text}</p>
            </div>
          )}
        </div>

        {/* Méta : heure, état, actions — sous la bulle pour ne pas l'alourdir. */}
        <div className={cn('mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-2xs text-ink-500', isAgent && 'justify-end')}>
          {isAgent && m.agent_name && <span>{m.agent_name}</span>}
          <span className="tabular-nums">{formatTime(m.created_at)}</span>
          {isAgent && (() => {
            const state = deliveryState ?? (m.id.startsWith('tmp-') ? 'sending' : readByVisitor ? 'read' : 'sent');
            return (
              <span
                className={cn(
                  'inline-flex items-center gap-1 font-semibold',
                  state === 'read' ? 'text-lagoon-700' : state === 'delivered' ? 'text-ink-600' : 'text-ink-400'
                )}
                title={
                  state === 'read'
                    ? `Lu par le correspondant${visitorReadAt ? ` à ${formatTime(visitorReadAt)}` : ''} (visible uniquement par vous)`
                    : state === 'delivered'
                      ? `Reçu sur l’appareil du correspondant${visitorDeliveredAt ? ` à ${formatTime(visitorDeliveredAt)}` : ''} (non encore ouvert)`
                      : state === 'sending'
                        ? 'Envoi en cours'
                        : 'Envoyé au serveur (en attente de réception)'
                }
              >
                {state === 'sending' ? (
                  'Envoi…'
                ) : state === 'read' ? (
                  <>
                    <Icon name="check-double" className="h-3.5 w-3.5 text-lagoon-600" />
                    <span>Lu</span>
                  </>
                ) : state === 'delivered' ? (
                  <>
                    <Icon name="check-double" className="h-3.5 w-3.5 text-ink-500" />
                    <span>Reçu</span>
                  </>
                ) : (
                  <>
                    <Icon name="check" className="h-3 w-3" />
                    <span>Envoyé</span>
                  </>
                )}
              </span>
            );
          })()}
          {isAgent && m.edited_at && (
            <span className="italic" title={`Modifié le ${new Date(m.edited_at).toLocaleString('fr-FR')}`}>
              modifié
            </span>
          )}
          {isBot && m.decision_trace && (
            <button
              type="button"
              aria-expanded={traceOpen}
              onClick={() => setTraceOpen((v) => !v)}
              className="inline-flex items-center gap-1 font-medium text-lagoon-700 hover:underline"
            >
              <Icon name="info" className="h-3 w-3" />
              <span>Pourquoi cette réponse ?</span>
            </button>
          )}
          {isBot && feedback === 'up' && (
            <span className="inline-flex items-center gap-0.5 font-medium text-lagoon-700">
              <Icon name="check" className="h-3 w-3" />
              Jugée utile
            </span>
          )}
          {isBot && feedback === 'down' && (
            <span className="inline-flex items-center gap-0.5 font-medium text-coral-600">
              <Icon name="alert" className="h-3 w-3" />
              Jugée peu utile
            </span>
          )}
          {isCsat && (
            <span className="inline-flex items-center gap-1 rounded-md border border-sun-300/60 bg-sun-50 px-1.5 font-medium text-sun-700">
              <Icon name="star" className="h-3 w-3" />
              Satisfaction {csatRating}/5
              {csatComment && <span className="font-normal italic">· « {csatComment} »</span>}
            </span>
          )}

          {isVisitor && (
            <button
              type="button"
              onClick={handleTranslate}
              disabled={translating}
              className={cn('inline-flex items-center gap-1 font-medium text-lagoon-700 hover:underline', HOVER_REVEAL)}
              title="Traduire ce message en français avec l’IA"
            >
              <Icon name="globe" className="h-3 w-3" />
              {translating ? 'Traduction…' : translatedText ? 'Masquer la traduction' : 'Traduire'}
            </button>
          )}
          {translateError && <span className="text-coral-600">Traduction impossible.</span>}

          {isAgent && !editing && (canManage || onSaveCanned) && (
            <span className={cn('inline-flex items-center gap-3', HOVER_REVEAL)}>
              {canManage && <MessageActions m={m} onStartEdit={onStartEdit} onDelete={onDelete} busy={busy} dark={false} />}
              {onSaveCanned && (
                <button
                  type="button"
                  onClick={() => onSaveCanned(m)}
                  className="inline-flex items-center gap-1 font-medium text-ink-500 transition-colors hover:text-lagoon-700 hover:underline"
                  title="Enregistrer comme modèle de réponse prédéfinie"
                >
                  <Icon name="canned" className="h-3 w-3" />
                  <span>Modèle</span>
                </button>
              )}
            </span>
          )}
        </div>
        {isBot && m.decision_trace && traceOpen && (
          <div className="mt-1.5 rounded-xl border border-mist-200 bg-mist-50 px-3 py-2 text-2xs text-ink-600">
            <div className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
              {m.decision_trace.rule_name ? (
                <>
                  <span className="rounded bg-lagoon-50 px-1.5 py-0.5 text-[10px] font-bold text-lagoon-700">
                    {m.decision_trace.rule_position ? `Règle #${Math.max(1, Math.round(m.decision_trace.rule_position / 10))}` : 'Règle'}
                  </span>
                  <span>{m.decision_trace.rule_name}</span>
                </>
              ) : m.decision_trace.workflow_name ? (
                <span>Parcours : {m.decision_trace.workflow_name}</span>
              ) : (
                <span>
                  {m.decision_trace.kind === 'smalltalk'
                    ? 'Réponse conversationnelle directe'
                    : m.decision_trace.kind === 'diagnostic'
                      ? 'Déclenchement d’un diagnostic'
                      : m.decision_trace.kind === 'escalate'
                        ? 'Transfert à un conseiller'
                        : 'Réponse via la base de connaissances (règle par défaut)'}
                </span>
              )}
              {typeof m.decision_trace.latency_ms === 'number' && (
                <span className="ml-auto tabular-nums text-ink-400">{m.decision_trace.latency_ms} ms</span>
              )}
            </div>

            {m.decision_trace.matched_conditions && m.decision_trace.matched_conditions.length > 0 && (
              <p className="mt-1 text-ink-500">
                Conditions : {m.decision_trace.matched_conditions.join(' · ')}
              </p>
            )}

            {m.decision_trace.escalation_reason && (
              <p className="mt-1 text-sun-700">
                Motif : {formatEscalationReason(m.decision_trace.escalation_reason)}
              </p>
            )}

            {m.decision_trace.articles && m.decision_trace.articles.length > 0 && (
              <div className="mt-1.5 space-y-0.5 border-t border-mist-200 pt-1.5">
                <p className="font-semibold text-ink-700">Articles lus :</p>
                {m.decision_trace.articles.map((art) => (
                  <p key={art.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{art.title}</span>
                    <span className="shrink-0 font-mono text-ink-500">{Math.round(art.score * 100)} %</span>
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {isAgent && (
        <div className="mb-5 shrink-0">
          <Avatar name={m.agent_name ?? 'Agent'} size={26} />
        </div>
      )}
      {touchSheet}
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
    <div className="w-full min-w-[min(240px,70vw)] space-y-2 rounded-xl bg-white p-2.5 text-ink shadow-card">
      <div className="flex items-center gap-0.5">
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
        className="rich-content min-h-[64px] w-full overflow-y-auto rounded-lg border border-mist-300 bg-white px-3 py-2 text-ui text-ink outline-none focus:border-lagoon-500 focus:ring-[3px] focus:ring-lagoon-500/15"
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-2xs text-ink-500">Ctrl/Cmd + Entrée pour enregistrer · Échap pour annuler</span>
        <button
          type="button"
          onClick={onCancel}
          className="h-7 rounded-md border border-mist-300 bg-white px-2.5 text-xs font-medium text-ink-600 transition-colors hover:bg-mist-50"
        >
          Annuler
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={busy || empty}
          className="h-7 rounded-md bg-lagoon-600 px-2.5 text-xs font-medium text-white transition-colors hover:bg-lagoon-700 disabled:opacity-40"
        >
          {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </div>
  );
}

/** Bouton de mise en forme de l'éditeur : n'arrache pas la sélection au clic. */
function EditToolButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="flex h-7 min-w-7 items-center justify-center rounded-md px-1 text-ink-600 transition-colors hover:bg-mist-100 hover:text-ink"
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
          'inline-flex items-center gap-1 font-medium transition-colors hover:underline disabled:opacity-40',
          dark ? 'text-white/85 hover:text-white' : 'text-lagoon-700'
        )}
        title="Modifier ce message : la correction est répercutée chez le correspondant"
      >
        <Icon name="edit" className="h-3 w-3" />
        Modifier
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => onDelete?.(m)}
        className={cn(
          'inline-flex items-center gap-1 font-medium transition-colors hover:underline disabled:opacity-40',
          dark ? 'text-white/85 hover:text-coral-300' : 'text-coral-600'
        )}
        title="Supprimer ce message : il disparaît aussi chez le correspondant"
      >
        <Icon name="trash" className="h-3 w-3" />
        Supprimer
      </button>
    </>
  );
}

function AttachmentList({ attachments, light }: { attachments: Attachment[]; light: boolean }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5 first:mt-0">
      {attachments.map((a) => {
        const isImage = (a.mime_type ?? '').startsWith('image/');
        const isVideo = (a.mime_type ?? '').startsWith('video/');
        if (isImage && a.url) {
          return (
            <a key={a.id} href={safeHref(a.url)} target="_blank" rel="noopener noreferrer" className="block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={a.url}
                alt={a.file_name ?? 'Pièce jointe'}
                className="max-h-40 max-w-[220px] rounded-lg border border-black/10 object-cover"
              />
            </a>
          );
        }
        if (isVideo && a.url) {
          return (
            <div key={a.id} className="w-full max-w-[300px] overflow-hidden rounded-lg border border-black/10 bg-ink-950">
              <video src={a.url} controls playsInline preload="metadata" className="max-h-48 w-full" />
            </div>
          );
        }
        return (
          <a
            key={a.id}
            href={safeHref(a.url) ?? '#'}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              'inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors',
              light ? 'border-white/30 text-white hover:bg-white/10' : 'border-mist-300 bg-mist-50 text-ink-700 hover:bg-mist-100'
            )}
          >
            <Icon name="paperclip" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{a.file_name ?? 'Fichier'}</span>
          </a>
        );
      })}
    </div>
  );
}
