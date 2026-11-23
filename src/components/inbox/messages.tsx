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
import { BotOrb } from '@/components/widget/parts';
import { Icon } from '@/components/icons';
import { cn, formatTime } from '@/lib/utils';
import { parseNavigationDetails, safeHref } from '@/lib/safe-url';
import { sanitizeHtml } from '@/lib/sanitize';
import type { Attachment, Message } from '@/lib/types';
import { Avatar } from './parts';

/** Texte exploitable d'un HTML — sert à refuser un message vide (balises seules). */
export function htmlEnTexte(html: string): string {
  return html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .trim();
}

/** Actions secondaires : révélées au survol, toujours visibles au toucher. */
const HOVER_REVEAL =
  'opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100';

export function MessageRow({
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
  busy = false,
  groupedWithPrev = false,
  groupedWithNext = false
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
  groupedWithPrev?: boolean;
  groupedWithNext?: boolean;
}) {
  const [translatedText, setTranslatedText] = useState<string | null>(null);
  const [detectedLang, setDetectedLang] = useState<string>('Auto');
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState(false);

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

    return (
      <div className="my-2 flex justify-center px-4">
        <span className="max-w-full rounded-full bg-mist-200/60 px-3 py-1 text-center text-2xs text-ink-600">
          {rawContent}
          <span className="ml-1.5 tabular-nums text-ink-500">{formatTime(m.created_at)}</span>
        </span>
      </div>
    );
  }

  const isAgent = m.sender === 'agent' && !m.internal_note;
  const isNote = m.internal_note;
  const isBot = m.sender === 'bot';
  const isVisitor = m.sender === 'visitor';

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
      ) : m.content ? (
        <p className="whitespace-pre-wrap">{m.content}</p>
      ) : null}
      {m.attachments && m.attachments.length > 0 && <AttachmentList attachments={m.attachments} light={isAgent} />}
    </>
  );

  /* ── Note interne ──────────────────────────────────────────────────────── */
  if (isNote) {
    return (
      <div className="group my-2 flex justify-end">
        <div className="w-full max-w-[min(88%,640px)] rounded-xl border border-sun-300/70 bg-sun-50 px-3.5 py-2.5 shadow-card">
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
          <div className="text-ui text-ink">{body}</div>
          {canManage && !editing && (
            <div className={cn('mt-1.5 flex justify-end gap-3 text-2xs', HOVER_REVEAL)}>
              <MessageActions m={m} onStartEdit={onStartEdit} onDelete={onDelete} busy={busy} dark={false} />
            </div>
          )}
        </div>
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
      {isVisitor && <span className="w-[26px] shrink-0" aria-hidden />}

      <div className={cn('flex min-w-0 max-w-[85%] flex-col sm:max-w-[72%]', isAgent ? 'items-end' : 'items-start')}>
        {isBot && !groupedWithPrev && (
          <span className="mb-1 inline-flex items-center gap-1 pl-1 text-2xs font-medium text-aurora-600">
            <Icon name="sparkles" className="h-3 w-3" />
            Lumi · assistant IA
          </span>
        )}

        <div
          className={cn(
            'relative max-w-full rounded-2xl px-3.5 py-2.5 text-ui',
            isAgent && 'rounded-br-md bg-lagoon-600 text-white shadow-[0_1px_2px_rgba(8,22,36,0.12)]',
            isBot && 'rounded-bl-md border border-aurora-300/60 bg-white text-ink shadow-card',
            isVisitor && 'rounded-bl-md border border-mist-300/70 bg-white text-ink shadow-card'
          )}
        >
          {body}

          {translatedText && (
            <div className="mt-2.5 animate-fade-in rounded-lg border border-aurora-300/60 bg-aurora-100/60 px-2.5 py-2 text-ui text-ink">
              <div className="mb-1 flex items-center justify-between gap-2 text-2xs font-medium text-aurora-600">
                <span className="inline-flex items-center gap-1">
                  <Icon name="globe" className="h-3 w-3" />
                  Traduction IA · {detectedLang} → français
                </span>
                <button
                  type="button"
                  onClick={() => setTranslatedText(null)}
                  aria-label="Masquer la traduction"
                  className="flex h-5 w-5 items-center justify-center rounded text-ink-500 hover:bg-white hover:text-ink"
                >
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </div>
              <p className="whitespace-pre-wrap">{translatedText}</p>
            </div>
          )}
        </div>

        {/* Méta : heure, état, actions — sous la bulle pour ne pas l'alourdir. */}
        <div className={cn('mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-2xs text-ink-500', isAgent && 'justify-end')}>
          {isAgent && m.agent_name && <span>{m.agent_name}</span>}
          <span className="tabular-nums">{formatTime(m.created_at)}</span>
          {isAgent && m.edited_at && (
            <span className="italic" title={`Modifié le ${new Date(m.edited_at).toLocaleString('fr-FR')}`}>
              modifié
            </span>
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

          {isAgent && !editing && (canManage || onMakeArticle) && (
            <span className={cn('inline-flex items-center gap-3', HOVER_REVEAL)}>
              {canManage && <MessageActions m={m} onStartEdit={onStartEdit} onDelete={onDelete} busy={busy} dark={false} />}
              {onMakeArticle && (
                <button
                  type="button"
                  onClick={() => onMakeArticle(m)}
                  className="inline-flex items-center gap-1 font-medium text-lagoon-700 hover:underline"
                  title="Enregistrer cette réponse dans la base de connaissances"
                >
                  <Icon name="knowledge" className="h-3 w-3" />
                  En faire un article
                </button>
              )}
            </span>
          )}
        </div>
      </div>

      {isAgent && (
        <div className="mb-5 shrink-0">
          <Avatar name={m.agent_name ?? 'Agent'} size={26} />
        </div>
      )}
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
    <div className="min-w-[260px] space-y-2 rounded-xl bg-white p-2.5 text-ink shadow-card">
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
