'use client';

/**
 * Zone de rédaction agent haute performance :
 * Éditeur riche adaptable (auto-extensible + mode grand confort),
 * insertion rapide de variables/réponses (/), pièces jointes,
 * notes internes sécurisées, statistiques de frappe et raccourcis.
 */

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import type { CannedResponse } from '@/lib/types';

export interface ComposerHandle {
  /** Insère du texte au niveau du curseur (utilisé par le Copilot). */
  insertText: (text: string) => void;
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
  visitorName: string;
  agentName: string;
  noteMode: boolean;
  onToggleNoteMode?: (note: boolean) => void;
  onRunCopilot?: () => void;
  copilotBusy?: boolean;
  sending: boolean;
  onSubmit: (payload: { contentHtml: string; attachments: PendingAttachment[] }) => void;
  onTyping: (on: boolean) => void;
}

/** Résout les variables {{contact}} / {{agent}} d'une réponse prédéfinie. */
function resolveVariables(content: string | null | undefined, vars: { contact: string; agent: string }): string {
  if (!content || typeof content !== 'string') return '';
  return content
    .replace(/\{\{\s*(contact|nom|name)\s*\}\}/gi, vars.contact)
    .replace(/\{\{\s*agent\s*\}\}/gi, vars.agent);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
    conversationId,
    visitorName,
    agentName,
    noteMode,
    onToggleNoteMode,
    onRunCopilot,
    copilotBusy,
    sending,
    onSubmit,
    onTyping
  },
  ref
) {
  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [empty, setEmpty] = useState(true);
  const [expanded, setExpanded] = useState(false);

  // Réponses prédéfinies
  const [canned, setCanned] = useState<CannedResponse[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);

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
    },
    [syncEmpty]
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
    focus() {
      editorRef.current?.focus();
    }
  }));

  // Filtre des réponses prédéfinies sur le raccourci ou le titre.
  const matches = canned
    .filter((c) => {
      if (!query) return true;
      return c.shortcode.startsWith(query) || c.title.toLowerCase().includes(query);
    })
    .slice(0, 6);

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

  /** Insère une réponse prédéfinie en remplaçant le token « /xxx ». */
  function pickCanned(c: CannedResponse) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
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
    const text = resolveVariables(c.content, { contact: visitorName || 'vous', agent: agentName || '' });
    document.execCommand('insertText', false, text);
    setPickerOpen(false);
    setQuery('');
    syncEmpty();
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
    for (const file of list) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('conversationId', conversationId);
      try {
        const res = await fetch('/api/agent/attachments', { method: 'POST', body: fd });
        const j = await res.json();
        if (res.ok && j.attachment) {
          setAttachments((a) => [...a, j.attachment]);
        } else {
          setUploadError(j.error ?? `Échec de l'envoi de ${file.name}`);
        }
      } catch {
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
    }
  }

  function submit() {
    const el = editorRef.current;
    const html = el?.innerHTML ?? '';
    const hasText = (el?.textContent ?? '').trim().length > 0;
    if ((!hasText && attachments.length === 0) || sending) return;
    onSubmit({ contentHtml: hasText ? html : '', attachments });
    if (el) el.innerHTML = '';
    setAttachments([]);
    setEmpty(true);
    setCharCount(0);
    setUploadError(null);
    onTyping(false);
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
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="relative">
      {/* Picker réponses prédéfinies flottant */}
      {pickerOpen && matches.length > 0 && (
        <div className="absolute bottom-full left-0 mb-2 w-88 max-w-full overflow-hidden rounded-2xl border border-mist-300 bg-white shadow-panel z-30 animate-slide-up">
          <div className="flex items-center justify-between border-b border-mist-200 px-3.5 py-2 bg-mist-50">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-ink-500">
              ⚡ Réponses rapides disponibles
            </span>
            <span className="text-[10px] text-ink-400 font-mono">Entrée ou Tab</span>
          </div>
          <ul className="divide-y divide-mist-100 max-h-56 overflow-y-auto">
            {matches.map((c, i) => (
              <li key={c.id}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickCanned(c);
                  }}
                  className={cn(
                    'block w-full px-3.5 py-2 text-left transition',
                    i === highlight ? 'bg-lagoon-50' : 'hover:bg-mist-50'
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-ink">
                      <span className="text-lagoon-600 font-mono">/{c.shortcode}</span> · {c.title}
                    </span>
                    <span className="text-[10px] text-ink-400 font-medium">Insérer</span>
                  </div>
                  <span className="mt-0.5 block line-clamp-1 text-xs text-ink-500">{c.content}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Barre d'outils unifiée & compacte (1 seule ligne : Mode + Formatage + Copilot IA + Modèles) */}
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          {onToggleNoteMode && (
            <div className="mr-1 inline-flex rounded-lg border border-mist-300 bg-mist-50 p-0.5">
              <button
                type="button"
                onClick={() => onToggleNoteMode(false)}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11px] font-semibold transition',
                  !noteMode ? 'bg-ink text-white shadow-sm' : 'text-ink-500 hover:text-ink'
                )}
              >
                Répondre
              </button>
              <button
                type="button"
                onClick={() => onToggleNoteMode(true)}
                className={cn(
                  'flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition',
                  noteMode ? 'bg-sun-600 text-white shadow-sm' : 'text-ink-500 hover:text-ink'
                )}
                title="Note privée interne visible uniquement par l'équipe"
              >
                <span>🔒</span>
                <span>Note</span>
              </button>
            </div>
          )}

          <ToolButton label="Gras (Ctrl+B)" onClick={() => exec('bold')}>
            <span className="font-bold text-xs">B</span>
          </ToolButton>
          <ToolButton label="Italique (Ctrl+I)" onClick={() => exec('italic')}>
            <span className="italic text-xs font-serif">I</span>
          </ToolButton>
          <ToolButton label="Liste à puces" onClick={() => exec('insertUnorderedList')}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="8" y1="6" x2="21" y2="6" />
              <line x1="8" y1="12" x2="21" y2="12" />
              <line x1="8" y1="18" x2="21" y2="18" />
              <line x1="3" y1="6" x2="3.01" y2="6" />
              <line x1="3" y1="12" x2="3.01" y2="12" />
              <line x1="3" y1="18" x2="3.01" y2="18" />
            </svg>
          </ToolButton>
          <ToolButton label="Insérer un lien (URL)" onClick={openLinkModal}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
          </ToolButton>
          <ToolButton label="Joindre un fichier ou une image" onClick={() => fileInputRef.current?.click()}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </ToolButton>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleVoiceDictation}
            disabled={transcribing}
            title={
              isRecording
                ? 'Enregistrement en cours… Cliquez pour arrêter et transcrire'
                : 'Dicter la réponse à la voix (transcription IA)'
            }
            aria-label={isRecording ? 'Arrêter la dictée vocale' : 'Dicter la réponse à la voix'}
            className={cn(
              'flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold transition disabled:opacity-50',
              isRecording
                ? 'bg-coral-50 text-coral-600 border border-coral-300 animate-pulse'
                : 'text-ink-600 hover:bg-mist hover:text-ink'
            )}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
            <span className="hidden md:inline">
              {transcribing ? 'Transcription…' : isRecording ? 'Arrêter' : 'Dicter'}
            </span>
          </button>
          {uploading && <span className="ml-1 text-[11px] text-lagoon-600 font-semibold animate-pulse">Envoi…</span>}
        </div>

        <div className="flex items-center gap-1.5">
          {charCount > 0 && (
            <span className="text-[10px] text-ink-400 font-mono hidden sm:inline">
              {charCount} car.
            </span>
          )}

          {onRunCopilot && !noteMode && (
            <button
              type="button"
              onClick={onRunCopilot}
              disabled={copilotBusy}
              className="inline-flex items-center gap-1 rounded-lg border border-aurora-300 bg-aurora-100/40 px-2.5 py-1 text-[11px] font-bold text-lagoon-700 transition hover:bg-aurora-100 disabled:opacity-50"
              title="Générer une suggestion de réponse avec Copilot IA"
            >
              <span>✨</span>
              <span>{copilotBusy ? 'Copilot…' : 'Copilot IA'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setQuery('');
              setPickerOpen((o) => !o);
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-lagoon-700 bg-lagoon-50 hover:bg-lagoon-100 transition border border-lagoon-200"
            title="Ouvrir les réponses prédéfinies (/)"
          >
            <span>⚡</span>
            <span className="hidden sm:inline">Modèles</span>
            <kbd className="rounded bg-white px-1 text-[10px] text-ink-500 border border-mist-300 font-mono">/</kbd>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-500 hover:bg-mist hover:text-ink transition"
            title={expanded ? 'Réduire la zone de saisie' : 'Agrandir la zone de saisie'}
            aria-label={expanded ? 'Réduire la zone de saisie' : 'Agrandir la zone de saisie'}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              {expanded ? (
                <path d="M4 14h6v6m10-10h-6V4m0 6l7-7M4 20l6-6" />
              ) : (
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {/* Enregistrement vocal en cours */}
      {isRecording && (
        <div className="mb-1.5 flex items-center justify-between rounded-xl border border-coral-300 bg-coral-50 px-3 py-1 text-xs text-coral-600">
          <div className="flex items-center gap-2 min-w-0">
            <span className="h-2 w-2 shrink-0 rounded-full bg-coral-500 animate-ping" />
            <span className="font-semibold truncate">
              Enregistrement en cours… parlez, puis cliquez sur « Arrêter » pour transcrire.
            </span>
          </div>
          <button
            type="button"
            onClick={stopRecording}
            className="ml-2 shrink-0 rounded bg-white px-2 py-0.5 text-[10.5px] font-bold text-coral-600 border border-coral-300 hover:bg-coral-100"
          >
            Arrêter
          </button>
        </div>
      )}

      {/* Transcription IA en cours */}
      {transcribing && (
        <div className="mb-1.5 flex items-center gap-2 rounded-xl border border-aurora-300 bg-aurora-100/50 px-3 py-1 text-xs text-lagoon-700">
          <span className="h-2 w-2 shrink-0 rounded-full bg-lagoon-500 animate-pulse" />
          <span className="font-semibold">Transcription IA en cours…</span>
        </div>
      )}

      {/* Erreur d'upload éventuelle */}
      {uploadError && (
        <div className="mb-1.5 flex items-center justify-between rounded-xl bg-coral-50 border border-coral-300 px-3 py-1.5 text-xs text-coral-600">
          <span>⚠️ {uploadError}</span>
          <button type="button" onClick={() => setUploadError(null)} className="ml-2 font-bold hover:underline">
            ✕
          </button>
        </div>
      )}

      {/* Pièces jointes en attente */}
      {attachments.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {attachments.map((a, i) => (
            <div
              key={a.storage_path}
              className="inline-flex items-center gap-1.5 rounded-lg border border-mist-300 bg-mist-50 px-2 py-1 text-xs shadow-sm"
            >
              <span>{a.mime_type.startsWith('image/') ? '🖼️' : '📄'}</span>
              <span className="font-medium text-ink max-w-[140px] truncate">{a.file_name}</span>
              <span className="text-[10px] text-ink-400 font-mono">({formatBytes(a.size_bytes)})</span>
              <button
                type="button"
                onClick={() => setAttachments((list) => list.filter((_, j) => j !== i))}
                className="ml-0.5 text-ink-400 hover:text-coral-600 text-xs font-bold"
                aria-label="Retirer"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Zone de texte principale compacte et auto-extensible */}
      <div className="flex items-end gap-2">
        <div className="relative min-w-0 flex-1">
          <div
            ref={editorRef}
            contentEditable
            role="textbox"
            aria-multiline="true"
            aria-label={noteMode ? 'Note interne' : 'Réponse au visiteur'}
            onInput={() => {
              syncEmpty();
              detectSlash();
              onTyping(true);
            }}
            onKeyDown={onKeyDown}
            onKeyUp={detectSlash}
            onClick={detectSlash}
            onPaste={onPaste}
            onBlur={() => onTyping(false)}
            className={cn(
              'rich-content w-full overflow-y-auto rounded-xl border px-3.5 py-2 text-xs sm:text-sm leading-relaxed text-ink outline-none transition',
              noteMode
                ? 'border-sun-300 bg-sun-50/60 focus:border-sun-500 focus:ring-2 focus:ring-sun-300/30'
                : 'border-mist-300 bg-white focus:border-lagoon-400 focus:ring-2 focus:ring-lagoon-400/20',
              expanded ? 'min-h-[160px] max-h-[320px]' : 'min-h-[40px] max-h-32'
            )}
            suppressContentEditableWarning
          />
          {empty && (
            <span className="pointer-events-none absolute inset-x-3.5 top-2 truncate text-xs sm:text-sm text-ink-400">
              {noteMode
                ? 'Note interne réservée à l’équipe… (« / » modèles, Entrée pour enregistrer)'
                : 'Votre réponse au visiteur… (« / » modèles rapides, Entrée pour envoyer)'}
            </span>
          )}
        </div>

        {/* Bouton d'envoi ergonomique */}
        <button
          onClick={submit}
          disabled={sending}
          className={cn(
            'flex h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-xs sm:text-sm font-bold text-white shadow-glow-sm transition disabled:opacity-40',
            noteMode ? 'bg-sun-600 hover:bg-sun-700' : 'bg-lagoon-600 hover:bg-lagoon-500'
          )}
        >
          {sending ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
          ) : (
            <>
              <span>{noteMode ? '🔒 Noter' : 'Envoyer'}</span>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" />
              </svg>
            </>
          )}
        </button>
      </div>

      {/* Modale d'insertion de lien accessible */}
      {linkDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="link-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setLinkDialogOpen(false);
          }}
        >
          <form
            onSubmit={confirmLink}
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-panel"
          >
            <h3 id="link-dialog-title" className="font-display text-sm font-bold text-ink">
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
                  className="w-full rounded-xl border border-mist-300 px-3 py-2 text-sm outline-none focus:border-lagoon-400"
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
                  className="w-full rounded-xl border border-mist-300 px-3 py-2 text-sm outline-none focus:border-lagoon-400"
                />
              </label>
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setLinkDialogOpen(false)}
                className="rounded-xl border border-mist-300 px-3.5 py-1.5 text-xs font-semibold text-ink-600 hover:bg-mist"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={!linkUrl.trim() || !/^https?:\/\//i.test(linkUrl.trim())}
                className="rounded-xl bg-lagoon-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-lagoon-500 disabled:opacity-40 shadow-sm"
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
      className="flex h-7 min-w-7 items-center justify-center rounded-lg px-1.5 text-sm text-ink-600 transition hover:bg-mist hover:text-ink"
    >
      {children}
    </button>
  );
}
