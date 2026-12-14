'use client';

/**
 * Gestion des réponses rapides (prédéfinies) :
 * - Bibliothèque insérable via « / » dans le composeur.
 * - Éditeur riche WYSIWYG (gras, italique, souligné, listes, liens, variables).
 * - Médias joints directement réutilisables : photos (PNG/JPG/WebP), GIFs animés,
 *   vidéos (MP4/WebM) et capture d'écran vidéo en direct.
 * - Un agent gère ses réponses personnelles ; un admin gère aussi les réponses
 *   partagées avec toute l'équipe.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Badge, Button, IconButton, Input, Modal, Notice, Select } from '@/components/ui';
import { Icon } from '@/components/icons';
import { VideoClipButton } from './video-clip-button';
import { decodeCannedContent, type CannedMediaItem } from '@/lib/canned-format';
import {
  buildCannedCsvTemplate,
  exportCannedToCsv,
  parseCannedFile,
  type CannedParseResult
} from '@/lib/canned-import';
import type { Agent, CannedResponse } from '@/lib/types';

type EnrichedCanned = CannedResponse & { media?: CannedMediaItem[] };

interface FormState {
  id: string | null;
  title: string;
  shortcode: string;
  folder: string;
  contentHtml: string;
  media: CannedMediaItem[];
  visibility: 'personal' | 'shared';
}

const EMPTY = (isAdmin: boolean): FormState => ({
  id: null,
  title: '',
  shortcode: '',
  folder: 'Général',
  contentHtml: '',
  media: [],
  visibility: isAdmin ? 'shared' : 'personal'
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function mediaSummaryLabel(media: CannedMediaItem[]): string {
  let photos = 0;
  let gifs = 0;
  let videos = 0;
  for (const m of media) {
    if (m.mime_type === 'image/gif') gifs++;
    else if (m.mime_type.startsWith('video/')) videos++;
    else if (m.mime_type.startsWith('image/')) photos++;
  }
  const parts: string[] = [];
  if (photos > 0) parts.push(`${photos} photo${photos > 1 ? 's' : ''}`);
  if (gifs > 0) parts.push(`${gifs} GIF${gifs > 1 ? 's' : ''}`);
  if (videos > 0) parts.push(`${videos} vidéo${videos > 1 ? 's' : ''}`);
  return parts.join(' · ');
}

export function CannedPanel({
  agent,
  variant = 'inline',
  onClose
}: {
  agent: Agent;
  variant?: 'inline' | 'modal';
  onClose?: () => void;
}) {
  const isAdmin = agent.role === 'admin';
  const [items, setItems] = useState<EnrichedCanned[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [okNotice, setOkNotice] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');

  // Import multi-plateformes
  const [importOpen, setImportOpen] = useState(false);
  const [importRaw, setImportRaw] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importConvertVars, setImportConvertVars] = useState(true);
  const [importVisibility, setImportVisibility] = useState<'personal' | 'shared'>(() =>
    isAdmin ? 'shared' : 'personal'
  );
  const [importStrategy, setImportStrategy] = useState<'skip' | 'overwrite' | 'rename'>('skip');
  const [importPreview, setImportPreview] = useState<CannedParseResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const importFileRef = useRef<HTMLInputElement>(null);

  const editorRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/agent/canned', { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      setItems(j.canned ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Initialise le contenu de l'éditeur riche à l'ouverture d'une réponse (création ou édition).
  const formKey = form ? (form.id ?? '__new__') : null;
  useEffect(() => {
    if (!form || !editorRef.current) return;
    editorRef.current.innerHTML = form.contentHtml;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formKey]);

  useEffect(() => {
    if (variant !== 'modal' || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variant, onClose]);

  function canEdit(c: EnrichedCanned): boolean {
    return c.visibility === 'shared' ? isAdmin : c.agent_id === agent.id;
  }

  function startEdit(c: EnrichedCanned) {
    const decoded = decodeCannedContent(c.content);
    const mergedMedia = Array.isArray(c.media) && c.media.length > 0 ? c.media : decoded.media;
    setForm({
      id: c.id,
      title: c.title,
      shortcode: c.shortcode,
      folder: c.folder,
      contentHtml: decoded.html,
      media: mergedMedia,
      visibility: c.visibility
    });
    setError(null);
  }

  function syncEditorHtml() {
    if (!editorRef.current) return;
    const html = editorRef.current.innerHTML;
    setForm((prev) => (prev ? { ...prev, contentHtml: html } : prev));
  }

  function execCmd(cmd: string, value?: string) {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
    syncEditorHtml();
  }

  function insertVariable(token: '{{contact}}' | '{{agent}}') {
    editorRef.current?.focus();
    document.execCommand('insertText', false, token);
    syncEditorHtml();
  }

  function confirmLink(e: React.FormEvent) {
    e.preventDefault();
    const url = linkUrl.trim();
    if (!/^https?:\/\//i.test(url)) return;
    editorRef.current?.focus();
    const label = linkText.trim() || url;
    document.execCommand(
      'insertHTML',
      false,
      `<a href="${url.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">${label.replace(/</g, '&lt;')}</a>`
    );
    syncEditorHtml();
    setLinkOpen(false);
    setLinkUrl('');
    setLinkText('');
  }

  async function uploadMediaFiles(files: FileList | File[]) {
    if (!form) return;
    const list = Array.from(files);
    if (list.length === 0) return;
    setUploadingMedia(true);
    setError(null);
    const uploaded: CannedMediaItem[] = [];
    for (const file of list) {
      if (form.media.length + uploaded.length >= 6) {
        setError('Maximum 6 médias par réponse rapide.');
        break;
      }
      const fd = new FormData();
      fd.append('file', file);
      try {
        const res = await fetch('/api/agent/canned/media', { method: 'POST', body: fd });
        const j = await res.json().catch(() => ({}));
        if (res.ok && j.media) {
          uploaded.push(j.media as CannedMediaItem);
        } else {
          setError(j.error ?? `Impossible d’importer ${file.name}.`);
        }
      } catch {
        setError(`Erreur réseau lors de l’envoi de ${file.name}.`);
      }
    }
    if (uploaded.length > 0) {
      setForm((prev) => (prev ? { ...prev, media: [...prev.media, ...uploaded] } : prev));
    }
    setUploadingMedia(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const html = editorRef.current ? editorRef.current.innerHTML : form.contentHtml;
    const hasText = (editorRef.current?.textContent ?? '').trim().length > 0;
    if (!hasText && form.media.length === 0) {
      setError('Ajoutez du texte ou au moins une photo, un GIF ou une vidéo.');
      return;
    }

    setBusy(true);
    setError(null);
    const payload = {
      title: form.title,
      shortcode: form.shortcode,
      folder: form.folder,
      content: hasText ? html : '',
      media: form.media.map(({ storage_path, file_name, mime_type, size_bytes }) => ({
        storage_path,
        file_name,
        mime_type,
        size_bytes
      })),
      visibility: form.visibility
    };
    try {
      const res = await fetch(form.id ? `/api/agent/canned/${form.id}` : '/api/agent/canned', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        setForm(null);
        load();
      } else {
        setError(j.error ?? 'L’enregistrement a échoué.');
      }
    } catch {
      setError('Erreur réseau : l’enregistrement a échoué.');
    } finally {
      // Sans finally, une erreur réseau laissait le bouton bloqué sur « busy ».
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Supprimer cette réponse prédéfinie ? Cette action est définitive.')) return;
    try {
      const res = await fetch(`/api/agent/canned/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setItems((list) => list.filter((c) => c.id !== id));
      } else {
        setError('La suppression a échoué.');
      }
    } catch {
      setError('Erreur réseau : la suppression a échoué.');
    }
  }

  function downloadCsvBlob(filename: string, csvText: string) {
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function runParsePreview(raw: string, fileName: string, convertVars: boolean) {
    setImportError(null);
    if (!raw.trim()) {
      setImportPreview(null);
      return;
    }
    const parsed = parseCannedFile(raw, fileName || undefined, { convertVars });
    setImportPreview(parsed);
    if (parsed.items.length === 0) {
      setImportError(parsed.warnings[0] ?? 'Aucune réponse rapide détectée dans ce fichier.');
    }
  }

  async function onPickImportFile(file: File) {
    const txt = await file.text().catch(() => '');
    setImportFileName(file.name);
    setImportRaw(txt);
    runParsePreview(txt, file.name, importConvertVars);
  }

  async function executeBulkImport() {
    if (!importPreview || importPreview.items.length === 0 || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      const res = await fetch('/api/agent/canned/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visibility: isAdmin ? importVisibility : 'personal',
          duplicateStrategy: importStrategy,
          items: importPreview.items
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setImportError(j.error ?? 'L’importation a échoué.');
        return;
      }
      const parts: string[] = [];
      if (j.imported) parts.push(`${j.imported} importée${j.imported > 1 ? 's' : ''}`);
      if (j.updated) parts.push(`${j.updated} mise${j.updated > 1 ? 's' : ''} à jour`);
      if (j.skipped) parts.push(`${j.skipped} ignorée${j.skipped > 1 ? 's' : ''}`);
      setOkNotice(parts.length > 0 ? `Import terminé : ${parts.join(', ')}.` : 'Import terminé.');
      setImportOpen(false);
      setImportRaw('');
      setImportFileName('');
      setImportPreview(null);
      await load();
    } catch {
      setImportError('Erreur réseau lors de l’importation.');
    } finally {
      setImporting(false);
    }
  }

  const folders = Array.from(new Set(items.map((i) => i.folder).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, 'fr')
  );

  const filteredItems = items.filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const decoded = decodeCannedContent(c.content);
    return (
      c.title.toLowerCase().includes(q) ||
      c.shortcode.toLowerCase().includes(q) ||
      c.folder.toLowerCase().includes(q) ||
      decoded.text.toLowerCase().includes(q)
    );
  });

  const grouped = filteredItems.reduce<Record<string, EnrichedCanned[]>>((acc, c) => {
    (acc[c.folder] ??= []).push(c);
    return acc;
  }, {});

  const body = (
    <div>
      {!form ? (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-ui text-ink-500">
              {loading ? 'Chargement…' : `${items.length} réponse${items.length > 1 ? 's' : ''}`}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {items.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    downloadCsvBlob(
                      `luminae-reponses-rapides-${new Date().toISOString().slice(0, 10)}.csv`,
                      exportCannedToCsv(items)
                    )
                  }
                >
                  <Icon name="download" className="h-3.5 w-3.5" />
                  Exporter CSV
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setImportOpen(true);
                  setImportError(null);
                  setOkNotice(null);
                }}
              >
                <Icon name="upload" className="h-3.5 w-3.5" />
                Importer
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={() => setForm(EMPTY(isAdmin))}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Nouvelle réponse
              </Button>
            </div>
          </div>

          {okNotice && (
            <div className="mb-3">
              <Notice kind="ok">{okNotice}</Notice>
            </div>
          )}

          {items.length > 3 && (
            <div className="relative mb-3">
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher par titre, /raccourci ou dossier…"
                className="pl-9 text-xs"
              />
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">
                <Icon name="search" className="h-4 w-4" />
              </span>
            </div>
          )}

          {error && (
            <div className="mb-3">
              <Notice kind="error">{error}</Notice>
            </div>
          )}

          {!loading && items.length === 0 && (
            <p className="rounded-xl border border-mist-300/70 bg-white p-6 text-center text-ui text-ink-500 shadow-card">
              Aucune réponse rapide. Créez-en une avec texte formaté, photos, GIFs ou vidéos pour l’insérer avec « / ».
            </p>
          )}

          <div className="space-y-5">
            {Object.entries(grouped).map(([folder, list]) => (
              <div key={folder}>
                <h4 className="mb-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-500">{folder}</h4>
                <ul className="space-y-2">
                  {list.map((c) => {
                    const decoded = decodeCannedContent(c.content);
                    const mediaList = Array.isArray(c.media) && c.media.length > 0 ? c.media : decoded.media;
                    const mediaLabel = mediaSummaryLabel(mediaList);
                    return (
                      <li
                        key={c.id}
                        className="flex flex-col gap-2.5 rounded-xl border border-mist-300/70 bg-white px-3.5 py-3 shadow-card sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-lagoon-50 px-1.5 py-0.5 font-mono text-2xs text-lagoon-700">
                              /{c.shortcode}
                            </span>
                            <p className="truncate text-ui font-semibold text-ink">{c.title}</p>
                            <Badge tone={c.visibility === 'shared' ? 'info' : 'neutral'} className="shrink-0">
                              {c.visibility === 'shared' ? 'Partagée' : 'Personnelle'}
                            </Badge>
                            {mediaLabel && (
                              <Badge tone="success" className="shrink-0">
                                {mediaLabel}
                              </Badge>
                            )}
                          </div>
                          {decoded.text && (
                            <p className="mt-1 line-clamp-2 text-xs text-ink-500">{decoded.text}</p>
                          )}
                          {mediaList.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {mediaList.slice(0, 4).map((m) =>
                                m.mime_type.startsWith('image/') && m.url ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    key={m.storage_path}
                                    src={m.url}
                                    alt={m.file_name}
                                    className="h-11 w-11 rounded-lg border border-mist-200 object-cover"
                                  />
                                ) : (
                                  <span
                                    key={m.storage_path}
                                    className="inline-flex h-11 items-center gap-1 rounded-lg border border-mist-200 bg-mist-50 px-2 text-2xs font-medium text-ink-600"
                                  >
                                    <Icon name={m.mime_type.startsWith('video/') ? 'monitor' : 'paperclip'} className="h-3.5 w-3.5" />
                                    <span className="max-w-[90px] truncate">{m.file_name}</span>
                                  </span>
                                )
                              )}
                            </div>
                          )}
                        </div>
                        {canEdit(c) && (
                          <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                            <Button type="button" size="sm" variant="ghost" onClick={() => startEdit(c)}>
                              <Icon name="edit" className="h-3.5 w-3.5" />
                              Modifier
                            </Button>
                            <Button type="button" size="sm" variant="dangerGhost" onClick={() => remove(c.id)}>
                              <Icon name="trash" className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </>
      ) : (
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink-700">Titre</span>
              <Input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Ex. Guide d’installation rapide"
                required
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink-700">Raccourci (après « / »)</span>
              <Input
                className="font-mono"
                value={form.shortcode}
                onChange={(e) => setForm({ ...form, shortcode: e.target.value })}
                placeholder="bienvenue"
                required
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-700">Dossier</span>
                <Input
                  value={form.folder}
                  onChange={(e) => setForm({ ...form, folder: e.target.value })}
                  placeholder="Général, SAV, Facturation…"
                />
              </label>
              {folders.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {folders.slice(0, 6).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setForm({ ...form, folder: f })}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-2xs font-medium',
                        form.folder === f
                          ? 'border-lagoon-600 bg-lagoon-600 text-white'
                          : 'border-mist-300 bg-mist-50 text-ink-600 hover:border-lagoon-300'
                      )}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-ink-700">Visibilité</span>
              <Select
                value={form.visibility}
                onChange={(e) => setForm({ ...form, visibility: e.target.value as 'personal' | 'shared' })}
              >
                <option value="personal">Personnelle (moi uniquement)</option>
                {isAdmin && <option value="shared">Partagée (toute l’équipe)</option>}
              </Select>
            </label>
          </div>

          {/* Éditeur riche WYSIWYG */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-700">Message formaté</span>
              <div className="flex items-center gap-1">
                <span className="text-2xs text-ink-500">Insérer :</span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertVariable('{{contact}}')}
                  className="rounded-md border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-2xs text-ink-700 hover:border-lagoon-300 hover:bg-lagoon-50"
                >
                  {'{{contact}}'}
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertVariable('{{agent}}')}
                  className="rounded-md border border-mist-300 bg-mist-50 px-1.5 py-0.5 font-mono text-2xs text-ink-700 hover:border-lagoon-300 hover:bg-lagoon-50"
                >
                  {'{{agent}}'}
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-mist-300 bg-white shadow-card focus-within:border-lagoon-500 focus-within:ring-[3px] focus-within:ring-lagoon-500/15">
              {/* Barre de mise en forme */}
              <div className="flex flex-wrap items-center gap-1 border-b border-mist-200 bg-mist-50/80 px-2 py-1.5">
                <FormatBtn label="Gras" onClick={() => execCmd('bold')}>
                  <span className="font-bold">B</span>
                </FormatBtn>
                <FormatBtn label="Italique" onClick={() => execCmd('italic')}>
                  <span className="font-serif italic">I</span>
                </FormatBtn>
                <FormatBtn label="Souligné" onClick={() => execCmd('underline')}>
                  <span className="underline">U</span>
                </FormatBtn>
                <span className="mx-0.5 h-4 w-px bg-mist-300" aria-hidden />
                <FormatBtn label="Liste à puces" onClick={() => execCmd('insertUnorderedList')}>
                  <span>• Liste</span>
                </FormatBtn>
                <FormatBtn label="Liste numérotée" onClick={() => execCmd('insertOrderedList')}>
                  <span>1. Liste</span>
                </FormatBtn>
                <FormatBtn label="Insérer un lien" onClick={() => setLinkOpen((v) => !v)}>
                  <Icon name="external" className="h-3.5 w-3.5" />
                </FormatBtn>
              </div>

              {linkOpen && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-mist-200 bg-lagoon-50/40 px-2.5 py-2">
                  <input
                    type="text"
                    value={linkText}
                    onChange={(e) => setLinkText(e.target.value)}
                    placeholder="Texte du lien"
                    className="h-7 min-w-[110px] flex-1 rounded-md border border-mist-300 bg-white px-2 text-xs text-ink outline-none"
                  />
                  <input
                    type="url"
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    placeholder="https://…"
                    className="h-7 min-w-[140px] flex-1 rounded-md border border-mist-300 bg-white px-2 text-xs text-ink outline-none"
                  />
                  <Button type="button" size="sm" variant="primary" className="h-7 px-2.5" onClick={confirmLink}>
                    Insérer
                  </Button>
                </div>
              )}

              <div
                ref={editorRef}
                contentEditable
                role="textbox"
                aria-multiline="true"
                aria-label="Contenu de la réponse rapide"
                onInput={syncEditorHtml}
                onPaste={(e) => {
                  const files = Array.from(e.clipboardData.items)
                    .filter((it) => it.kind === 'file' && (it.type.startsWith('image/') || it.type.startsWith('video/')))
                    .map((it) => it.getAsFile())
                    .filter((f): f is File => !!f);
                  if (files.length > 0) {
                    e.preventDefault();
                    void uploadMediaFiles(files);
                  }
                }}
                suppressContentEditableWarning
                className="rich-content min-h-[120px] max-h-64 overflow-y-auto px-3 py-2.5 text-ui leading-relaxed text-ink outline-none"
              />
            </div>
            <p className="mt-1 text-2xs text-ink-500">
              Astuce : vous pouvez aussi coller directement une capture d’écran (Ctrl+V) dans la zone ci-dessus.
            </p>
          </div>

          {/* Médias joints : Photos, GIFs, Vidéos & Mini-vidéo d'écran */}
          <div className="rounded-xl border border-mist-200 bg-mist-50/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-ink">Photos, GIFs &amp; vidéos inclus ({form.media.length}/6)</p>
                <p className="text-2xs text-ink-500">
                  Envoyés automatiquement avec le message lorsque vous insérez cette réponse.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  disabled={uploadingMedia || form.media.length >= 6}
                  onClick={() => imageInputRef.current?.click()}
                >
                  <Icon name="paperclip" className="h-3.5 w-3.5" />
                  Photo / GIF
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={uploadingMedia || form.media.length >= 6}
                  onClick={() => videoInputRef.current?.click()}
                >
                  <Icon name="play" className="h-3.5 w-3.5" />
                  Vidéo
                </Button>
                <VideoClipButton
                  disabled={uploadingMedia || form.media.length >= 6}
                  onClipReady={(file) => uploadMediaFiles([file])}
                  onError={(msg) => setError(msg)}
                />
              </div>
            </div>

            {uploadingMedia && (
              <p className="mt-2 text-2xs font-medium text-lagoon-700">Téléversement du média en cours…</p>
            )}

            {form.media.length > 0 && (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {form.media.map((m, idx) => (
                  <div
                    key={m.storage_path}
                    className="group relative overflow-hidden rounded-lg border border-mist-300/80 bg-white shadow-card"
                  >
                    {m.mime_type.startsWith('image/') && m.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.url} alt={m.file_name} className="h-24 w-full object-cover" />
                    ) : m.mime_type.startsWith('video/') && m.url ? (
                      <video src={m.url} controls playsInline preload="metadata" className="h-24 w-full bg-ink-950 object-cover" />
                    ) : (
                      <div className="flex h-24 items-center justify-center bg-mist-100 text-ink-500">
                        <Icon name={m.mime_type.startsWith('video/') ? 'monitor' : 'paperclip'} className="h-5 w-5" />
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-1 px-2 py-1 text-2xs">
                      <span className="truncate font-medium text-ink">{m.file_name}</span>
                      <span className="shrink-0 tabular-nums text-ink-400">{formatBytes(m.size_bytes)}</span>
                    </div>
                    <button
                      type="button"
                      aria-label={`Retirer ${m.file_name}`}
                      onClick={() =>
                        setForm((prev) =>
                          prev ? { ...prev, media: prev.media.filter((_, i) => i !== idx) } : prev
                        )
                      }
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-ink-950/75 text-white hover:bg-coral-600"
                    >
                      <Icon name="close" className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <input
              ref={imageInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/gif,image/webp"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void uploadMediaFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/webm"
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void uploadMediaFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {error && <Notice kind="error">{error}</Notice>}

          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" loading={busy} disabled={busy || uploadingMedia}>
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
            <Button type="button" onClick={() => setForm(null)} disabled={busy}>
              Annuler
            </Button>
          </div>
        </form>
      )}

      <Modal
        open={importOpen}
        onClose={() => !importing && setImportOpen(false)}
        title="Importer des réponses rapides"
        description="Migration directe depuis Crisp, Intercom, Zendesk, Freshdesk, Front, HelpScout ou un fichier CSV / JSON / Markdown."
        size="lg"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-mist-200 bg-mist-50 px-3.5 py-2.5 text-xs">
            <span className="text-ink-600">
              Formats reconnus : <strong>.csv</strong>, <strong>.tsv</strong>, <strong>.json</strong>, <strong>.md</strong>
            </span>
            <button
              type="button"
              onClick={() => downloadCsvBlob('modele-reponses-rapides-luminae.csv', buildCannedCsvTemplate())}
              className="inline-flex items-center gap-1.5 font-semibold text-lagoon-700 hover:underline"
            >
              <Icon name="download" className="h-3.5 w-3.5" />
              Télécharger un modèle CSV
            </button>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void onPickImportFile(f);
            }}
            className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-mist-300 bg-white p-4 text-center"
          >
            <input
              ref={importFileRef}
              type="file"
              accept=".csv,.tsv,.json,.md,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onPickImportFile(f);
                e.target.value = '';
              }}
            />
            <Icon name="upload" className="h-5 w-5 text-lagoon-600" />
            <p className="text-xs text-ink-700">
              {importFileName ? (
                <>
                  Fichier chargé : <strong>{importFileName}</strong>
                </>
              ) : (
                'Glissez votre export ici ou sélectionnez un fichier'
              )}
            </p>
            <Button type="button" size="sm" variant="secondary" onClick={() => importFileRef.current?.click()}>
              Choisir un fichier
            </Button>
          </div>

          <div>
            <label className="mb-1 block text-2xs font-semibold text-ink-600">
              Ou collez directement votre contenu (CSV, JSON ou Markdown)
            </label>
            <textarea
              rows={4}
              value={importRaw}
              onChange={(e) => {
                const v = e.target.value;
                setImportRaw(v);
                runParsePreview(v, importFileName, importConvertVars);
              }}
              placeholder="titre;raccourci;dossier;contenu&#10;Accueil;bonjour;Général;Bonjour {{first_name}}, comment puis-je vous aider ?"
              className="w-full rounded-xl border border-mist-300 bg-white p-2.5 font-mono text-xs text-ink outline-none focus:border-lagoon-500"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-2xs font-semibold text-ink-600">Visibilité des réponses</label>
              <Select
                value={isAdmin ? importVisibility : 'personal'}
                disabled={!isAdmin}
                onChange={(e) => setImportVisibility(e.target.value === 'shared' ? 'shared' : 'personal')}
              >
                {isAdmin && <option value="shared">Partagées avec toute l’équipe</option>}
                <option value="personal">Personnelles (moi uniquement)</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-2xs font-semibold text-ink-600">Si un /raccourci existe déjà</label>
              <Select
                value={importStrategy}
                onChange={(e) => setImportStrategy(e.target.value as 'skip' | 'overwrite' | 'rename')}
              >
                <option value="skip">Ignorer les doublons</option>
                <option value="overwrite">Mettre à jour l’existant</option>
                <option value="rename">Renommer automatiquement (_2)</option>
              </Select>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
            <input
              type="checkbox"
              checked={importConvertVars}
              onChange={(e) => {
                const next = e.target.checked;
                setImportConvertVars(next);
                runParsePreview(importRaw, importFileName, next);
              }}
              className="h-4 w-4 rounded border-mist-300 accent-lagoon-600"
            />
            <span>
              Convertir automatiquement les variables concurrentes (<code>{'{{first_name}}'}</code> →{' '}
              <code>{'{{contact}}'}</code>, <code>{'{{agent.name}}'}</code> → <code>{'{{agent}}'}</code>)
            </span>
          </label>

          {importError && <Notice kind="error">{importError}</Notice>}

          {importPreview && importPreview.items.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-ink">
                  Aperçu : {importPreview.items.length} réponse{importPreview.items.length > 1 ? 's' : ''} prête
                  {importPreview.items.length > 1 ? 's' : ''} à importer ({importPreview.detectedFormat.toUpperCase()})
                </span>
                {importPreview.warnings.length > 0 && (
                  <span className="text-2xs text-sun-700">{importPreview.warnings[0]}</span>
                )}
              </div>
              <div className="max-h-48 overflow-y-auto rounded-xl border border-mist-200 bg-white">
                <table className="w-full text-left text-2xs">
                  <thead className="sticky top-0 border-b border-mist-200 bg-mist-50 text-ink-500">
                    <tr>
                      <th className="px-2.5 py-1.5 font-semibold">Raccourci</th>
                      <th className="px-2.5 py-1.5 font-semibold">Titre</th>
                      <th className="px-2.5 py-1.5 font-semibold">Dossier</th>
                      <th className="px-2.5 py-1.5 font-semibold">Aperçu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-mist-100">
                    {importPreview.items.slice(0, 50).map((it, idx) => (
                      <tr key={`${it.shortcode}-${idx}`}>
                        <td className="px-2.5 py-1.5 font-mono text-lagoon-700">/{it.shortcode}</td>
                        <td className="max-w-[140px] truncate px-2.5 py-1.5 font-medium text-ink">{it.title}</td>
                        <td className="px-2.5 py-1.5 text-ink-500">{it.folder}</td>
                        <td className="max-w-[200px] truncate px-2.5 py-1.5 text-ink-500">
                          {decodeCannedContent(it.content).text}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-mist-200 pt-3">
            <Button type="button" variant="secondary" onClick={() => setImportOpen(false)} disabled={importing}>
              Annuler
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={importing}
              disabled={!importPreview || importPreview.items.length === 0 || importing}
              onClick={executeBulkImport}
            >
              <Icon name="upload" className="h-3.5 w-3.5" />
              Importer {importPreview?.items.length ? `(${importPreview.items.length})` : ''}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );

  if (variant === 'inline') {
    return (
      <div>
        <h3 className="mb-1 text-sm font-semibold text-ink">Réponses rapides</h3>
        <p className="mb-4 text-ui text-ink-500">
          Insérables dans le composeur avec « / » suivi du raccourci : texte mis en forme, photos, GIFs et vidéos.
        </p>
        {body}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="canned-modal-title"
      className="fixed inset-0 z-50 flex items-start justify-end bg-ink-950/40 p-4"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose?.();
      }}
    >
      <div className="flex h-full w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-mist-300 bg-mist-100 shadow-panel">
        <div className="flex items-center justify-between border-b border-mist-300 bg-white px-5 py-4">
          <h3 id="canned-modal-title" className="text-sm font-semibold text-ink">
            Réponses rapides
          </h3>
          <IconButton type="button" onClick={onClose} aria-label="Fermer" label="Fermer">
            <Icon name="close" />
          </IconButton>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{body}</div>
      </div>
    </div>
  );
}

function FormatBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-xs text-ink-700 hover:bg-mist-200/80 hover:text-ink"
    >
      {children}
    </button>
  );
}
