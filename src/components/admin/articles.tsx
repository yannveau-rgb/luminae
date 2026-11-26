'use client';

/**
 * Base de connaissances professionnelle :
 * Éditeur Markdown avec prévisualisation en direct, barre d'outils riche,
 * assistant IA Mistral (polissage, génération FAQ, tags), import/export complet,
 * recherche instantanée et filtres par catégories.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, EmptyState, Field, FormNotice, SaveButton, SkeletonList, inputCls } from './parts';
import { Badge, Button, IconButton } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn, timeAgo } from '@/lib/utils';
import type { ParsedArticle } from '@/lib/knowledge-importer';

interface ArticleRow {
  id: string;
  title: string;
  category: string;
  tags: string[];
  audiences?: string[];
  created_at: string;
  updated_at: string;
  indexed: boolean;
}

interface FormState {
  id: string | null;
  title: string;
  category: string;
  tags: string;
  audiences: string[];
  content: string;
}

const ARTICLE_AUDIENCES = [
  { key: 'all', label: 'Tous (commun)' },
  { key: 'visiteur', label: 'Visiteur' },
  { key: 'candidat', label: 'Candidat' },
  { key: 'intervenant', label: 'Intervenant' },
  { key: 'gestionnaire', label: 'Gestionnaire' }
] as const;

interface ImportState {
  stage: 'upload' | 'preview' | 'importing';
  fileName: string;
  rawContent: string;
  mode: 'append' | 'replace';
  articles: ParsedArticle[];
}

const EMPTY: FormState = { id: null, title: '', category: '', tags: '', audiences: ['all'], content: '' };

export function ArticlesPanel() {
  const [articles, setArticles] = useState<ArticleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [importer, setImporter] = useState<ImportState | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('all');
  const [previewTab, setPreviewTab] = useState<'edit' | 'preview'>('edit');
  const [aiBusy, setAiBusy] = useState<'improve' | 'faq' | 'tags' | null>(null);
  const [urlModalOpen, setUrlModalOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlBusy, setUrlBusy] = useState(false);
  const [urlResults, setUrlResults] = useState<Array<{ title: string; category: string; tags: string[]; content: string }> | null>(null);
  const [gapsModalOpen, setGapsModalOpen] = useState(false);
  const [gaps, setGaps] = useState<Array<{ id: string; question: string; occurrences: number; lastSeenAt: string; reason: string; suggestedCategory: string; coverageScore: number }>>([]);
  const [gapsBusy, setGapsBusy] = useState(false);
  const [generatingGapId, setGeneratingGapId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const unindexedCount = articles.filter((a) => !a.indexed).length;
  const latestUpdate = articles.reduce<string | null>(
    (acc, a) => (!acc || a.updated_at > acc ? a.updated_at : acc),
    null
  );
  const categories = Array.from(new Set(articles.map((a) => a.category).filter(Boolean)));

  const filteredArticles = articles.filter((a) => {
    if (selectedCat === 'unindexed' && a.indexed) return false;
    if (selectedCat !== 'all' && selectedCat !== 'unindexed' && a.category !== selectedCat) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      a.title.toLowerCase().includes(q) ||
      (a.category ?? '').toLowerCase().includes(q) ||
      (a.tags ?? []).some((t) => t.toLowerCase().includes(q))
    );
  });

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/articles', { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      setArticles(j.articles ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function openKnowledgeGaps() {
    setGapsModalOpen(true);
    setGapsBusy(true);
    try {
      const res = await fetch('/api/admin/articles/gaps', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setGaps(data.gaps ?? []);
      }
    } catch {}
    setGapsBusy(false);
  }

  async function generateArticleFromGap(gap: { id: string; question: string; suggestedCategory: string }) {
    setGeneratingGapId(gap.id);
    try {
      const res = await fetch('/api/admin/articles/gaps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: gap.question, suggestedCategory: gap.suggestedCategory })
      });
      const data = await res.json();
      if (res.ok && data.draft) {
        setGapsModalOpen(false);
        setForm({
          id: null,
          title: data.draft.title || gap.question,
          category: data.draft.category || gap.suggestedCategory,
          tags: data.draft.tags || 'faq, support',
          audiences: ['all'],
          content: data.draft.content || ''
        });
        setPreviewTab('edit');
        setNotice({
          kind: 'ok',
          text: 'Brouillon généré par Mistral pour combler cette lacune documentaire. Vérifiez et enregistrez !'
        });
      }
    } catch {}
    setGeneratingGapId(null);
  }

  async function startEdit(id: string) {
    setBusy(true);
    const res = await fetch(`/api/admin/articles/${id}`, { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      const a = j.article;
      setForm({
        id: a.id,
        title: a.title,
        category: a.category ?? '',
        tags: (a.tags ?? []).join(', '),
        audiences: Array.isArray(a.audiences) && a.audiences.length > 0 ? a.audiences : ['all'],
        content: a.content
      });
      setPreviewTab('edit');
      setNotice(null);
    } else {
      setNotice({ kind: 'error', text: 'Impossible de charger l’article.' });
    }
    setBusy(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setNotice(null);
    const payload = {
      title: form.title,
      category: form.category,
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      audiences: form.audiences.length > 0 ? form.audiences : ['all'],
      content: form.content
    };
    const res = await fetch(form.id ? `/api/admin/articles/${form.id}` : '/api/admin/articles', {
      method: form.id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      setForm(null);
      if (j.indexError) {
        setNotice({ kind: 'warn', text: 'Article enregistré mais non indexé (Mistral indisponible). Réenregistrez-le plus tard.' });
      } else {
        setNotice({ kind: 'ok', text: 'Article enregistré et indexé avec succès.' });
      }
      load();
    } else {
      setNotice({ kind: 'error', text: j.error ?? 'L’enregistrement a échoué.' });
    }
    setBusy(false);
  }

  async function runAiAssist(mode: 'improve' | 'faq' | 'tags') {
    if (!form || !form.content.trim() || aiBusy) return;
    setAiBusy(mode);
    try {
      const res = await fetch('/api/admin/articles/ai-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, title: form.title, content: form.content })
      });
      const data = await res.json();
      if (res.ok) {
        if (mode === 'improve' && data.result) {
          setForm({ ...form, content: data.result });
          setNotice({ kind: 'ok', text: 'Article amélioré et structuré avec succès par l’IA Mistral.' });
        } else if (mode === 'faq' && data.result) {
          setForm({ ...form, content: `${form.content.trim()}\n\n---\n\n## ❓ Questions Fréquentes Associées\n\n${data.result}` });
          setNotice({ kind: 'ok', text: 'FAQ générée et ajoutée à l’article.' });
        } else if (mode === 'tags') {
          setForm({
            ...form,
            category: data.category || form.category,
            tags: data.tags ? (form.tags ? `${form.tags}, ${data.tags}` : data.tags) : form.tags
          });
          setNotice({ kind: 'ok', text: 'Catégorie et mots-clés suggérés avec succès.' });
        }
      } else {
        setNotice({ kind: 'error', text: data.error || 'Erreur lors de l’assistance IA.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Impossible de contacter l’assistance IA.' });
    } finally {
      setAiBusy(null);
    }
  }

  function insertMarkdown(prefix: string, suffix: string = '') {
    if (!form) return;
    const textarea = document.getElementById('article-content-area') as HTMLTextAreaElement;
    if (!textarea) {
      setForm({ ...form, content: `${form.content}\n${prefix}${suffix}` });
      return;
    }
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = form.content;
    const selection = text.substring(start, end) || 'texte';
    const replacement = `${prefix}${selection}${suffix}`;
    const newContent = text.substring(0, start) + replacement + text.substring(end);
    setForm({ ...form, content: newContent });
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + prefix.length, start + prefix.length + selection.length);
    }, 50);
  }

  function exportKnowledgeBase() {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(articles, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `luminae-knowledge-base-${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  }

  async function reindex() {
    setBusy(true);
    setNotice({ kind: 'ok', text: 'Indexation en cours… (embeddings Mistral)' });
    const res = await fetch('/api/admin/articles/reindex', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) {
      if (j.indexed === 0 && j.total === 0) {
        setNotice({ kind: 'ok', text: 'Tous les articles sont déjà indexés.' });
      } else if (j.failed > 0) {
        setNotice({ kind: 'warn', text: `${j.indexed} indexé(s), ${j.failed} en échec (Mistral). Réessayez plus tard.` });
      } else {
        setNotice({ kind: 'ok', text: `${j.indexed} article(s) indexé(s) pour la recherche sémantique.` });
      }
      load();
    } else {
      setNotice({ kind: 'error', text: j.error ?? 'La réindexation a échoué.' });
    }
    setBusy(false);
  }

  async function remove(id: string) {
    const res = await fetch(`/api/admin/articles/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setArticles((list) => list.filter((a) => a.id !== id));
      setNotice({ kind: 'ok', text: 'Article supprimé.' });
    } else {
      setNotice({ kind: 'error', text: 'La suppression a échoué.' });
    }
  }

  // ── Traitement du fichier importé ──────────────────────────────────────────
  async function processFile(file: File) {
    setBusy(true);
    setNotice(null);
    try {
      const text = await file.text();
      const res = await fetch('/api/admin/articles/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview',
          rawContent: text,
          fileName: file.name
        })
      });
      const j = await res.json();
      if (res.ok && j.articles && j.articles.length > 0) {
        setImporter({
          stage: 'preview',
          fileName: file.name,
          rawContent: text,
          mode: 'append',
          articles: j.articles
        });
      } else {
        setNotice({ kind: 'error', text: j.error ?? 'Impossible d’extraire des articles de ce fichier.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur lors de la lecture du fichier.' });
    }
    setBusy(false);
  }

  async function executeImport() {
    if (!importer || importer.articles.length === 0) return;
    setBusy(true);
    setImporter({ ...importer, stage: 'importing' });
    try {
      const res = await fetch('/api/admin/articles/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          mode: importer.mode,
          articles: importer.articles
        })
      });
      const j = await res.json();
      if (res.ok) {
        setNotice({
          kind: 'ok',
          text: `${j.count} articles importés avec succès (${j.indexed} indexés pour la recherche sémantique).`
        });
        setImporter(null);
        load();
      } else {
        setNotice({ kind: 'error', text: j.error ?? 'L’importation a échoué.' });
        setImporter({ ...importer, stage: 'preview' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors de l’importation.' });
      setImporter({ ...importer, stage: 'preview' });
    }
    setBusy(false);
  }

  async function handleUrlCrawl(e: React.FormEvent) {
    e.preventDefault();
    if (!urlInput.trim() || urlBusy) return;
    setUrlBusy(true);
    setUrlResults(null);
    try {
      const res = await fetch('/api/admin/articles/ai-crawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: urlInput.trim() })
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.articles)) {
        setUrlResults(data.articles);
      } else {
        setNotice({ kind: 'error', text: data.error || 'Erreur lors de l’analyse de la page.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors de l’appel de l’IA.' });
    } finally {
      setUrlBusy(false);
    }
  }

  async function saveCrawledArticles() {
    if (!urlResults || urlResults.length === 0) return;
    setUrlBusy(true);
    try {
      const res = await fetch('/api/admin/articles/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          mode: 'append',
          articles: urlResults
        })
      });
      const j = await res.json();
      if (res.ok) {
        setNotice({
          kind: 'ok',
          text: `${j.count} articles importés et indexés depuis le web !`
        });
        setUrlModalOpen(false);
        setUrlResults(null);
        setUrlInput('');
        load();
      } else {
        setNotice({ kind: 'error', text: j.error || 'Erreur lors de l’importation.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau.' });
    } finally {
      setUrlBusy(false);
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  }

  // ── VUE 1 : Formulaire d'édition/création d'un article unique ──────────────
  if (form) {
    return (
      <form onSubmit={save} className="animate-fade-in space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">
              {form.id ? 'Modifier l’article' : 'Nouvel article de connaissances'}
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-500">
              Le contenu alimente le bot et le Copilot conseiller : rédigez des réponses claires, précises et structurées.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" onClick={() => setForm(null)}>
              Annuler
            </Button>
            <SaveButton busy={busy} label={form.id ? 'Mettre à jour' : 'Enregistrer & Indexer'} />
          </div>
        </div>

        <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

        <Card className="space-y-4 p-5">
          <Field label="Titre de l'article" required hint="Formulez un titre explicite (ex: Comment effectuer un retour sous 14 jours ?)">
            <input
              className={inputCls}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Ex: Procédure de remboursement et délais bancaires"
              required
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Catégorie" hint="Ex: Livraison, Retours, Tarifs, Support…">
              <input
                className={inputCls}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                placeholder="Retours & Remboursements"
              />
            </Field>
            <Field label="Mots-clés / Tags" hint="Séparés par des virgules pour faciliter la recherche.">
              <input
                className={inputCls}
                value={form.tags}
                onChange={(e) => setForm({ ...form, tags: e.target.value })}
                placeholder="retour, colis, 14 jours, rib, virement"
              />
            </Field>
          </div>

          {/* Audiences autorisées (Cloisonnement RAG par profil) */}
          <div className="rounded-lg border border-mist-200 bg-mist-50/70 p-3">
            <p className="mb-2 text-xs font-semibold text-ink-700">
              Profils autorisés à utiliser cet article (cloisonnement RAG)
            </p>
            <div className="flex flex-wrap gap-1.5">
              {ARTICLE_AUDIENCES.map((aud) => {
                const active = form.audiences.includes(aud.key);
                return (
                  <button
                    key={aud.key}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? form.audiences.filter((k) => k !== aud.key)
                        : aud.key === 'all'
                          ? ['all']
                          : [...form.audiences.filter((k) => k !== 'all'), aud.key];
                      setForm({ ...form, audiences: next.length > 0 ? next : ['all'] });
                    }}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-2xs font-semibold transition',
                      active
                        ? 'border-lagoon-600 bg-lagoon-600 text-white'
                        : 'border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                    )}
                  >
                    {active ? '✓ ' : '+ '}
                    {aud.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Assistant IA Mistral pour la rédaction */}
          <div className="rounded-lg border border-mist-200 bg-mist-50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-aurora-100 text-aurora-600">
                  <Icon name="sparkles" className="h-3.5 w-3.5" />
                </span>
                <span className="text-ui font-semibold text-ink">Assistant IA Mistral</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  disabled={!form.content.trim() || aiBusy !== null}
                  loading={aiBusy === 'improve'}
                  onClick={() => runAiAssist('improve')}
                >
                  {aiBusy === 'improve' ? 'Structuration…' : 'Structurer & Polir'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!form.content.trim() || aiBusy !== null}
                  loading={aiBusy === 'faq'}
                  onClick={() => runAiAssist('faq')}
                >
                  {aiBusy === 'faq' ? 'Génération…' : 'Générer FAQ associée'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!form.content.trim() || aiBusy !== null}
                  loading={aiBusy === 'tags'}
                  onClick={() => runAiAssist('tags')}
                >
                  {aiBusy === 'tags' ? 'Analyse…' : 'Suggérer Catégorie & Tags'}
                </Button>
              </div>
            </div>
          </div>

          {/* Éditeur avec barre d'outils Markdown et onglets Mode Édition / Prévisualisation */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-700">Contenu de l&apos;article</span>
              <div className="flex items-center gap-0.5 rounded-lg bg-mist-200/70 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewTab('edit')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors',
                    previewTab === 'edit' ? 'bg-white text-ink shadow-card' : 'text-ink-500 hover:text-ink'
                  )}
                >
                  <Icon name="edit" className="h-3.5 w-3.5" />
                  Rédiger
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('preview')}
                  className={cn(
                    'rounded-md px-3 py-1 font-medium transition-colors',
                    previewTab === 'preview' ? 'bg-white text-ink shadow-card' : 'text-ink-500 hover:text-ink'
                  )}
                >
                  Aperçu direct
                </button>
              </div>
            </div>

            {previewTab === 'edit' ? (
              <div className="space-y-1.5">
                {/* Barre d'outils Markdown */}
                <div className="flex flex-wrap items-center gap-1 rounded-lg border border-mist-200 bg-mist-50 p-1.5 text-xs text-ink-600">
                  <button
                    type="button"
                    onClick={() => insertMarkdown('## ')}
                    className="rounded-lg px-2 py-1 font-semibold transition-colors hover:bg-mist-100"
                    title="Titre H2"
                  >
                    H2
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('### ')}
                    className="rounded-lg px-2 py-1 font-semibold transition-colors hover:bg-mist-100"
                    title="Titre H3"
                  >
                    H3
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('**', '**')}
                    className="rounded-lg px-2 py-1 font-semibold transition-colors hover:bg-mist-100"
                    title="Gras"
                    aria-label="Gras"
                  >
                    B
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('*', '*')}
                    className="rounded-lg px-2 py-1 italic transition-colors hover:bg-mist-100"
                    title="Italique"
                    aria-label="Italique"
                  >
                    I
                  </button>
                  <span className="mx-1 h-4 w-px bg-mist-300" aria-hidden />
                  <button
                    type="button"
                    onClick={() => insertMarkdown('- ')}
                    className="rounded-lg px-2 py-1 transition-colors hover:bg-mist-100"
                    title="Liste à puces"
                  >
                    • Liste
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('1. ')}
                    className="rounded-lg px-2 py-1 transition-colors hover:bg-mist-100"
                    title="Liste numérotée"
                  >
                    1. Numéroté
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('> 💡 ')}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-mist-100"
                    title="Encadré d'information"
                  >
                    <Icon name="info" className="h-3.5 w-3.5" />
                    Info
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('> ⚠️ ')}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-mist-100"
                    title="Avertissement"
                  >
                    <Icon name="alert" className="h-3.5 w-3.5" />
                    Alerte
                  </button>
                </div>

                <textarea
                  id="article-content-area"
                  className={cn(inputCls, 'font-mono text-xs leading-relaxed')}
                  rows={14}
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  placeholder="Rédigez ici le contenu de l'article en Markdown..."
                  required
                />
              </div>
            ) : (
              <div className="min-h-[320px] space-y-2.5 rounded-lg border border-mist-300 bg-white p-5 text-xs leading-relaxed text-ink">
                <h3 className="mb-3 text-sm font-semibold text-ink">{form.title || 'Titre de l’article'}</h3>
                <div className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-ink-800">
                  {form.content || 'Aucun contenu rédigé.'}
                </div>
              </div>
            )}
          </div>
        </Card>
      </form>
    );
  }

  // ── VUE 2 : Importer un fichier / document complet ────────────────────────
  if (importer) {
    return (
      <div className="animate-fade-in space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-ink">Importer un document</h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-500">
            Déposez un document complet (.md, .json, .csv, .txt) pour le convertir et l’indexer dans la base de connaissances.
          </p>
        </div>

        {importer.stage === 'upload' && (
          <Card className="p-8 text-center">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={cn(
                'flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-10 transition-colors',
                dragActive ? 'border-lagoon-500 bg-lagoon-50' : 'border-mist-300 bg-mist-50 hover:border-mist-400'
              )}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-lagoon-50 text-lagoon-600">
                <Icon name="prechat" className="h-5 w-5" />
              </div>
              <p className="mt-4 text-sm font-semibold text-ink">Glissez-déposez votre document ici</p>
              <p className="mt-1 text-xs text-ink-500">
                Formats acceptés : Markdown (<code className="rounded bg-white px-1">.md</code>), JSON (<code className="rounded bg-white px-1">.json</code>), CSV (<code className="rounded bg-white px-1">.csv</code>), Texte brut (<code className="rounded bg-white px-1">.txt</code>)
              </p>

              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.json,.csv,.tsv,.txt"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    processFile(e.target.files[0]);
                  }
                }}
                className="hidden"
              />

              <Button
                type="button"
                variant="primary"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                className="mt-5"
              >
                Parcourir mes fichiers…
              </Button>
            </div>
            <div className="mt-4">
              <Button type="button" variant="ghost" size="sm" onClick={() => setImporter(null)}>
                Annuler et retourner aux articles
              </Button>
            </div>
          </Card>
        )}

        {importer.stage === 'preview' && (
          <Card className="space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist-200 pb-3">
              <div>
                <p className="text-sm font-semibold text-ink">
                  Aperçu : {importer.articles.length} article(s) détecté(s)
                </p>
                <p className="text-xs text-ink-500">Source : {importer.fileName}</p>
              </div>

              <div className="flex items-center gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                  <input
                    type="radio"
                    name="importMode"
                    value="append"
                    checked={importer.mode === 'append'}
                    onChange={() => setImporter({ ...importer, mode: 'append' })}
                    className="accent-lagoon-600"
                  />
                  <span>Ajouter aux existants</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                  <input
                    type="radio"
                    name="importMode"
                    value="replace"
                    checked={importer.mode === 'replace'}
                    onChange={() => setImporter({ ...importer, mode: 'replace' })}
                    className="accent-lagoon-600"
                  />
                  <span className="font-semibold text-coral-600">Remplacer toute la base</span>
                </label>
              </div>
            </div>

            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {importer.articles.map((art, idx) => (
                <div key={idx} className="rounded-lg border border-mist-200 bg-mist-50 p-3 text-xs">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">{art.title}</span>
                    <Badge>{art.category || 'Général'}</Badge>
                  </div>
                  <p className="line-clamp-2 text-ink-600">{art.content}</p>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-mist-200 pt-3">
              <Button type="button" onClick={() => setImporter(null)}>
                Annuler
              </Button>
              <Button type="button" variant="primary" onClick={executeImport} disabled={busy}>
                Importer {importer.articles.length} article(s)
                <Icon name="arrow-right" className="h-3.5 w-3.5" />
              </Button>
            </div>
          </Card>
        )}
      </div>
    );
  }

  // ── VUE 3 : Liste des articles existants ───────────────────────────────────
  return (
    <div className="animate-fade-in">
      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      {/* État réel de l'indexation : jamais « synchronisé » sans preuve. */}
      {!loading && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-mist-200 bg-white px-3 py-2.5">
          {articles.length === 0 ? (
            <Badge tone="warning" dot>
              Aucune connaissance indexée
            </Badge>
          ) : unindexedCount > 0 ? (
            <Badge tone="warning" dot>
              {unindexedCount} article{unindexedCount > 1 ? 's' : ''} à réindexer
            </Badge>
          ) : (
            <Badge tone="success" dot>
              Recherche sémantique à jour
            </Badge>
          )}
          <span className="text-2xs text-ink-500">
            {articles.length - unindexedCount}/{articles.length} article{articles.length > 1 ? 's' : ''} indexé
            {articles.length - unindexedCount > 1 ? 's' : ''}
          </span>
          {latestUpdate && (
            <span className="text-2xs text-ink-500">
              Dernière modification : {new Date(latestUpdate).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
            </span>
          )}
          <span className="text-2xs text-ink-500">
            L’indexation est vérifiée à chaque chargement depuis la base.
          </span>
        </div>
      )}

      <div className="mb-4 mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs font-medium text-ink-500">
          {loading
            ? 'Chargement…'
            : `${articles.length} article${articles.length > 1 ? 's' : ''}` +
              (unindexedCount > 0 ? ` · ${unindexedCount} non indexé${unindexedCount > 1 ? 's' : ''}` : '')}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {/* Bouton d'exportation */}
          {articles.length > 0 && (
            <Button size="sm" onClick={exportKnowledgeBase} title="Exporter tous les articles au format JSON">
              <Icon name="download" className="h-3.5 w-3.5" />
              Exporter
            </Button>
          )}

          {/* Détecteur de lacunes (repérage lexical ; l'IA n'intervient que pour rédiger le brouillon) */}
          <Button
            type="button"
            size="sm"
            onClick={openKnowledgeGaps}
            title="Identifier les questions visiteurs ayant déclenché une escalade ou un vote négatif"
          >
            <Icon name="search" className="h-3.5 w-3.5" />
            Lacunes
          </Button>

          {/* Bouton d'importation IA depuis un site web ou une FAQ */}
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setUrlModalOpen(true);
              setUrlResults(null);
            }}
          >
            <Icon name="globe" className="h-3.5 w-3.5" />
            Importer par URL
          </Button>

          {/* Bouton d'import de document complet */}
          <Button
            size="sm"
            onClick={() => {
              setImporter({
                stage: 'upload',
                fileName: '',
                rawContent: '',
                mode: 'append',
                articles: []
              });
              setNotice(null);
            }}
          >
            <Icon name="upload" className="h-3.5 w-3.5" />
            Déposer un document
          </Button>

          {unindexedCount > 0 && (
            <Button size="sm" onClick={reindex} disabled={busy}>
              <Icon name="refresh" className="h-3.5 w-3.5" />
              Régénérer les index ({unindexedCount})
            </Button>
          )}

          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              setForm(EMPTY);
              setPreviewTab('edit');
              setNotice(null);
            }}
          >
            <Icon name="plus" className="h-3.5 w-3.5" />
            Nouvel article
          </Button>
        </div>
      </div>

      {/* Barre de recherche en direct et filtres par catégorie */}
      {!loading && articles.length > 0 && (
        <div className="mb-4 space-y-2.5">
          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher par mot-clé, question, tag ou titre…"
              aria-label="Rechercher dans les articles"
              className={cn(inputCls, 'pl-9 pr-9 text-xs')}
            />
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">
              <Icon name="search" className="h-4 w-4" />
            </span>
            {searchQuery && (
              <IconButton
                label="Effacer la recherche"
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-1 top-1/2 h-6 w-6 -translate-y-1/2"
              >
                <Icon name="close" className="h-3.5 w-3.5" />
              </IconButton>
            )}
          </div>

          {/* Pilules de catégories */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setSelectedCat('all')}
              className={cn(
                'rounded-lg px-3 py-1 font-medium transition-colors',
                selectedCat === 'all'
                  ? 'bg-ink text-white'
                  : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
              )}
            >
              Tous ({articles.length})
            </button>

            {unindexedCount > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCat('unindexed')}
                className={cn(
                  'rounded-lg px-3 py-1 font-medium transition-colors',
                  selectedCat === 'unindexed'
                    ? 'bg-coral-600 text-white'
                    : 'border border-coral-300/70 bg-coral-50 text-coral-600 hover:bg-coral-100'
                )}
              >
                Non indexés ({unindexedCount})
              </button>
            )}

            {categories.map((cat) => {
              const count = articles.filter((a) => a.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCat(cat)}
                  className={cn(
                    'rounded-lg px-3 py-1 font-medium transition-colors',
                    selectedCat === cat
                      ? 'bg-lagoon-600 text-white'
                      : 'border border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                  )}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>
        </div>
      )}

      {loading && <SkeletonList count={4} />}

      {!loading && articles.length === 0 && (
        <EmptyState
          icon={<Icon name="knowledge" className="h-5 w-5" />}
          title="Aucun article pour l'instant"
          description="Déposez vos documents d'entreprise (.md, .json, .csv) ou créez des articles manuellement pour que l'IA réponde précisément à vos clients."
          action={
            <Button
              variant="primary"
              onClick={() =>
                setImporter({
                  stage: 'upload',
                  fileName: '',
                  rawContent: '',
                  mode: 'append',
                  articles: []
                })
              }
            >
              <Icon name="prechat" className="h-3.5 w-3.5" />
              Déposer un document (.md, .json, .csv)
            </Button>
          }
        />
      )}

      {!loading && articles.length > 0 && filteredArticles.length === 0 && (
        <EmptyState
          icon={<Icon name="search" className="h-5 w-5" />}
          title="Aucun article correspondant"
          description={`Aucun résultat ne correspond à votre recherche « ${searchQuery} ».`}
          action={
            <Button
              size="sm"
              onClick={() => {
                setSearchQuery('');
                setSelectedCat('all');
              }}
            >
              Réinitialiser les filtres
            </Button>
          }
        />
      )}

      {!loading && filteredArticles.length > 0 && (
        <ul className="space-y-2.5">
          {filteredArticles.map((a) => (
            <li
              key={a.id}
              className="flex items-center gap-3 rounded-xl border border-mist-300/70 bg-white p-4 shadow-card transition-colors hover:border-mist-400"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-ui font-semibold text-ink">{a.title}</p>
                  <Badge tone={a.indexed ? 'success' : 'danger'} dot>
                    {a.indexed ? 'Indexé' : 'Non indexé'}
                  </Badge>
                  {a.category && <Badge>{a.category}</Badge>}
                  {a.tags && a.tags.length > 0 && (
                    <span className="font-mono text-2xs text-ink-500">#{a.tags.slice(0, 3).join(' #')}</span>
                  )}
                </div>
                <p className="mt-1 text-xs text-ink-500">Modifié {timeAgo(a.updated_at)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button size="sm" onClick={() => startEdit(a.id)} disabled={busy}>
                  <Icon name="edit" className="h-3.5 w-3.5" />
                  Modifier
                </Button>
                <IconButton
                  label="Supprimer l'article"
                  onClick={() => remove(a.id)}
                  className="hover:bg-coral-50 hover:text-coral-600"
                >
                  <Icon name="trash" />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* ── MODALE D'IMPORTATION IA DEPUIS UNE URL ─────────────────────────── */}
      {urlModalOpen && (
        <div className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-ink-950/60 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Importer depuis un site web ou une FAQ existante"
            className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border border-mist-300 bg-white p-6 shadow-panel"
          >
            <div className="flex items-center justify-between gap-3 border-b border-mist-200 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-aurora-100 text-aurora-600">
                  <Icon name="globe" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-ink">Importer depuis un site web ou une FAQ existante</h3>
                  <p className="text-xs text-ink-500">
                    Luminae récupère la page, puis l’IA (Mistral) la découpe en articles à relire avant publication.
                  </p>
                </div>
              </div>
              <IconButton label="Fermer" type="button" onClick={() => setUrlModalOpen(false)}>
                <Icon name="close" />
              </IconButton>
            </div>

            <form onSubmit={handleUrlCrawl} className="space-y-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold text-ink-700">URL de la page web ou de la FAQ</span>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://monsite.com/faq ou https://monsite.com/aide"
                    required
                    disabled={urlBusy}
                    className={cn(inputCls, 'flex-1 text-xs')}
                  />
                  <Button type="submit" variant="primary" disabled={urlBusy || !urlInput.trim()} loading={urlBusy} className="shrink-0">
                    {urlBusy ? (
                      'Analyse IA…'
                    ) : (
                      <>
                        <Icon name="sparkles" className="h-3.5 w-3.5" />
                        Analyser & Extraire
                      </>
                    )}
                  </Button>
                </div>
              </label>
            </form>

            {/* Aperçu des articles extraits */}
            {urlResults && (
              <div className="animate-slide-up space-y-3 border-t border-mist-200 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Icon name="check" className="h-3.5 w-3.5 text-lagoon-600" />
                    <span>{urlResults.length} article(s) détecté(s) & structuré(s)</span>
                  </p>
                  <Button type="button" variant="primary" size="sm" onClick={saveCrawledArticles} disabled={urlBusy}>
                    <Icon name="prechat" className="h-3.5 w-3.5" />
                    Tout importer dans la base ({urlResults.length})
                  </Button>
                </div>

                <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                  {urlResults.map((art, idx) => (
                    <div key={idx} className="space-y-1 rounded-lg border border-mist-200 bg-mist-50 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink">{art.title}</span>
                        <Badge tone="success">{art.category}</Badge>
                      </div>
                      <p className="line-clamp-2 text-2xs leading-relaxed text-ink-600">{art.content}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── MODALE DÉTECTEUR DE LACUNES (KNOWLEDGE GAPS) ─────────────────── */}
      {gapsModalOpen && (
        <div className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-ink-950/60 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Détecteur de lacunes documentaires"
            className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border border-mist-300 bg-white p-6 shadow-panel"
          >
            <div className="flex items-center justify-between gap-3 border-b border-mist-200 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sun-50 text-sun-700">
                  <Icon name="search" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-ink">Détecteur de lacunes documentaires</h3>
                  <p className="text-xs text-ink-500">
                    Questions réelles des visiteurs ayant provoqué une escalade ou un vote négatif, non couvertes par la base actuelle.
                  </p>
                </div>
              </div>
              <IconButton label="Fermer" type="button" onClick={() => setGapsModalOpen(false)}>
                <Icon name="close" />
              </IconButton>
            </div>

            {gapsBusy ? (
              <SkeletonList count={3} />
            ) : gaps.length === 0 ? (
              <div className="space-y-1.5 rounded-xl border border-lagoon-200/80 bg-lagoon-50 p-6 text-center">
                <span className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg bg-white/80 text-lagoon-700 shadow-card">
                  <Icon name="check" />
                </span>
                <p className="text-ui font-semibold text-lagoon-700">Aucune lacune critique détectée</p>
                <p className="text-xs text-ink-600">
                  Toutes les questions récentes des visiteurs sont couvertes par votre base de connaissances actuelle.
                </p>
              </div>
            ) : (
              <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
                {gaps.map((g) => (
                  <div
                    key={g.id}
                    className="flex flex-col justify-between gap-3 rounded-lg border border-mist-200 bg-mist-50 p-3.5 transition-colors hover:border-lagoon-300 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="warning">
                          {g.occurrences} demande{g.occurrences > 1 ? 's' : ''}
                        </Badge>
                        <Badge>{g.suggestedCategory}</Badge>
                        <span className="font-mono text-2xs text-ink-500">
                          Recouvrement lexical avec vos articles : {Math.round(g.coverageScore * 100)} %
                        </span>
                      </div>
                      <p className="text-xs font-semibold leading-relaxed text-ink">« {g.question} »</p>
                    </div>

                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={generatingGapId === g.id}
                      loading={generatingGapId === g.id}
                      onClick={() => generateArticleFromGap(g)}
                      className="shrink-0"
                    >
                      {generatingGapId === g.id ? (
                        'Rédaction IA…'
                      ) : (
                        <>
                          <Icon name="sparkles" className="h-3.5 w-3.5" />
                          Générer l’article
                        </>
                      )}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
