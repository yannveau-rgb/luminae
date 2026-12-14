'use client';

/**
 * Zone de rédaction agent haute performance :
 * Éditeur riche adaptable (auto-extensible + mode grand confort),
 * insertion rapide de variables/réponses (/), pièces jointes,
 * notes internes sécurisées, statistiques de frappe et raccourcis.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { VideoClipButton } from './video-clip-button';
import { cn } from '@/lib/utils';
import { decodeCannedContent, type CannedMediaItem } from '@/lib/canned-format';
import { sanitizeHtml } from '@/lib/sanitize';
import { formatTicketRef } from '@/lib/support-helpers';
import type { CannedResponse } from '@/lib/types';

type EnrichedCanned = CannedResponse & { media?: CannedMediaItem[] };

const MAX_MESSAGE_CHARS = 4000;

export interface ComposerHandle {
  /** Insère du texte au niveau du curseur (utilisé par le Copilot). */
  insertText: (text: string) => void;
  /** Retourne le texte brut du brouillon en cours (pour reformulation Copilot). */
  getText: () => string;
  focus: () => void;
}

export interface PendingAttachment {
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
}

interface ComposerProps {
  conversationId: string;
  botId?: string | null;
  visitorName: string;
  visitorEmail?: string | null;
  visitorCompany?: string | null;
  visitorPageUrl?: string | null;
  /** Numéro de ticket (affiché à l'écran) : sert à la variable {{ticket}}. */
  ticketNumber?: number | null;
  agentName: string;
  noteMode: boolean;
  onToggleNoteMode?: (note: boolean) => void;
  replyingToNote?: { id: string; author: string; excerpt: string } | null;
  onCancelReplyNote?: () => void;
  onRunCopilot?: () => void;
  copilotBusy?: boolean;
  sending: boolean;
  onSubmit: (payload: { contentHtml: string; attachments: PendingAttachment[] }) => Promise<boolean> | boolean | void;
  onSubmitAndResolve?: (payload: { contentHtml: string; attachments: PendingAttachment[] }) => Promise<boolean> | boolean | void;
  team?: Array<{ id: string; full_name: string | null }>;
  onTyping: (on: boolean) => void;
}

const DRAFT_PREFIX = 'luminae:conv-draft:';

/** Résout les variables dynamiques ({{contact}}, {{agent}}, {{ticket}}, {{email}}, {{entreprise}}, {{page}}) d'une réponse prédéfinie. */
function resolveVariables(
  content: string | null | undefined,
  vars: { contact: string; agent: string; ticket: string; email: string; entreprise: string; page: string }
): string {
  if (!content || typeof content !== 'string') return '';
  return content
    .replace(/\{\{\s*(contact|nom|name)\s*\}\}/gi, vars.contact)
    .replace(/\{\{\s*agent\s*\}\}/gi, vars.agent)
    .replace(/\{\{\s*(ticket|ref|reference)\s*\}\}/gi, vars.ticket)
    .replace(/\{\{\s*email\s*\}\}/gi, vars.email)
    .replace(/\{\{\s*(entreprise|company|societe)\s*\}\}/gi, vars.entreprise)
    .replace(/\{\{\s*(page|url)\s*\}\}/gi, vars.page);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
    conversationId,
    botId,
    visitorName,
    visitorEmail,
    visitorCompany,
    visitorPageUrl,
    ticketNumber,
    agentName,
    noteMode,
    onToggleNoteMode,
    replyingToNote,
    onCancelReplyNote,
    onRunCopilot,
    copilotBusy,
    sending,
    onSubmit,
    onSubmitAndResolve,
    team,
    onTyping
  },
  ref
) {
  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [draggingOver, setDraggingOver] = useState(false);
  const [empty, setEmpty] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [showFormatting, setShowFormatting] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');

  // Réponses prédéfinies
  const [canned, setCanned] = useState<EnrichedCanned[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const cannedSearchRef = useRef<HTMLInputElement>(null);

  // Insertion rapide d'article de la base de connaissances (/kb — publics + procédures internes)
  const [kbOpen, setKbOpen] = useState(false);
  const [kbQuery, setKbQuery] = useState('');
  const [kbArticles, setKbArticles] = useState<
    Array<{ id: string; title: string; content?: string; category: string | null; tags?: string[]; audiences?: string[] }>
  >([]);
  const kbLoadedForBotRef = useRef<string | null>(null);

  // Liens et uploads
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [charCount, setCharCount] = useState(0);

  // Dictée vocale « gérée par IA » : enregistrement → transcription Mistral
  // (Voxtral, UE) + nettoyage LLM. L'audio n'est jamais conservé.
  const [isRecording, setIsRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const micStreamRef = useRef<MediaStream | null>(null);
  const maxRecordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetch('/api/agent/canned', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setCanned(j.canned ?? []))
      .catch(() => {});
  }, []);

  // Conversation courante, lue après un `await` : un upload lancé dans A et
  // terminé après passage à B ne doit pas ajouter sa pièce jointe à B.
  const currentConvRef = useRef(conversationId);
  useEffect(() => {
    currentConvRef.current = conversationId;
  }, [conversationId]);

  // Restauration / isolation du brouillon par conversation (empêche toute fuite entre deux tickets).
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    let restored = '';
    try {
      restored = sessionStorage.getItem(`${DRAFT_PREFIX}${conversationId}`) ?? '';
    } catch {}
    el.innerHTML = restored;
    const len = (el.textContent ?? '').trim().length;
    setEmpty(len === 0);
    setCharCount(len);
    setAttachments([]);
    setUploadError(null);
    setPickerOpen(false);
    setMentionOpen(false);
  }, [conversationId]);

  const saveDraft = useCallback(
    (html: string, textLen: number) => {
      try {
        const key = `${DRAFT_PREFIX}${conversationId}`;
        if (textLen > 0) sessionStorage.setItem(key, html);
        else sessionStorage.removeItem(key);
      } catch {}
    },
    [conversationId]
  );

  // Libère le micro et le MediaRecorder si le composant est démonté en cours d'enregistrement.
  useEffect(() => {
    return () => {
      const rec = mediaRecorderRef.current;
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {}
      }
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (maxRecordTimerRef.current) clearTimeout(maxRecordTimerRef.current);
    };
  }, []);

  const syncEmpty = useCallback(() => {
    const el = editorRef.current;
    const text = el?.textContent ?? '';
    const len = text.length;
    setCharCount(len);
    setEmpty(!el || len === 0);
  }, []);

  const insertTextAtCursor = useCallback(
    (textToInsert: string) => {
      const el = editorRef.current;
      if (!el || !textToInsert) return;
      el.focus();
      const sel = window.getSelection();
      if (sel && (sel.rangeCount === 0 || !el.contains(sel.getRangeAt(0).startContainer))) {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      const before = el.textContent ?? '';
      const ok = document.execCommand('insertText', false, textToInsert);
      if (!ok || (el.textContent ?? '') === before) {
        el.appendChild(document.createTextNode(textToInsert));
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
      syncEmpty();
      // Sans cela, un texte inséré (Copilot, dictée, extrait) était perdu au
      // changement de conversation faute de brouillon enregistré.
      saveDraft(el.innerHTML, (el.textContent ?? '').trim().length);
    },
    [syncEmpty, saveDraft]
  );

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {}
    }
  }, []);

  async function transcribeBlob(blob: Blob) {
    setTranscribing(true);
    try {
      const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm';
      const fd = new FormData();
      fd.append('audio', blob, `dictee.${ext}`);
      const res = await fetch('/api/agent/transcribe', { method: 'POST', body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUploadError(j.error ?? 'La transcription a échoué.');
        return;
      }
      const text = (j.text ?? '').trim();
      if (text) {
        const current = (editorRef.current?.textContent ?? '').trim();
        insertTextAtCursor(`${current.length > 0 ? ' ' : ''}${text}`);
        onTyping(true);
      }
    } catch {
      setUploadError('La transcription a échoué.');
    } finally {
      setTranscribing(false);
    }
  }

  async function toggleVoiceDictation() {
    if (typeof window === 'undefined') return;
    if (isRecording) {
      stopRecording();
      return;
    }
    if (transcribing) return;

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setUploadError('La dictée vocale n’est pas prise en charge par ce navigateur.');
      return;
    }

    setUploadError(null);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setUploadError(
        'Accès au microphone refusé. Autorisez le microphone dans la barre d’adresse du navigateur.'
      );
      return;
    }

    micStreamRef.current = stream;
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
    const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    mediaRecorderRef.current = rec;
    audioChunksRef.current = [];

    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
    };
    rec.onstop = () => {
      if (maxRecordTimerRef.current) {
        clearTimeout(maxRecordTimerRef.current);
        maxRecordTimerRef.current = null;
      }
      stream.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      setIsRecording(false);
      const blob = new Blob(audioChunksRef.current, { type: rec.mimeType || 'audio/webm' });
      audioChunksRef.current = [];
      if (blob.size > 0) void transcribeBlob(blob);
    };
    rec.onerror = () => {
      setIsRecording(false);
      setUploadError('L’enregistrement a échoué.');
    };

    rec.start();
    setIsRecording(true);
    // Borne la durée : coût Mistral et taille de l'envoi.
    maxRecordTimerRef.current = setTimeout(stopRecording, 120_000);
  }

  useImperativeHandle(ref, () => ({
    insertText(text: string) {
      insertTextAtCursor(text);
    },
    getText() {
      return (editorRef.current?.textContent ?? '').trim();
    },
    focus() {
      editorRef.current?.focus();
    }
  }));

  // Filtre des réponses prédéfinies par mots-clés (insensible aux accents/casse) sur raccourci, titre et contenu.
  const normalizeSearch = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const searchTerms = normalizeSearch(query)
    .replace(/^\/+/, '')
    .split(/\s+/)
    .filter(Boolean);

  const matches = canned
    .filter((c) => {
      if (searchTerms.length === 0) return true;
      const bodyText = decodeCannedContent(c.content).text;
      const haystack = normalizeSearch(`${c.shortcode} ${c.title} ${bodyText}`);
      return searchTerms.every((term) => haystack.includes(term));
    })
    .slice(0, 50);

  /** Détecte un token « /xxx » juste avant le curseur pour ouvrir le picker. */
  function detectSlash() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return setPickerOpen(false);
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) return setPickerOpen(false);
    const textBefore = (node.textContent || '').slice(0, range.startOffset);
    const m = /(?:^|\s)\/([a-z0-9_-]*)$/i.exec(textBefore);
    if (m) {
      setQuery(m[1].toLowerCase());
      setHighlight(0);
      setPickerOpen(true);
    } else {
      setPickerOpen(false);
    }
  }

  /** Insère une réponse prédéfinie (HTML formaté + médias joints, compatible « / » et mobile). */
  function pickCanned(c: EnrichedCanned) {
    const el = editorRef.current;
    if (!el) return;
    const decoded = decodeCannedContent(c.content);
    const mediaToAttach = Array.isArray(c.media) && c.media.length > 0 ? c.media : decoded.media;
    const resolvedHtml = resolveVariables(decoded.html, {
      contact: visitorName || 'vous',
      agent: agentName || '',
      // Même référence que l'écran ; ancienne forme seulement sans numéro.
      ticket:
        typeof ticketNumber === 'number' && ticketNumber > 0
          ? formatTicketRef(ticketNumber, conversationId)
          : `#LUM-${conversationId.slice(0, 6).toUpperCase()}`,
      email: visitorEmail || '',
      entreprise: visitorCompany || '',
      page: visitorPageUrl || ''
    });

    el.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).startContainer)) {
      const range = sel.getRangeAt(0).cloneRange();
      const node = range.startContainer;
      if (node.nodeType === Node.TEXT_NODE) {
        const before = (node.textContent || '').slice(0, range.startOffset);
        const m = /\/[a-z0-9_-]*$/i.exec(before);
        if (m) {
          range.setStart(node, range.startOffset - m[0].length);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
    }

    if (resolvedHtml) {
      const hasMarkup = /<[a-z][\s\S]*>/i.test(resolvedHtml);
      if (hasMarkup) {
        const ok = document.execCommand('insertHTML', false, resolvedHtml);
        if (!ok) {
          el.innerHTML += resolvedHtml;
        }
        syncEmpty();
      } else {
        insertTextAtCursor(resolvedHtml);
      }
    } else {
      // Si la réponse ne contient que des médias, on supprime simplement le « /raccourci » saisi.
      document.execCommand('delete', false);
      syncEmpty();
    }

    if (mediaToAttach.length > 0) {
      setAttachments((prev) => {
        const existing = new Set(prev.map((a) => a.storage_path));
        const additions = mediaToAttach
          .filter((m) => !existing.has(m.storage_path))
          .map(({ storage_path, file_name, mime_type, size_bytes }) => ({
            storage_path,
            file_name,
            mime_type,
            size_bytes
          }));
        return [...prev, ...additions].slice(0, 10);
      });
    }

    saveDraft(el.innerHTML, (el.textContent ?? '').trim().length);
    onTyping(true);
    setPickerOpen(false);
    setQuery('');
  }

  function exec(cmd: string, value?: string) {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
  }

  function openLinkModal() {
    const sel = window.getSelection();
    const selected = sel ? sel.toString() : '';
    setLinkText(selected);
    setLinkUrl('');
    setLinkDialogOpen(true);
  }

  function confirmLink(e: React.FormEvent) {
    e.preventDefault();
    const cleanUrl = linkUrl.trim();
    if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return;
    editorRef.current?.focus();
    if (linkText.trim()) {
      document.execCommand('insertHTML', false, `<a href="${cleanUrl}" target="_blank" rel="noopener noreferrer">${linkText.trim()}</a>`);
    } else {
      exec('createLink', cleanUrl);
    }
    setLinkDialogOpen(false);
    setLinkUrl('');
    setLinkText('');
    syncEmpty();
  }

  async function uploadFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploading(true);
    setUploadError(null);
    const startedFor = conversationId;
    for (const file of list) {
      if (currentConvRef.current !== startedFor) break;
      const fd = new FormData();
      fd.append('file', file);
      fd.append('conversationId', startedFor);
      try {
        const res = await fetch('/api/agent/attachments', { method: 'POST', body: fd });
        const j = await res.json();
        // Résultat ignoré si l'agent a changé de conversation entre-temps.
        if (currentConvRef.current !== startedFor) break;
        if (res.ok && j.attachment) {
          setAttachments((a) => [...a, j.attachment]);
        } else {
          setUploadError(j.error ?? `Échec de l'envoi de ${file.name}`);
        }
      } catch {
        if (currentConvRef.current !== startedFor) break;
        setUploadError(`Erreur réseau lors de l'envoi de ${file.name}`);
      }
    }
    setUploading(false);
  }

  function onPaste(e: React.ClipboardEvent) {
    const items = Array.from(e.clipboardData.items);
    const imgs = items.filter((it) => it.kind === 'file' && it.type.startsWith('image/'));
    if (imgs.length > 0) {
      e.preventDefault();
      const files = imgs.map((it) => it.getAsFile()).filter((f): f is File => !!f);
      uploadFiles(files);
      return;
    }
    // Nettoie le HTML collé (Word, web, scripts inline) pour éviter les styles cassés et XSS DOM
    const pastedHtml = e.clipboardData.getData('text/html');
    const pastedText = e.clipboardData.getData('text/plain');
    if (pastedHtml) {
      e.preventDefault();
      const cleaned = sanitizeHtml(pastedHtml);
      if (cleaned) {
        document.execCommand('insertHTML', false, cleaned);
      } else if (pastedText) {
        document.execCommand('insertText', false, pastedText);
      }
      syncEmpty();
      saveDraft(editorRef.current?.innerHTML ?? '', (editorRef.current?.textContent ?? '').trim().length);
    }
  }

  async function submit(andResolve = false) {
    const el = editorRef.current;
    const html = el?.innerHTML ?? '';
    const textLen = (el?.textContent ?? '').trim().length;
    const hasText = textLen > 0;
    if ((!hasText && attachments.length === 0) || sending) return;
    if (textLen > MAX_MESSAGE_CHARS) {
      setUploadError(`Message trop long (${textLen} / ${MAX_MESSAGE_CHARS} caractères maximum).`);
      return;
    }
    const payload = { contentHtml: hasText ? html : '', attachments: [...attachments] };
    onTyping(false);
    const result =
      andResolve && onSubmitAndResolve && !noteMode
        ? await onSubmitAndResolve(payload)
        : await onSubmit(payload);
    // Ne vide l'éditeur, le brouillon et les pièces jointes qu'après confirmation serveur (anti-perte)
    if (result === false) return;
    if (el) el.innerHTML = '';
    saveDraft('', 0);
    setAttachments([]);
    setEmpty(true);
    setCharCount(0);
    setUploadError(null);
    setMentionOpen(false);
  }

  function detectMention() {
    if (!noteMode || !team || team.length === 0) {
      setMentionOpen(false);
      return;
    }
    const text = editorRef.current?.textContent ?? '';
    const m = text.match(/(?:^|\s)@([^\s@]{0,24})$/);
    if (m) {
      setMentionQuery(m[1].toLowerCase());
      setMentionOpen(true);
    } else {
      setMentionOpen(false);
    }
  }

  function insertMention(name: string) {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const html = el.innerHTML;
    const replaced = html.replace(/@([^\s@<]{0,24})$/, `@${name}&nbsp;`);
    el.innerHTML = replaced === html ? `${html} @${name}&nbsp;` : replaced;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    setMentionOpen(false);
    syncEmpty();
    saveDraft(el.innerHTML, (el.textContent ?? '').trim().length);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (pickerOpen && matches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlight((h) => (h + 1) % matches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlight((h) => (h - 1 + matches.length) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pickCanned(matches[highlight]);
        return;
      }
      if (e.key === 'Escape') {
        setPickerOpen(false);
        return;
      }
    }
    if (e.key === 'Enter' && e.shiftKey && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit(true);
      return;
    }
    // Pendant une composition IME, Entrée valide la saisie du clavier : ne pas envoyer.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit(false);
    }
  }

  return (
    <div className="relative">
      {/* Picker réponses prédéfinies flottant avec recherche par mots-clés */}
      {pickerOpen && (
        <div className="absolute inset-x-0 bottom-full z-30 mb-2 animate-pop-in overflow-hidden rounded-xl border border-mist-300/70 bg-white shadow-pop sm:inset-x-auto sm:left-0 sm:w-88">
          <div className="flex items-center justify-between border-b border-mist-200 px-3 py-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Icon name="canned" className="h-3.5 w-3.5 text-ink-500" />
              <span>Réponses rapides</span>
              {canned.length > 0 && (
                <span className="rounded-full bg-mist-100 px-1.5 py-0.5 text-[10px] font-semibold text-ink-500 tabular-nums">
                  {matches.length}/{canned.length}
                </span>
              )}
            </span>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              aria-label="Fermer les réponses rapides"
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 hover:bg-mist-100 hover:text-ink"
            >
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
          {canned.length > 0 && (
            <div className="border-b border-mist-200 bg-mist-50/70 p-2">
              <div className="relative">
                <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-400" />
                <input
                  ref={cannedSearchRef}
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlight(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setHighlight((h) => (matches.length ? (h + 1) % matches.length : 0));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlight((h) => (matches.length ? (h - 1 + matches.length) % matches.length : 0));
                    } else if (e.key === 'Enter' && matches[highlight]) {
                      e.preventDefault();
                      pickCanned(matches[highlight]);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setPickerOpen(false);
                      editorRef.current?.focus();
                    }
                  }}
                  placeholder="Rechercher par mot-clé, /raccourci ou contenu…"
                  aria-label="Rechercher un modèle de réponse"
                  className="h-8 w-full rounded-lg border border-mist-300 bg-white pl-8 pr-7 text-xs text-ink outline-none placeholder:text-ink-400 focus:border-lagoon-500 [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      setHighlight(0);
                      cannedSearchRef.current?.focus();
                    }}
                    aria-label="Effacer la recherche"
                    className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-ink-400 hover:bg-mist-100 hover:text-ink"
                  >
                    <Icon name="close" className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          )}
          {canned.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-ink-500">
              Aucune réponse rapide enregistrée. Créez-en dans Support client → Réponses rapides.
            </p>
          ) : matches.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-ink-500">
              Aucun modèle ne correspond à « {query} ».
            </p>
          ) : (
            <ul role="listbox" aria-label="Réponses rapides" className="max-h-64 divide-y divide-mist-100 overflow-y-auto">
              {matches.map((c, i) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pickCanned(c)}
                    role="option"
                    aria-selected={i === highlight}
                    className={cn(
                      'block w-full px-3 py-2.5 text-left transition-colors active:bg-lagoon-100',
                      i === highlight ? 'bg-lagoon-50' : 'hover:bg-mist-50'
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-xs">
                      <span className="font-mono font-medium text-lagoon-700">/{c.shortcode}</span>
                      <span className="truncate font-medium text-ink">{c.title}</span>
                      {((c.media && c.media.length > 0) || decodeCannedContent(c.content).media.length > 0) && (
                        <span className="ml-auto shrink-0 rounded bg-lagoon-50 px-1.5 py-0.5 text-2xs font-medium text-lagoon-700">
                          {(c.media?.length || decodeCannedContent(c.content).media.length)} média(s)
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block line-clamp-1 text-xs text-ink-500">
                      {decodeCannedContent(c.content).text || 'Média(s) uniquement'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Bandeaux d'état : dictée, transcription, erreur d'envoi de fichier */}
      {isRecording && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-coral-300/70 bg-coral-50 px-3 py-1.5 text-xs text-coral-600">
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-2 w-2 shrink-0 animate-ping rounded-full bg-coral-500" aria-hidden />
            <span className="truncate font-medium">Enregistrement… parlez, puis arrêtez pour transcrire.</span>
          </span>
          <button
            type="button"
            onClick={stopRecording}
            className="h-6 shrink-0 rounded-md bg-white px-2 font-medium text-coral-600 shadow-card hover:bg-coral-100"
          >
            Arrêter
          </button>
        </div>
      )}
      {transcribing && (
        <div role="status" className="mb-2 flex items-center gap-2 rounded-lg border border-aurora-300/60 bg-aurora-100/50 px-3 py-1.5 text-xs text-aurora-600">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
          <span className="font-medium">Transcription en cours…</span>
        </div>
      )}
      {uploadError && (
        <div role="alert" className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-coral-300/70 bg-coral-50 px-3 py-1.5 text-xs text-coral-600">
          <span className="flex items-center gap-1.5">
            <Icon name="alert" className="h-3.5 w-3.5" />
            {uploadError}
          </span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="Fermer"
            className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-coral-100"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Picker mentions @collègue en mode Note interne */}
      {mentionOpen && noteMode && team && team.length > 0 && (
        <div className="absolute inset-x-0 bottom-full z-30 mb-2 animate-pop-in overflow-hidden rounded-xl border border-sun-300/80 bg-white shadow-pop sm:inset-x-auto sm:left-0 sm:w-64">
          <div className="border-b border-mist-200 px-3 py-1.5 text-2xs font-semibold text-sun-700">
            Mentionner un collègue
          </div>
          <ul className="max-h-44 divide-y divide-mist-100 overflow-y-auto">
            {team
              .filter((m) => (m.full_name ?? '').toLowerCase().includes(mentionQuery))
              .slice(0, 6)
              .map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertMention(m.full_name ?? 'Collègue');
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-ink transition-colors hover:bg-sun-50"
                  >
                    <Icon name="user" className="h-3.5 w-3.5 text-sun-600" />
                    <span className="truncate font-medium">{m.full_name ?? m.id}</span>
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}

      {/* Sélecteur d'article Centre d'aide (/kb) */}
      {kbOpen && (
        <div
          role="dialog"
          aria-label="Insérer un article du centre d’aide"
          className="absolute inset-x-3 bottom-full z-20 mb-2 overflow-hidden rounded-xl border border-mist-300/80 bg-white shadow-panel animate-scale-in md:inset-x-4"
        >
          <div className="flex items-center gap-2 border-b border-mist-200 px-3 py-2">
            <Icon name="knowledge" className="h-3.5 w-3.5 text-lagoon-600" />
            <input
              type="text"
              autoFocus
              value={kbQuery}
              onChange={(e) => setKbQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setKbOpen(false);
              }}
              placeholder="Rechercher un article du centre d’aide…"
              className="w-full bg-transparent text-xs text-ink outline-none placeholder:text-ink-400"
            />
            <button
              type="button"
              onClick={() => setKbOpen(false)}
              aria-label="Fermer"
              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 hover:bg-mist-100"
            >
              <Icon name="close" className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="max-h-56 divide-y divide-mist-100 overflow-y-auto">
            {kbArticles
              .filter((a) => {
                const q = kbQuery.trim().toLowerCase();
                if (!q) return true;
                const hay = `${a.title} ${a.category ?? ''} ${(a.tags ?? []).join(' ')} ${a.content ?? ''}`.toLowerCase();
                return hay.includes(q);
              })
              .slice(0, 12)
              .map((art) => {
                const isInternalOnly =
                  Array.isArray(art.audiences) &&
                  art.audiences.length > 0 &&
                  !art.audiences.includes('all') &&
                  !art.audiences.includes('visiteur');
                return (
                  <li key={art.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-lagoon-50/70">
                    <button
                      type="button"
                      onClick={() => {
                        const el = editorRef.current;
                        if (el) {
                          el.focus();
                          if (isInternalOnly) {
                            const excerpt = (art.content ?? art.title).trim().slice(0, 500);
                            insertTextAtCursor(excerpt);
                          } else {
                            const origin = typeof window !== 'undefined' ? window.location.origin : '';
                            const url = `${origin}/aide#article-${art.id}`;
                            const linkHtml = `<a href="${url}" target="_blank" rel="noopener noreferrer">${art.title}</a>&nbsp;`;
                            document.execCommand('insertHTML', false, linkHtml);
                            syncEmpty();
                            saveDraft(el.innerHTML, (el.textContent ?? '').trim().length);
                          }
                        }
                        setKbOpen(false);
                        setKbQuery('');
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left text-ink"
                      title={isInternalOnly ? 'Insérer le texte de cette procédure interne' : 'Insérer le lien public vers cet article'}
                    >
                      <span className="truncate font-medium">{art.title}</span>
                      {isInternalOnly && (
                        <span className="shrink-0 rounded bg-sun-100 px-1.5 py-0.5 text-[10px] font-semibold text-sun-700">
                          Interne
                        </span>
                      )}
                      {art.category && (
                        <span className="shrink-0 rounded bg-mist-100 px-1.5 py-0.5 text-[10px] text-ink-500">
                          {art.category}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            {kbArticles.length === 0 && (
              <li className="px-3 py-4 text-center text-xs text-ink-400">
                Aucun article publié dans la base de connaissances.
              </li>
            )}
          </ul>
        </div>
      )}

      {/* Carte de rédaction moderne et aérée : en-tête mode/Copilot + zone texte + barre d'actions épurée */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!draggingOver) setDraggingOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDraggingOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingOver(false);
          if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files);
        }}
        className={cn(
          'overflow-hidden rounded-2xl border shadow-card transition duration-150 ease-out-soft focus-within:ring-2',
          draggingOver
            ? 'border-lagoon-500 bg-lagoon-50/40 ring-2 ring-lagoon-500/20'
            : noteMode
              ? 'border-sun-300 bg-sun-50/40 focus-within:border-sun-500 focus-within:ring-sun-300/30'
              : 'border-mist-300 bg-white focus-within:border-lagoon-500/80 focus-within:ring-lagoon-500/15'
        )}
      >
        {/* Barre supérieure : sélecteur Répondre / Note interne + Copilot IA + Agrandir */}
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b px-3 py-2',
            noteMode ? 'border-sun-300/60 bg-sun-50/70' : 'border-mist-200/70 bg-mist-50/50'
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            {onToggleNoteMode && (
              <div role="group" aria-label="Destinataire" className="inline-flex rounded-lg bg-mist-200/60 p-0.5">
                <button
                  type="button"
                  aria-pressed={!noteMode}
                  onClick={() => {
                    onCancelReplyNote?.();
                    onToggleNoteMode(false);
                  }}
                  className={cn(
                    'flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors sm:px-2.5',
                    !noteMode ? 'bg-white text-ink shadow-card' : 'text-ink-600 hover:text-ink'
                  )}
                >
                  <Icon name="reply" className="h-3 w-3" />
                  <span>Répondre</span>
                </button>
                <button
                  type="button"
                  aria-pressed={noteMode}
                  onClick={() => onToggleNoteMode(true)}
                  title="Note interne : visible uniquement par l’équipe"
                  className={cn(
                    'flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors sm:px-2.5',
                    noteMode ? 'bg-sun-600 text-white shadow-card' : 'text-ink-600 hover:text-ink'
                  )}
                >
                  <Icon name="lock" className="h-3 w-3" />
                  <span className="sm:hidden">Note</span>
                  <span className="hidden sm:inline">Note interne</span>
                </button>
              </div>
            )}
            {noteMode && (
              <span className="hidden text-2xs font-medium text-sun-600 sm:inline">
                Visible uniquement par l’équipe
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onRunCopilot && !noteMode && (
              <button
                type="button"
                onClick={onRunCopilot}
                disabled={copilotBusy}
                className="flex h-7 items-center gap-1.5 rounded-lg border border-aurora-300/60 bg-aurora-100/40 px-2 text-xs font-medium text-aurora-600 transition-colors hover:bg-aurora-100/80 disabled:opacity-50 sm:px-2.5"
                title="Proposer une réponse avec le Copilot IA"
              >
                <Icon name="sparkles" className="h-3.5 w-3.5" />
                <span className="sm:hidden">{copilotBusy ? 'Copilot…' : 'Copilot'}</span>
                <span className="hidden sm:inline">{copilotBusy ? 'Copilot…' : 'Copilot IA'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="hidden h-7 w-7 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-mist-200/60 hover:text-ink sm:flex"
              title={expanded ? 'Réduire la zone de saisie' : 'Agrandir la zone de saisie'}
              aria-label={expanded ? 'Réduire la zone de saisie' : 'Agrandir la zone de saisie'}
              aria-pressed={expanded}
            >
              <Icon name="panel-collapse" className={cn('h-3.5 w-3.5 transition-transform', expanded ? 'rotate-90' : '-rotate-90')} />
            </button>
          </div>
        </div>

        {replyingToNote && (
          <div className="flex items-center justify-between gap-2 border-b border-sun-300/60 bg-sun-100/60 px-4 py-1.5 text-2xs text-sun-700">
            <div className="flex min-w-0 items-center gap-1.5">
              <Icon name="lock" className="h-3 w-3 shrink-0" />
              <span className="truncate">
                Réponse en note interne à <strong className="text-ink">{replyingToNote.author}</strong> : « {replyingToNote.excerpt} »
              </span>
            </div>
            {onCancelReplyNote && (
              <button
                type="button"
                onClick={onCancelReplyNote}
                aria-label="Annuler la réponse à cette note"
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-500 hover:bg-sun-100 hover:text-ink"
              >
                <Icon name="close" className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-4 pt-2.5">
            {attachments.map((a, i) => (
              <span
                key={a.storage_path}
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-mist-300/80 bg-mist-50 py-1 pl-2.5 pr-1 text-xs"
              >
                <Icon name={a.mime_type.startsWith('image/') ? 'overview' : 'paperclip'} className="h-3.5 w-3.5 shrink-0 text-ink-500" />
                <span className="max-w-[140px] truncate font-medium text-ink">{a.file_name}</span>
                <span className="text-2xs tabular-nums text-ink-500">{formatBytes(a.size_bytes)}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((list) => list.filter((_, j) => j !== i))}
                  className="flex h-5 w-5 items-center justify-center rounded text-ink-500 hover:bg-mist-200 hover:text-coral-600"
                  aria-label={`Retirer ${a.file_name}`}
                >
                  <Icon name="close" className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Zone de rédaction aérée */}
        <div className="relative">
          <div
            ref={editorRef}
            contentEditable
            role="textbox"
            aria-multiline="true"
            aria-label={noteMode ? 'Note interne' : 'Réponse au visiteur'}
            onInput={() => {
              syncEmpty();
              detectSlash();
              detectMention();
              saveDraft(editorRef.current?.innerHTML ?? '', (editorRef.current?.textContent ?? '').trim().length);
              onTyping(true);
            }}
            onKeyDown={onKeyDown}
            onKeyUp={detectSlash}
            onClick={detectSlash}
            onPaste={onPaste}
            onBlur={() => onTyping(false)}
            className={cn(
              'composer-editor rich-content w-full overflow-y-auto bg-transparent px-4 pb-2 pt-3 text-sm leading-relaxed text-ink outline-none focus:outline-none focus-visible:outline-none',
              expanded ? 'min-h-[168px] max-h-[340px]' : 'min-h-[64px] max-h-44'
            )}
            suppressContentEditableWarning
          />
          {empty && (
            <span className="pointer-events-none absolute inset-x-4 top-3 truncate text-sm text-ink-400">
              {noteMode ? 'Écrire une note interne…' : 'Écrire une réponse…'}
            </span>
          )}
        </div>

        {/* Mini-barre de mise en forme (affichée uniquement à la demande via « Aa ») */}
        {showFormatting && (
          <div className="flex items-center gap-1 border-t border-mist-200/70 bg-mist-50/40 px-3 py-1.5">
            <ToolButton label="Gras (Ctrl+B)" onClick={() => exec('bold')}>
              <span className="text-xs font-bold">B</span>
            </ToolButton>
            <ToolButton label="Italique (Ctrl+I)" onClick={() => exec('italic')}>
              <span className="font-serif text-xs italic">I</span>
            </ToolButton>
            <ToolButton label="Liste à puces" onClick={() => exec('insertUnorderedList')}>
              <Icon name="menu" className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton label="Insérer un lien" onClick={openLinkModal}>
              <Icon name="external" className="h-3.5 w-3.5" />
            </ToolButton>
          </div>
        )}

        {/* Barre inférieure épurée : actions essentielles à gauche, envoi à droite */}
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 pb-2.5 pt-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <ToolButton label="Joindre un fichier ou une image" onClick={() => fileInputRef.current?.click()}>
              <Icon name="paperclip" className="h-4 w-4" />
            </ToolButton>

            <VideoClipButton
              compact
              disabled={uploading || sending}
              onClipReady={(file) => {
                const dt = new DataTransfer();
                dt.items.add(file);
                uploadFiles(dt.files);
              }}
              onError={(msg) => setUploadError(msg)}
            />

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleVoiceDictation}
              disabled={transcribing}
              title={isRecording ? 'Arrêter et transcrire' : 'Dicter la réponse (transcription IA)'}
              aria-label={isRecording ? 'Arrêter la dictée vocale' : 'Dicter la réponse à la voix'}
              aria-pressed={isRecording}
              className={cn(
                'flex h-8 min-w-8 items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors disabled:opacity-50',
                isRecording ? 'bg-coral-50 text-coral-600' : 'text-ink-600 hover:bg-mist-100 hover:text-ink'
              )}
            >
              <Icon name="mic" className="h-4 w-4" />
              {transcribing && <span>Transcription…</span>}
            </button>

            <button
              type="button"
              onClick={() => {
                const nextOpen = !pickerOpen;
                setQuery('');
                setHighlight(0);
                setPickerOpen(nextOpen);
                setKbOpen(false);
                if (nextOpen) {
                  setTimeout(() => cannedSearchRef.current?.focus(), 30);
                }
              }}
              aria-expanded={pickerOpen}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors',
                pickerOpen ? 'bg-lagoon-50 text-lagoon-700' : 'text-ink-600 hover:bg-mist-100 hover:text-ink'
              )}
              title="Réponses prédéfinies (/)"
            >
              <Icon name="canned" className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Modèles</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !kbOpen;
                setKbOpen(next);
                setPickerOpen(false);
                if (next && kbLoadedForBotRef.current !== (botId ?? '')) {
                  kbLoadedForBotRef.current = botId ?? '';
                  const qs = botId ? `?botId=${encodeURIComponent(botId)}` : '';
                  fetch(`/api/agent/articles${qs}`, { cache: 'no-store' })
                    .then((r) => (r.ok ? r.json() : null))
                    .then((j) => j && setKbArticles(j.articles ?? []))
                    .catch(() => {});
                }
              }}
              aria-expanded={kbOpen}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors',
                kbOpen ? 'bg-lagoon-50 text-lagoon-700' : 'text-ink-600 hover:bg-mist-100 hover:text-ink'
              )}
              title="Insérer un lien vers un article du centre d’aide (/aide)"
            >
              <Icon name="knowledge" className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Article</span>
            </button>

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowFormatting((v) => !v)}
              aria-pressed={showFormatting}
              title="Afficher ou masquer la mise en forme (gras, italique, liste, lien)"
              className={cn(
                'hidden h-8 items-center justify-center rounded-lg px-2 text-xs font-semibold transition-colors sm:flex',
                showFormatting ? 'bg-mist-200/80 text-ink' : 'text-ink-500 hover:bg-mist-100 hover:text-ink'
              )}
            >
              Aa
            </button>

            {uploading && <span className="ml-1 text-2xs font-medium text-lagoon-700">Envoi du fichier…</span>}
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {charCount > 0 ? (
              <span
                className={cn(
                  'hidden text-2xs tabular-nums sm:inline',
                  charCount > MAX_MESSAGE_CHARS
                    ? 'font-semibold text-coral-600'
                    : charCount > MAX_MESSAGE_CHARS - 300
                      ? 'font-medium text-sun-600'
                      : 'text-ink-500'
                )}
              >
                {charCount} / {MAX_MESSAGE_CHARS} car.
              </span>
            ) : (
              <span className="hidden text-2xs text-ink-400 2xl:inline">Entrée ↵ pour envoyer</span>
            )}

            {onSubmitAndResolve && !noteMode && (
              <button
                type="button"
                onClick={() => submit(true)}
                disabled={sending || charCount > MAX_MESSAGE_CHARS || (empty && attachments.length === 0)}
                title="Envoyer et marquer la conversation comme résolue (Ctrl+Maj+Entrée)"
                className="btn-moment hidden h-8 items-center gap-1 rounded-xl border border-lagoon-300 bg-lagoon-50 px-2.5 text-xs font-medium text-lagoon-700 hover:bg-lagoon-100 disabled:opacity-40 2xl:flex"
              >
                <Icon name="check" className="h-3.5 w-3.5" />
                <span>Envoyer &amp; résoudre</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => submit(false)}
              disabled={sending || charCount > MAX_MESSAGE_CHARS || (empty && attachments.length === 0)}
              className={cn(
                'btn-moment flex h-8 items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-40',
                noteMode
                  ? 'bg-sun-600 text-white shadow-card hover:bg-sun-700'
                  : 'btn-moment-primary btn-moment-send'
              )}
            >
              {sending ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" aria-hidden />
              ) : (
                <Icon name={noteMode ? 'lock' : 'send'} className="h-3.5 w-3.5" />
              )}
              {noteMode ? 'Ajouter la note' : 'Envoyer'}
            </button>
          </div>
        </div>
      </div>

      {/* Modale d'insertion de lien accessible */}
      {linkDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="link-dialog-title"
          className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-ink-950/40 p-4 backdrop-blur-[2px]"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setLinkDialogOpen(false);
          }}
        >
          <form
            onSubmit={confirmLink}
            className="w-full max-w-sm animate-scale-in rounded-2xl border border-mist-300/70 bg-white p-5 shadow-panel"
          >
            <h3 id="link-dialog-title" className="text-sm font-semibold text-ink">
              Insérer un lien hypertexte
            </h3>
            <div className="mt-3 space-y-2.5">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-600">Texte affiché</span>
                <input
                  type="text"
                  value={linkText}
                  onChange={(e) => setLinkText(e.target.value)}
                  placeholder="Ex. Guide d'utilisation"
                  className="w-full rounded-lg border border-mist-300 px-3 py-2 text-ui shadow-card outline-none focus:border-lagoon-500 focus:ring-[3px] focus:ring-lagoon-500/15"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-ink-600">URL cible (https://…)</span>
                <input
                  type="url"
                  required
                  autoFocus
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://exemple.fr/doc"
                  className="w-full rounded-lg border border-mist-300 px-3 py-2 text-ui shadow-card outline-none focus:border-lagoon-500 focus:ring-[3px] focus:ring-lagoon-500/15"
                />
              </label>
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setLinkDialogOpen(false)}
                className="btn-moment btn-moment-secondary h-8 rounded-lg px-3 text-xs font-medium"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={!linkUrl.trim() || !/^https?:\/\//i.test(linkUrl.trim())}
                className="btn-moment btn-moment-primary h-8 rounded-lg px-3 text-xs font-medium disabled:opacity-40"
              >
                Insérer le lien
              </button>
            </div>
          </form>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) uploadFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </div>
  );
});

function ToolButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="btn-moment-icon flex h-8 min-w-8 items-center justify-center rounded-lg px-1.5 text-sm text-ink-600 hover:bg-mist-100 hover:text-ink"
    >
      {children}
    </button>
  );
}
