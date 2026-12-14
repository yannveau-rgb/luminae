'use client';

/**
 * Base de connaissances professionnelle :
 * Éditeur Markdown avec prévisualisation en direct, barre d'outils riche,
 * assistant IA (polissage, génération FAQ, tags), import/export complet,
 * recherche instantanée et filtres par catégories.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, EmptyState, Field, FormNotice, SaveButton, SkeletonList, inputCls } from './parts';
import { Badge, Button, IconButton } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn, timeAgo } from '@/lib/utils';
import type { ParsedArticle } from '@/lib/knowledge-importer';
import {
  BotScopeSelector,
  ResourceScopeBadges,
  type LinkedBotSummary,
  type ScopeBrandOption
} from './bot-scope-selector';
import { CollectionsMatrix, type CollectionRow } from './collections-matrix';
import { AiCoachPanel } from './ai-coach-panel';
import { RevisionHistoryModal } from './revision-history-modal';
import { parseMarkdownMedia } from '@/lib/markdown-media';

interface ArticleRow {
  id: string;
  title: string;
  category: string;
  tags: string[];
  audiences?: string[];
  collection_id?: string | null;
  collection_name?: string | null;
  collection_public?: boolean | null;
  publish_status?: 'draft' | 'published';
  published_at?: string | null;
  scope?: 'global' | 'scoped';
  bot_ids?: string[];
  bots?: LinkedBotSummary[];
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
  collectionId: string | null;
  scope: 'global' | 'scoped';
  botIds: string[];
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
  scope: 'global' | 'scoped';
  botIds: string[];
  articles: ParsedArticle[];
}

const EMPTY: FormState = {
  id: null,
  title: '',
  category: '',
  tags: '',
  audiences: ['all'],
  collectionId: null,
  scope: 'scoped',
  botIds: [],
  content: ''
};


/** Limite appliquée par le serveur (troncature au-delà). */
const MAX_CONTENT = 12000;

export function ArticlesPanel({ initialBotId }: { initialBotId?: string } = {}) {
  const [articles, setArticles] = useState<ArticleRow[]>([]);
  const [collections, setCollections] = useState<CollectionRow[]>([]);
  const [brands, setBrands] = useState<ScopeBrandOption[]>([]);
  const [viewMode, setViewMode] = useState<'articles' | 'matrix' | 'coach'>('articles');
  const [filterBrandId, setFilterBrandId] = useState<string>('all');
  const [filterBotId, setFilterBotId] = useState<string>(initialBotId ?? 'all');
  const [filterCollectionId, setFilterCollectionId] = useState<string>('all');
  const [filterScope, setFilterScope] = useState<'all' | 'global' | 'scoped'>('all');
  const [urlScope, setUrlScope] = useState<'global' | 'scoped'>('scoped');
  const [urlBotIds, setUrlBotIds] = useState<string[]>(initialBotId ? [initialBotId] : []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [importer, setImporter] = useState<ImportState | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('all');
  const [groupByTheme, setGroupByTheme] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [customThemes, setCustomThemes] = useState<string[]>([]);
  const [newThemeOpen, setNewThemeOpen] = useState(false);
  const [newThemeName, setNewThemeName] = useState('');
  const [renamingTheme, setRenamingTheme] = useState<{ from: string; value: string } | null>(null);
  const [movingArticleId, setMovingArticleId] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<'edit' | 'preview'>('edit');
  const [aiBusy, setAiBusy] = useState<'improve' | 'generate_faq' | 'extract_tags' | null>(null);
  const [urlModalOpen, setUrlModalOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlBusy, setUrlBusy] = useState(false);
  const [urlResults, setUrlResults] = useState<Array<{ title: string; category: string; tags: string[]; content: string }> | null>(null);
  const [gapsModalOpen, setGapsModalOpen] = useState(false);
  const [gaps, setGaps] = useState<Array<{ id: string; question: string; occurrences: number; lastSeenAt: string; reason: string; suggestedCategory: string; coverageScore: number }>>([]);
  const [gapsBusy, setGapsBusy] = useState(false);
  const [gapsError, setGapsError] = useState<string | null>(null);
  // Erreur propre à la génération d'un brouillon : ne doit pas masquer la liste des lacunes.
  const [gapDraftError, setGapDraftError] = useState<string | null>(null);
  const [generatingGapId, setGeneratingGapId] = useState<string | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ entityType: 'article'; entityId: string; title: string } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [mediaUploading, setMediaUploading] = useState(false);

  const unindexedCount = articles.filter((a) => !a.indexed).length;
  const uncategorizedCount = articles.filter((a) => !(a.category ?? '').trim()).length;
  const latestUpdate = articles.reduce<string | null>(
    (acc, a) => (!acc || a.updated_at > acc ? a.updated_at : acc),
    null
  );
  const categories = Array.from(
    new Set([
      ...articles.map((a) => (a.category ?? '').trim()).filter(Boolean),
      ...customThemes.map((t) => t.trim()).filter(Boolean)
    ])
  ).sort((a, b) => a.localeCompare(b, 'fr'));

  const visibleBotsForFilter =
    filterBrandId === 'all'
      ? brands.flatMap((b) => b.bots.map((bt) => ({ ...bt, brandName: b.name })))
      : (brands.find((b) => b.id === filterBrandId)?.bots ?? []).map((bt) => ({
          ...bt,
          brandName: brands.find((b) => b.id === filterBrandId)?.name ?? ''
        }));

  const filteredArticles = articles.filter((a) => {
    const scope = a.scope === 'global' ? 'global' : 'scoped';
    if (filterCollectionId === 'none' && a.collection_id) return false;
    if (filterCollectionId !== 'all' && filterCollectionId !== 'none' && a.collection_id !== filterCollectionId) {
      return false;
    }
    if (filterScope !== 'all' && scope !== filterScope) return false;
    if (filterBotId !== 'all') {
      const botIds = a.bot_ids ?? [];
      if ((a.collection_id || scope !== 'global') && !botIds.includes(filterBotId)) return false;
    } else if (filterBrandId !== 'all') {
      const bots = a.bots ?? [];
      if ((a.collection_id || scope !== 'global') && !bots.some((b) => b.brand_id === filterBrandId)) return false;
    }

    const cat = (a.category ?? '').trim();
    if (selectedCat === 'unindexed' && a.indexed) return false;
    if (selectedCat === 'uncategorized' && cat !== '') return false;
    if (selectedCat !== 'all' && selectedCat !== 'unindexed' && selectedCat !== 'uncategorized' && cat !== selectedCat) {
      return false;
    }
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      a.title.toLowerCase().includes(q) ||
      cat.toLowerCase().includes(q) ||
      (a.tags ?? []).some((t) => t.toLowerCase().includes(q))
    );
  });

  function createTheme(e: React.FormEvent) {
    e.preventDefault();
    const clean = newThemeName.trim().slice(0, 60);
    if (!clean) return;
    if (!categories.includes(clean)) {
      setCustomThemes((prev) => [...prev, clean]);
    }
    setSelectedCat(clean);
    setNewThemeName('');
    setNewThemeOpen(false);
    setNotice({ kind: 'ok', text: `Thème « ${clean} » prêt : ajoutez-y votre premier article.` });
  }

  async function submitRenameTheme(e: React.FormEvent) {
    e.preventDefault();
    if (!renamingTheme) return;
    const next = renamingTheme.value.trim().slice(0, 60);
    const from = renamingTheme.from;
    if (!next || next === from) {
      setRenamingTheme(null);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const hasArticlesInTheme = articles.some((a) => (a.category ?? '').trim() === from);
      if (hasArticlesInTheme) {
        const res = await fetch('/api/admin/articles/themes', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fromName: from, nextName: next })
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          setNotice({ kind: 'error', text: j.error ?? 'Impossible de renommer ce thème.' });
          return;
        }
        setArticles((list) => list.map((a) => ((a.category ?? '').trim() === from ? { ...a, category: next } : a)));
      }
      setCustomThemes((prev) => prev.map((t) => (t === from ? next : t)));
      if (selectedCat === from) setSelectedCat(next);
      setRenamingTheme(null);
      setNotice({ kind: 'ok', text: `Thème renommé en « ${next} ».` });
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : le thème n’a pas pu être renommé.' });
    } finally {
      setBusy(false);
    }
  }

  async function dissolveTheme(themeName: string) {
    const count = articles.filter((a) => (a.category ?? '').trim() === themeName).length;
    if (
      count > 0 &&
      !window.confirm(
        `Retirer le thème « ${themeName} » ? Les ${count} article(s) seront conservés dans « Sans thème ».`
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      if (count > 0) {
        const res = await fetch('/api/admin/articles/themes', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fromName: themeName, nextName: '' })
        });
        if (!res.ok) {
          setNotice({ kind: 'error', text: 'Impossible de retirer ce thème.' });
          return;
        }
        setArticles((list) => list.map((a) => ((a.category ?? '').trim() === themeName ? { ...a, category: '' } : a)));
      }
      setCustomThemes((prev) => prev.filter((t) => t !== themeName));
      if (selectedCat === themeName) setSelectedCat('all');
      setNotice({ kind: 'ok', text: `Thème « ${themeName} » retiré.` });
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : le thème n’a pas pu être retiré.' });
    } finally {
      setBusy(false);
    }
  }

  async function moveArticleToTheme(articleId: string, nextTheme: string) {
    setMovingArticleId(articleId);
    try {
      const res = await fetch(`/api/admin/articles/${articleId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: nextTheme })
      });
      if (res.ok) {
        setArticles((list) => list.map((a) => (a.id === articleId ? { ...a, category: nextTheme } : a)));
        setNotice({
          kind: 'ok',
          text: nextTheme ? `Article déplacé dans « ${nextTheme} ».` : 'Article déplacé dans « Sans thème ».'
        });
      } else {
        setNotice({ kind: 'error', text: 'Impossible de changer le thème de cet article.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : le thème de l’article n’a pas été modifié.' });
    } finally {
      setMovingArticleId(null);
    }
  }

  function defaultTargetBotIds(): string[] {
    if (filterBotId !== 'all') return [filterBotId];
    if (filterBrandId !== 'all') {
      const br = brands.find((b) => b.id === filterBrandId);
      if (br && br.bots.length > 0) return br.bots.map((bt) => bt.id);
    }
    const allBots = brands.flatMap((b) => b.bots);
    return allBots.length === 1 ? [allBots[0].id] : [];
  }

  function defaultCollectionId(): string | null {
    if (filterCollectionId !== 'all' && filterCollectionId !== 'none') return filterCollectionId;
    if (filterBotId !== 'all') {
      const match = collections.find((c) => c.bot_ids.includes(filterBotId));
      if (match) return match.id;
    }
    if (filterBrandId !== 'all') {
      const match = collections.find((c) => c.brand_id === filterBrandId);
      if (match) return match.id;
    }
    return collections[0]?.id ?? null;
  }

  function openNewArticle(prefillTheme?: string) {
    const activeTheme =
      prefillTheme ??
      (selectedCat !== 'all' && selectedCat !== 'unindexed' && selectedCat !== 'uncategorized' ? selectedCat : '');
    setForm({
      ...EMPTY,
      category: activeTheme,
      collectionId: defaultCollectionId(),
      scope: 'scoped',
      botIds: defaultTargetBotIds()
    });
    setPreviewTab('edit');
    setNotice(null);
  }

  const load = useCallback(async () => {
    try {
      const [res, brandsRes, colsRes] = await Promise.all([
        fetch('/api/admin/articles', { cache: 'no-store' }),
        fetch('/api/admin/brands', { cache: 'no-store' }),
        fetch('/api/admin/collections', { cache: 'no-store' })
      ]);
      if (colsRes.ok) {
        const cj = await colsRes.json().catch(() => ({}));
        setCollections(cj.collections ?? []);
      }
      if (brandsRes.ok) {
        const bj = await brandsRes.json().catch(() => ({}));
        const loadedBrands: ScopeBrandOption[] = (bj.brands ?? []).map((b: any) => ({
          id: b.id,
          name: b.name,
          primary_color: b.primary_color || '#0B7A6E',
          status: b.status,
          bots: b.bots ?? []
        }));
        setBrands(loadedBrands);
        if (initialBotId) {
          const ownerBrand = loadedBrands.find((b) => b.bots.some((bt) => bt.id === initialBotId));
          if (ownerBrand) setFilterBrandId(ownerBrand.id);
        }
      }
      if (res.ok) {
        const j = await res.json();
        setArticles(j.articles ?? []);
        setLoadError(null);
      } else {
        const j = await res.json().catch(() => ({}));
        setLoadError(j.error ?? 'Impossible de charger les articles.');
      }
    } catch {
      setLoadError('Erreur réseau : impossible de charger les articles.');
    } finally {
      setLoading(false);
    }
  }, [initialBotId]);

  useEffect(() => {
    load();
  }, [load]);

  async function openKnowledgeGaps() {
    setGapsModalOpen(true);
    setGapsBusy(true);
    setGapsError(null);
    try {
      const params = new URLSearchParams();
      if (filterBotId !== 'all') params.set('botId', filterBotId);
      else if (filterBrandId !== 'all') params.set('brandId', filterBrandId);
      const qs = params.toString();
      const res = await fetch(`/api/admin/articles/gaps${qs ? `?${qs}` : ''}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setGaps(data.gaps ?? []);
      } else {
        const j = await res.json().catch(() => ({}));
        setGapsError(j.error ?? 'La détection des lacunes a échoué.');
      }
    } catch {
      setGapsError('Erreur réseau : la détection des lacunes a échoué.');
    } finally {
      setGapsBusy(false);
    }
  }

  async function generateArticleFromGap(gap: { id: string; question: string; suggestedCategory: string }) {
    setGapDraftError(null);
    setGeneratingGapId(gap.id);
    try {
      const res = await fetch('/api/admin/articles/gaps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: gap.question,
          suggestedCategory: gap.suggestedCategory,
          botId: filterBotId !== 'all' ? filterBotId : undefined
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.draft) {
        setGapsModalOpen(false);
        setForm({
          id: null,
          title: data.draft.title || gap.question,
          category: data.draft.category || gap.suggestedCategory,
          tags: data.draft.tags || 'faq, support',
          audiences: ['all'],
          collectionId: defaultCollectionId(),
          scope: 'scoped',
          botIds: defaultTargetBotIds(),
          content: data.draft.content || ''
        });
        setPreviewTab('edit');
        setNotice(
          data.fallback
            ? { kind: 'warn', text: 'Gabarit à compléter (l’IA n’a pas répondu). Rédigez la réponse puis enregistrez.' }
            : {
                kind: 'ok',
                text: 'Brouillon généré par l’IA pour combler cette lacune documentaire. Vérifiez et enregistrez !'
              }
        );
      } else {
        setGapDraftError(data.error ?? 'Le brouillon n’a pas pu être généré.');
      }
    } catch {
      setGapDraftError('Erreur réseau : le brouillon n’a pas pu être généré.');
    } finally {
      setGeneratingGapId(null);
    }
  }

  async function startEdit(id: string) {
    setBusy(true);
    try {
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
          collectionId: a.collection_id ?? null,
          scope: a.scope === 'global' ? 'global' : 'scoped',
          botIds: Array.isArray(a.bot_ids) ? a.bot_ids : [],
          content: a.content
        });
        setPreviewTab('edit');
        setNotice(null);
      } else {
        setNotice({ kind: 'error', text: 'Impossible de charger l’article.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : impossible de charger l’article.' });
    } finally {
      setBusy(false);
    }
  }

  async function saveWithStatus(publishStatus: 'draft' | 'published') {
    if (!form) return;
    // Le champ limite la frappe, mais l'IA (FAQ, Structurer) peut dépasser : le serveur
    // tronquerait alors en silence la fin de l'article.
    if (form.content.length > MAX_CONTENT) {
      setNotice({
        kind: 'error',
        text: `Contenu trop long (${form.content.length.toLocaleString('fr-FR')} / 12 000 caractères) : raccourcissez-le avant d’enregistrer.`
      });
      return;
    }
    if (collections.length > 0 && !form.collectionId) {
      setNotice({
        kind: 'error',
        text: 'Sélectionnez une collection pour cet article avant d’enregistrer.'
      });
      return;
    }
    if (collections.length === 0 && form.scope === 'scoped' && form.botIds.length === 0) {
      setNotice({
        kind: 'error',
        text: 'Sélectionnez au moins un assistant associé (ou passez en partage global) avant d’enregistrer.'
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    const payload = {
      title: form.title,
      category: form.category,
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      audiences: form.audiences.length > 0 ? form.audiences : ['all'],
      publish_status: publishStatus,
      ...(form.collectionId
        ? { collection_id: form.collectionId }
        : {
            collection_id: null,
            scope: form.scope,
            bot_ids: form.scope === 'global' ? [] : form.botIds
          }),
      content: form.content
    };
    try {
      const res = await fetch(form.id ? `/api/admin/articles/${form.id}` : '/api/admin/articles', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        setForm(null);
        if (publishStatus === 'draft') {
          setNotice({ kind: 'ok', text: 'Brouillon d’article enregistré (invisible pour le bot et /aide).' });
        } else if (j.indexError) {
          setNotice({ kind: 'warn', text: 'Article publié mais non indexé (IA indisponible). Utilisez « Réindexer » plus tard.' });
        } else if (j.article && j.article.indexed === false) {
          setNotice({ kind: 'warn', text: 'Article publié mais non indexé. Utilisez « Réindexer » pour le rendre disponible au bot.' });
        } else {
          setNotice({ kind: 'ok', text: 'Article publié et indexé avec succès.' });
        }
        load();
      } else {
        setNotice({ kind: 'error', text: j.error ?? 'L’enregistrement a échoué.' });
      }
    } catch {
      // Le formulaire reste ouvert : le brouillon de l'utilisateur n'est pas perdu.
      setNotice({ kind: 'error', text: 'Erreur réseau : l’enregistrement a échoué, votre saisie est conservée.' });
    } finally {
      setBusy(false);
    }
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    void saveWithStatus('published');
  }

  async function runAiAssist(mode: 'improve' | 'generate_faq' | 'extract_tags') {
    if (!form || !form.content.trim() || aiBusy) return;
    setAiBusy(mode);
    try {
      const res = await fetch('/api/admin/articles/ai-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, title: form.title, content: form.content })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        // Mises à jour fonctionnelles : l'utilisateur a pu continuer à saisir pendant l'appel.
        if (mode === 'improve' && data.result) {
          setForm((f) => (f ? { ...f, content: data.result } : f));
          setNotice({ kind: 'ok', text: 'Article amélioré et structuré avec succès par l’IA.' });
        } else if (mode === 'generate_faq' && data.result) {
          setForm((f) =>
            f ? { ...f, content: `${f.content.trim()}\n\n---\n\n## Questions Fréquentes Associées\n\n${data.result}` } : f
          );
          setNotice({ kind: 'ok', text: 'FAQ générée et ajoutée à l’article.' });
        } else if (mode === 'extract_tags') {
          setForm((f) => {
            if (!f) return f;
            // Fusion dédupliquée (casse et espaces ignorés) des tags existants et suggérés.
            const seen = new Set<string>();
            const merged = `${f.tags},${typeof data.tags === 'string' ? data.tags : ''}`
              .split(',')
              .map((t) => t.trim())
              .filter((t) => {
                const k = t.toLowerCase();
                if (!k || seen.has(k)) return false;
                seen.add(k);
                return true;
              });
            return { ...f, category: data.category || f.category, tags: merged.join(', ') };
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

  async function uploadArticleMedia(file: File | undefined) {
    if (!file || !form) return;
    setMediaUploading(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/articles/media', { method: 'POST', body: fd });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.media?.url) {
        setNotice({ kind: 'error', text: j?.error || 'Impossible de téléverser ce média.' });
        return;
      }
      const label = (file.name || 'média').replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '').slice(0, 60) || 'média';
      const snippet =
        j.media.kind === 'video'
          ? `\n![video:${label}](${j.media.url})\n`
          : `\n![${label}](${j.media.url})\n`;
      const textarea = document.getElementById('article-content-area') as HTMLTextAreaElement | null;
      if (textarea) {
        const start = textarea.selectionStart ?? form.content.length;
        const end = textarea.selectionEnd ?? form.content.length;
        const nextContent = form.content.slice(0, start) + snippet + form.content.slice(end);
        setForm({ ...form, content: nextContent });
      } else {
        setForm({ ...form, content: `${form.content}${snippet}` });
      }
      setNotice({
        kind: 'ok',
        text: j.media.kind === 'video' ? 'Vidéo insérée dans l’article.' : 'Image insérée dans l’article.'
      });
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors du téléversement du média.' });
    } finally {
      setMediaUploading(false);
    }
  }

  async function exportKnowledgeBase() {
    // La liste affichée est volontairement légère (sans contenu) : on relit la version complète.
    let full: unknown[];
    try {
      const res = await fetch('/api/admin/articles?full=1', { cache: 'no-store' });
      if (!res.ok) throw new Error('http');
      full = (await res.json()).articles ?? [];
    } catch {
      setNotice({ kind: 'error', text: 'L’export a échoué : impossible de récupérer le contenu des articles.' });
      return;
    }
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(full, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `luminae-knowledge-base-${new Date().toISOString().slice(0, 10)}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  }

  async function reindex() {
    setBusy(true);
    setNotice({ kind: 'ok', text: 'Indexation en cours… (embeddings IA)' });
    try {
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
          setNotice({ kind: 'warn', text: `${j.indexed} indexé(s), ${j.failed} en échec (IA). Réessayez plus tard.` });
        } else {
          setNotice({ kind: 'ok', text: `${j.indexed} article(s) indexé(s) pour la recherche sémantique.` });
        }
        load();
      } else {
        setNotice({ kind: 'error', text: j.error ?? 'La réindexation a échoué.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : la réindexation a échoué.' });
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    const title = articles.find((a) => a.id === id)?.title ?? 'cet article';
    if (!window.confirm(`Supprimer définitivement « ${title} » ? Cette suppression est physique et irréversible.`)) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/articles/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setArticles((list) => list.filter((a) => a.id !== id));
        setNotice({ kind: 'ok', text: 'Article supprimé.' });
      } else {
        setNotice({ kind: 'error', text: 'La suppression a échoué.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : la suppression a échoué.' });
    } finally {
      setBusy(false);
    }
  }

  /** Message de bilan d'un import : reflète les échecs d'indexation, d'insertion et le plafonnement. */
  function importSummary(j: any, sent: number, suffix = ''): { kind: 'ok' | 'warn' | 'error'; text: string } {
    const count = Number(j.count) || 0;
    const failedIndex = Number(j.failedIndex) || 0;
    const notInserted = Math.max(0, Math.min(sent, Number(j.max) || sent) - count);
    const parts = [`${count} importé(s)${suffix}`];
    if (failedIndex > 0) parts.push(`${failedIndex} non indexé(s) — utilisez « Réindexer »`);
    if (notInserted > 0) parts.push(`${notInserted} non enregistré(s)`);
    if (j.truncated) parts.push(`import plafonné à ${j.max} articles sur ${j.detected} détectés`);
    const detail = Array.isArray(j.errors) && j.errors.length > 0 ? ` (${j.errors[0]})` : '';
    const problem = failedIndex > 0 || notInserted > 0 || j.truncated;
    return {
      kind: count === 0 && problem ? 'error' : problem ? 'warn' : 'ok',
      text: `${parts.join(', ')}.${problem ? detail : ''}`
    };
  }

  // ── Traitement du fichier importé ──────────────────────────────────────────
  async function processFile(file: File) {
    // Même filtre que le sélecteur de fichiers : le glisser-déposer l'ignorait.
    if (!/\.(md|json|csv|tsv|txt)$/i.test(file.name)) {
      setNotice({ kind: 'error', text: 'Format non pris en charge : utilisez un fichier .md, .json, .csv, .tsv ou .txt.' });
      return;
    }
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
        if (j.truncated) {
          setNotice({
            kind: 'warn',
            text: `${j.detected} articles détectés : seuls les ${j.max} premiers seront importés.`
          });
        }
        setImporter({
          stage: 'preview',
          fileName: file.name,
          rawContent: text,
          mode: 'append',
          scope: importer?.scope ?? 'scoped',
          botIds: importer?.botIds?.length ? importer.botIds : defaultTargetBotIds(),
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
    if (importer.scope === 'scoped' && importer.botIds.length === 0) {
      setNotice({
        kind: 'error',
        text: 'Sélectionnez au moins un assistant cible ou choisissez le partage global.'
      });
      return;
    }
    if (importer.mode === 'replace' && (importer.scope !== 'scoped' || importer.botIds.length !== 1)) {
      setNotice({
        kind: 'error',
        text: 'Le mode « Remplacer » ne peut être utilisé que lorsqu’un seul assistant spécifique est sélectionné.'
      });
      return;
    }
    if (
      importer.mode === 'replace' &&
      !window.confirm(
        `Remplacer uniquement les articles dédiés à l’assistant sélectionné avant d’importer ${importer.articles.length} nouvel(s) article(s) ? (Les articles partagés et des autres marques seront conservés.)`
      )
    ) {
      return;
    }
    setBusy(true);
    setImporter({ ...importer, stage: 'importing' });
    try {
      const res = await fetch('/api/admin/articles/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          mode: importer.mode,
          scope: importer.scope,
          bot_ids: importer.scope === 'global' ? [] : importer.botIds,
          articles: importer.articles
        })
      });
      const j = await res.json();
      if (res.ok) {
        setNotice(importSummary(j, importer.articles.length, ` (${j.indexed} indexé(s))`));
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
    if (urlScope === 'scoped' && urlBotIds.length === 0) {
      setNotice({ kind: 'error', text: 'Sélectionnez au moins un assistant ou le partage global.' });
      return;
    }
    setUrlBusy(true);
    try {
      const res = await fetch('/api/admin/articles/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'import',
          mode: 'append',
          scope: urlScope,
          bot_ids: urlScope === 'global' ? [] : urlBotIds,
          articles: urlResults
        })
      });
      const j = await res.json();
      if (res.ok) {
        setNotice(importSummary(j, urlResults.length, ' depuis le web'));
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
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={() => setForm(null)}>
              Annuler
            </Button>
            <Button
              type="button"
              disabled={busy || !form.title.trim() || !form.content.trim()}
              onClick={() => void saveWithStatus('draft')}
            >
              Enregistrer en brouillon
            </Button>
            <SaveButton busy={busy} label={form.id ? 'Publier les modifications' : 'Publier & Indexer'} />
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
            <Field label="Thème" hint="Choisissez un thème existant ou saisissez-en un nouveau.">
              <div className="space-y-2">
                <input
                  className={inputCls}
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  placeholder="Ex: Facturation, Livraison, Compte client…"
                />
                {categories.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {categories.map((cat) => {
                      const active = form.category.trim() === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setForm({ ...form, category: cat })}
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 text-2xs font-medium transition-colors',
                            active
                              ? 'border-lagoon-600 bg-lagoon-600 text-white'
                              : 'border-mist-300 bg-mist-50 text-ink-600 hover:border-lagoon-300 hover:bg-lagoon-50 hover:text-lagoon-700'
                          )}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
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

          {/* Collection & visibilité (remplace le réglage bot par bot sur chaque article) */}
          {collections.length > 0 ? (
            <div className="rounded-lg border border-mist-200 bg-mist-50/70 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-700">Collection documentaire *</span>
                <button
                  type="button"
                  onClick={() => {
                    setForm(null);
                    setViewMode('matrix');
                  }}
                  className="text-2xs font-semibold text-lagoon-700 hover:underline"
                >
                  Gérer les abonnements (grille Collections × Bots) →
                </button>
              </div>
              <select
                aria-label="Collection de cet article"
                value={form.collectionId ?? ''}
                onChange={(e) => setForm({ ...form, collectionId: e.target.value || null })}
                className={inputCls}
                required
              >
                <option value="">— Choisir une collection —</option>
                {collections.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.name} · {col.brand_name ?? 'Partagée'} ({col.is_public_help_center ? 'Publique /aide' : 'Privée'})
                  </option>
                ))}
              </select>
              {(() => {
                const selectedCol = collections.find((c) => c.id === form.collectionId);
                if (!selectedCol) return null;
                return (
                  <div className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-600">
                    <span>Assistants abonnés :</span>
                    {selectedCol.bots.length === 0 ? (
                      <span className="text-sun-700 font-medium">Aucun assistant abonné (article inactif dans le bot)</span>
                    ) : (
                      selectedCol.bots.map((bt) => (
                        <Badge key={bt.id} tone="success">
                          {bt.brand_name} · {bt.display_name || bt.name}
                        </Badge>
                      ))
                    )}
                  </div>
                );
              })()}
            </div>
          ) : (
            <BotScopeSelector
              scope={form.scope}
              botIds={form.botIds}
              brands={brands}
              disabled={busy}
              resourceLabel="cet article"
              onChange={({ scope, botIds }) => setForm({ ...form, scope, botIds })}
            />
          )}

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
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-2xs font-semibold transition',
                      active
                        ? 'border-lagoon-600 bg-lagoon-600 text-white'
                        : 'border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                    )}
                  >
                    <Icon name={active ? 'check' : 'plus'} className="h-3 w-3" />
                    <span>{aud.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Assistant IA pour la rédaction */}
          <div className="rounded-lg border border-mist-200 bg-mist-50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-aurora-100 text-aurora-600">
                  <Icon name="sparkles" className="h-3.5 w-3.5" />
                </span>
                <span className="text-ui font-semibold text-ink">Assistant IA</span>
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
                  loading={aiBusy === 'generate_faq'}
                  onClick={() => runAiAssist('generate_faq')}
                >
                  {aiBusy === 'generate_faq' ? 'Génération…' : 'Générer FAQ associée'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!form.content.trim() || aiBusy !== null}
                  loading={aiBusy === 'extract_tags'}
                  onClick={() => runAiAssist('extract_tags')}
                >
                  {aiBusy === 'extract_tags' ? 'Analyse…' : 'Suggérer Catégorie & Tags'}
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
                    onClick={() => insertMarkdown('> [Info] ')}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-mist-100"
                    title="Encadré d'information"
                  >
                    <Icon name="info" className="h-3.5 w-3.5" />
                    Info
                  </button>
                  <button
                    type="button"
                    onClick={() => insertMarkdown('> [Attention] ')}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-mist-100"
                    title="Avertissement"
                  >
                    <Icon name="alert" className="h-3.5 w-3.5" />
                    Alerte
                  </button>
                  <input
                    ref={mediaInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      void uploadArticleMedia(f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={mediaUploading}
                    onClick={() => mediaInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-lagoon-700 transition-colors hover:bg-lagoon-50 disabled:opacity-50"
                    title="Téléverser une image (PNG, JPG, GIF, WebP) ou une vidéo (MP4, WebM)"
                  >
                    <Icon name="upload" className="h-3.5 w-3.5" />
                    {mediaUploading ? 'Envoi…' : 'Image / Vidéo'}
                  </button>
                </div>

                <textarea
                  id="article-content-area"
                  className={cn(inputCls, 'font-mono text-xs leading-relaxed')}
                  rows={14}
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  placeholder="Rédigez ici le contenu de l'article en Markdown..."
                  maxLength={MAX_CONTENT}
                  required
                />
                <p
                  className={cn(
                    'mt-1 text-right text-2xs',
                    form.content.length > MAX_CONTENT ? 'font-semibold text-coral-600' : 'text-ink-600'
                  )}
                >
                  {form.content.length.toLocaleString('fr-FR')} / 12 000
                </p>
              </div>
            ) : (
              <div className="min-h-[320px] space-y-3 rounded-lg border border-mist-300 bg-white p-5 text-xs leading-relaxed text-ink">
                <h3 className="text-sm font-semibold text-ink">{form.title || 'Titre de l’article'}</h3>
                {(() => {
                  const parsed = parseMarkdownMedia(form.content);
                  if (!form.content.trim()) {
                    return <p className="text-ink-500">Aucun contenu rédigé.</p>;
                  }
                  return (
                    <>
                      {parsed.text && (
                        <div className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-ink-800">
                          {parsed.text}
                        </div>
                      )}
                      {parsed.images.length > 0 && (
                        <div className="grid gap-3 pt-1 sm:grid-cols-2">
                          {parsed.images.map((img, i) => (
                            <a
                              key={`${img.url}-${i}`}
                              href={img.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="overflow-hidden rounded-xl border border-mist-200 bg-mist-50 transition hover:border-lagoon-400"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={img.url} alt={img.alt || 'Illustration'} className="max-h-60 w-full object-contain" />
                            </a>
                          ))}
                        </div>
                      )}
                      {parsed.videos.length > 0 && (
                        <div className="space-y-3 pt-1">
                          {parsed.videos.map((vid, i) => (
                            <div key={`${vid.url}-${i}`} className="overflow-hidden rounded-xl border border-mist-200 bg-mist-50 p-2">
                              <p className="mb-1.5 text-[11px] font-semibold text-ink-700">{vid.title}</p>
                              <video
                                src={vid.url}
                                controls
                                playsInline
                                preload="metadata"
                                className="max-h-72 w-full rounded-lg bg-ink-950"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                      {parsed.links.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {parsed.links.map((lk, i) => (
                            <a
                              key={`${lk.url}-${i}`}
                              href={lk.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-lagoon-200 bg-lagoon-50 px-2.5 py-1 text-[11px] font-medium text-lagoon-700 hover:bg-lagoon-100"
                            >
                              <span>{lk.label}</span>
                            </a>
                          ))}
                        </div>
                      )}
                    </>
                  );
                })()}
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
                  <span className="font-semibold text-coral-600">Remplacer les articles de ce bot</span>
                </label>
              </div>
            </div>

            <BotScopeSelector
              scope={importer.scope}
              botIds={importer.botIds}
              brands={brands}
              disabled={busy}
              resourceLabel="ces articles importés"
              onChange={({ scope, botIds }) => setImporter({ ...importer, scope, botIds })}
            />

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

  // ── VUE 3 : Espace organisé par Thèmes + Articles ──────────────────────────
  const activeThemeLabel =
    selectedCat === 'all'
      ? 'Tous les articles'
      : selectedCat === 'unindexed'
        ? 'Articles à réindexer'
        : selectedCat === 'uncategorized'
          ? 'Sans thème'
          : selectedCat;

  const groupedByTheme = groupByTheme && selectedCat === 'all'
    ? Array.from(
        filteredArticles.reduce((map, art) => {
          const key = (art.category ?? '').trim() || 'Sans thème';
          const arr = map.get(key) ?? [];
          arr.push(art);
          map.set(key, arr);
          return map;
        }, new Map<string, ArticleRow[]>())
      ).sort(([a], [b]) => (a === 'Sans thème' ? 1 : b === 'Sans thème' ? -1 : a.localeCompare(b, 'fr')))
    : null;

  function renderArticleItem(a: ArticleRow) {
    const currentCat = (a.category ?? '').trim();
    return (
      <li
        key={a.id}
        className="flex flex-col gap-3 rounded-xl border border-mist-300/70 bg-white p-3.5 shadow-card transition-colors hover:border-mist-400 sm:flex-row sm:items-center"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => startEdit(a.id)}
              className="truncate text-left text-ui font-semibold text-ink hover:text-lagoon-700"
            >
              {a.title}
            </button>
            <Badge tone={a.indexed ? 'success' : 'danger'} dot>
              {a.indexed ? 'Indexé' : 'À réindexer'}
            </Badge>
            {a.publish_status === 'draft' && <Badge tone="warning">Brouillon</Badge>}
            {a.collection_name ? (
              <Badge tone="info">{a.collection_name}</Badge>
            ) : (
              <Badge tone="warning">Sans collection</Badge>
            )}
            <ResourceScopeBadges scope={a.scope} bots={a.bots} compact />
            {a.tags && a.tags.length > 0 && (
              <span className="font-mono text-2xs text-ink-500">#{a.tags.slice(0, 3).join(' #')}</span>
            )}
          </div>
          <p className="mt-1 text-2xs text-ink-500">Modifié {timeAgo(a.updated_at)}</p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5 self-end sm:self-center">
          {/* Sélecteur rapide de thème (déplacement en 1 clic sans ouvrir l'article) */}
          <select
            aria-label={`Thème de ${a.title}`}
            value={currentCat}
            disabled={movingArticleId === a.id}
            onChange={(e) => moveArticleToTheme(a.id, e.target.value)}
            className="h-8 max-w-[150px] cursor-pointer truncate rounded-lg border border-mist-300 bg-mist-50 px-2 text-2xs font-medium text-ink-700 outline-none transition-colors hover:border-mist-400 focus:border-lagoon-500 disabled:opacity-50"
          >
            <option value="">Sans thème</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <IconButton
            label={`Historique de ${a.title}`}
            onClick={() => setHistoryTarget({ entityType: 'article', entityId: a.id, title: a.title })}
          >
            <Icon name="clock" className="h-3.5 w-3.5" />
          </IconButton>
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
    );
  }

  return (
    <div className="animate-fade-in space-y-4">
      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      {/* Barre supérieure épurée : statut d'indexation + actions essentielles */}
      <div className="flex flex-col gap-3 rounded-xl border border-mist-200 bg-white px-4 py-3 shadow-card sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {loading ? (
            <span className="text-xs text-ink-500">Chargement…</span>
          ) : articles.length === 0 ? (
            <Badge tone="warning" dot>
              Aucune connaissance indexée
            </Badge>
          ) : unindexedCount > 0 ? (
            <Badge tone="warning" dot>
              {unindexedCount} à réindexer
            </Badge>
          ) : (
            <Badge tone="success" dot>
              Base IA à jour
            </Badge>
          )}
          {!loading && (
            <span className="text-xs text-ink-500">
              {articles.length} article{articles.length > 1 ? 's' : ''} · {categories.length} thème
              {categories.length > 1 ? 's' : ''}
              {latestUpdate &&
                ` · MàJ ${new Date(latestUpdate).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })}`}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-mist-200/70 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('articles')}
              className={cn(
                'rounded-md px-2.5 py-1 font-medium transition-colors',
                viewMode === 'articles' ? 'bg-white text-ink shadow-card' : 'text-ink-600 hover:text-ink'
              )}
            >
              Articles ({articles.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={cn(
                'rounded-md px-2.5 py-1 font-medium transition-colors',
                viewMode === 'matrix' ? 'bg-white text-ink shadow-card' : 'text-ink-600 hover:text-ink'
              )}
            >
              Collections × Bots ({collections.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('coach')}
              className={cn(
                'rounded-md px-2.5 py-1 font-medium transition-colors',
                viewMode === 'coach' ? 'bg-white text-ink shadow-card' : 'text-ink-600 hover:text-ink'
              )}
            >
              Coach IA
            </button>
          </div>

          {unindexedCount > 0 && (
            <Button size="sm" onClick={reindex} disabled={busy}>
              <Icon name="refresh" className="h-3.5 w-3.5" />
              Réindexer ({unindexedCount})
            </Button>
          )}

          <Button size="sm" variant="primary" onClick={() => openNewArticle()}>
            <Icon name="plus" className="h-3.5 w-3.5" />
            Nouvel article
          </Button>

          {/* Menu « Outils & Import » pour alléger l'interface */}
          <div className="relative">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              aria-expanded={toolsMenuOpen}
              onClick={() => setToolsMenuOpen((o) => !o)}
            >
              <Icon name="more" className="h-4 w-4" />
              <span>Importer &amp; outils</span>
            </Button>

            {toolsMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-ink-950/35 backdrop-blur-[2px] sm:bg-ink-950/15 sm:backdrop-blur-none"
                  onClick={() => setToolsMenuOpen(false)}
                  aria-hidden
                />
                <div className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] top-auto z-50 max-h-[75dvh] overflow-y-auto animate-pop-in rounded-2xl border border-mist-300 bg-white p-2 shadow-panel ring-1 ring-ink/10 sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-auto sm:right-0 sm:top-10 sm:max-h-none sm:w-64 sm:overflow-visible sm:rounded-xl sm:p-1.5">
                  <div className="mb-1 flex items-center justify-between border-b border-mist-200 px-2 pb-2 sm:hidden">
                    <span className="text-xs font-semibold text-ink">Importer &amp; outils</span>
                    <button
                      type="button"
                      onClick={() => setToolsMenuOpen(false)}
                      aria-label="Fermer le menu"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-500 hover:bg-mist-100 hover:text-ink"
                    >
                      <Icon name="close" className="h-4 w-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setUrlBotIds(defaultTargetBotIds());
                      setUrlModalOpen(true);
                      setUrlResults(null);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100 sm:min-h-0"
                  >
                    <Icon name="globe" className="h-4 w-4 text-lagoon-600" />
                    <div>
                      <span className="block">Importer depuis une URL (IA)</span>
                      <span className="block text-2xs font-normal text-ink-500">Extrait une FAQ ou page web</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      setImporter({
                        stage: 'upload',
                        fileName: '',
                        rawContent: '',
                        mode: 'append',
                        scope: 'scoped',
                        botIds: defaultTargetBotIds(),
                        articles: []
                      });
                      setNotice(null);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100 sm:min-h-0"
                  >
                    <Icon name="upload" className="h-4 w-4 text-ink-500" />
                    <div>
                      <span className="block">Déposer un document</span>
                      <span className="block text-2xs font-normal text-ink-500">.md, .json, .csv, .txt</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      openKnowledgeGaps();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100 sm:min-h-0"
                  >
                    <Icon name="search" className="h-4 w-4 text-sun-600" />
                    <div>
                      <span className="block">Détecter les lacunes</span>
                      <span className="block text-2xs font-normal text-ink-500">Questions sans réponse</span>
                    </div>
                  </button>
                  {articles.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        exportKnowledgeBase();
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100 sm:min-h-0"
                    >
                      <Icon name="download" className="h-4 w-4 text-ink-500" />
                      <span>Exporter toute la base (.json)</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {viewMode === 'coach' ? (
        <AiCoachPanel
          botId={filterBotId !== 'all' ? filterBotId : null}
          brandId={filterBrandId !== 'all' ? filterBrandId : null}
        />
      ) : viewMode === 'matrix' ? (
        <CollectionsMatrix
          collections={collections}
          brands={brands}
          onUpdated={load}
          onViewArticles={(colId) => {
            setFilterCollectionId(colId);
            setViewMode('articles');
          }}
        />
      ) : (
      /* Disposition 2 colonnes : Colonne Thèmes à gauche + Articles à droite */
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        {/* ── COLONNE THÈMES ─────────────────────────────────────────────── */}
        <aside className="w-full shrink-0 rounded-xl border border-mist-200 bg-white p-3 shadow-card lg:sticky lg:top-4 lg:w-64">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-2xs font-semibold uppercase tracking-wider text-ink-500">Thèmes</h2>
            <button
              type="button"
              onClick={() => setNewThemeOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs font-semibold text-lagoon-700 hover:bg-lagoon-50"
            >
              <Icon name="plus" className="h-3 w-3" />
              Nouveau
            </button>
          </div>

          {newThemeOpen && (
            <form onSubmit={createTheme} className="mb-2.5 flex items-center gap-1.5 rounded-lg border border-lagoon-200 bg-lagoon-50/50 p-1.5">
              <input
                type="text"
                autoFocus
                value={newThemeName}
                onChange={(e) => setNewThemeName(e.target.value)}
                placeholder="Nom du thème…"
                className="min-w-0 flex-1 rounded-md border border-mist-300 bg-white px-2 py-1 text-xs text-ink outline-none focus:border-lagoon-500"
              />
              <Button type="submit" size="sm" variant="primary" disabled={!newThemeName.trim()} className="h-7 px-2">
                OK
              </Button>
            </form>
          )}

          <nav aria-label="Thèmes de la base de connaissances" className="space-y-0.5">
            <button
              type="button"
              onClick={() => setSelectedCat('all')}
              className={cn(
                'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors',
                selectedCat === 'all' ? 'bg-lagoon-50 text-lagoon-700' : 'text-ink-700 hover:bg-mist-100'
              )}
            >
              <span className="flex items-center gap-2 truncate">
                <Icon name="knowledge" className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Tous les articles</span>
              </span>
              <span className="rounded-md bg-white/80 px-1.5 py-0.5 text-2xs font-semibold tabular-nums text-ink-500">
                {articles.length}
              </span>
            </button>

            {unindexedCount > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCat('unindexed')}
                className={cn(
                  'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors',
                  selectedCat === 'unindexed' ? 'bg-coral-50 text-coral-600' : 'text-coral-600 hover:bg-coral-50/60'
                )}
              >
                <span className="flex items-center gap-2 truncate">
                  <Icon name="alert" className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">À réindexer</span>
                </span>
                <span className="rounded-md bg-coral-100 px-1.5 py-0.5 text-2xs font-semibold tabular-nums">
                  {unindexedCount}
                </span>
              </button>
            )}

            {uncategorizedCount > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCat('uncategorized')}
                className={cn(
                  'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors',
                  selectedCat === 'uncategorized' ? 'bg-sun-50 text-sun-700' : 'text-ink-600 hover:bg-mist-100'
                )}
              >
                <span className="truncate">Sans thème</span>
                <span className="rounded-md bg-mist-100 px-1.5 py-0.5 text-2xs font-semibold tabular-nums text-ink-500">
                  {uncategorizedCount}
                </span>
              </button>
            )}

            {categories.length > 0 && <div className="my-2 border-t border-mist-200" />}

            {categories.map((cat) => {
              const count = articles.filter((a) => (a.category ?? '').trim() === cat).length;
              const isRenaming = renamingTheme?.from === cat;

              if (isRenaming) {
                return (
                  <form key={cat} onSubmit={submitRenameTheme} className="flex items-center gap-1 rounded-lg bg-mist-50 p-1">
                    <input
                      type="text"
                      autoFocus
                      value={renamingTheme.value}
                      onChange={(e) => setRenamingTheme({ from: cat, value: e.target.value })}
                      className="min-w-0 flex-1 rounded border border-lagoon-400 bg-white px-2 py-1 text-xs text-ink outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Valider le renommage"
                      className="flex h-6 w-6 items-center justify-center rounded bg-lagoon-600 text-white"
                    >
                      <Icon name="check" className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingTheme(null)}
                      aria-label="Annuler"
                      className="flex h-6 w-6 items-center justify-center rounded text-ink-500 hover:bg-mist-200"
                    >
                      <Icon name="close" className="h-3 w-3" />
                    </button>
                  </form>
                );
              }

              return (
                <div
                  key={cat}
                  className={cn(
                    'group flex items-center gap-1 rounded-lg pr-1 transition-colors',
                    selectedCat === cat ? 'bg-lagoon-50 text-lagoon-700' : 'text-ink-700 hover:bg-mist-100'
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedCat(cat)}
                    className="flex min-w-0 flex-1 items-center justify-between px-2.5 py-2 text-left text-xs font-medium"
                  >
                    <span className="truncate">{cat}</span>
                    <span className="ml-2 shrink-0 text-2xs font-semibold tabular-nums text-ink-400 group-hover:hidden">
                      {count}
                    </span>
                  </button>
                  <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                    <button
                      type="button"
                      title="Renommer ce thème"
                      aria-label={`Renommer ${cat}`}
                      onClick={() => setRenamingTheme({ from: cat, value: cat })}
                      className="flex h-6 w-6 items-center justify-center rounded text-ink-500 hover:bg-white hover:text-ink"
                    >
                      <Icon name="edit" className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Retirer ce thème"
                      aria-label={`Retirer ${cat}`}
                      onClick={() => dissolveTheme(cat)}
                      className="flex h-6 w-6 items-center justify-center rounded text-ink-500 hover:bg-coral-50 hover:text-coral-600"
                    >
                      <Icon name="trash" className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}

            {categories.length === 0 && !loading && (
              <p className="px-2.5 py-2 text-2xs leading-relaxed text-ink-400">
                Créez des thèmes (ex. Livraison, Facturation, Compte) pour classer vos articles.
              </p>
            )}
          </nav>
        </aside>

        {/* ── COLONNE ARTICLES ───────────────────────────────────────────── */}
        <div className="min-w-0 flex-1 space-y-3">
          {/* Filtres multi-marques et multi-bots */}
          {!loading && brands.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-mist-200 bg-white px-3 py-2 shadow-card">
              <span className="text-2xs font-semibold uppercase tracking-wider text-ink-400">Périmètre :</span>
              <select
                aria-label="Filtrer par marque"
                value={filterBrandId}
                onChange={(e) => {
                  const nextBrand = e.target.value;
                  setFilterBrandId(nextBrand);
                  setFilterBotId('all');
                }}
                className="h-8 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500"
              >
                <option value="all">Toutes les marques ({brands.length})</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrer par assistant"
                value={filterBotId}
                onChange={(e) => setFilterBotId(e.target.value)}
                className="h-8 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500"
              >
                <option value="all">Tous les assistants</option>
                {visibleBotsForFilter.map((bt) => (
                  <option key={bt.id} value={bt.id}>
                    {filterBrandId === 'all' ? `${bt.brandName} · ${bt.display_name || bt.name}` : bt.display_name || bt.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrer par collection"
                value={filterCollectionId}
                onChange={(e) => setFilterCollectionId(e.target.value)}
                className="h-8 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500"
              >
                <option value="all">Toutes les collections ({collections.length})</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.article_count})
                  </option>
                ))}
                <option value="none">Sans collection</option>
              </select>

              <select
                aria-label="Filtrer par type de partage"
                value={filterScope}
                onChange={(e) => setFilterScope(e.target.value as 'all' | 'global' | 'scoped')}
                className="h-8 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500"
              >
                <option value="all">Tous les partages</option>
                <option value="global">Partagés globalement</option>
                <option value="scoped">Spécifiques à des bots</option>
              </select>

              {(filterBrandId !== 'all' || filterBotId !== 'all' || filterCollectionId !== 'all' || filterScope !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterBrandId('all');
                    setFilterBotId('all');
                    setFilterCollectionId('all');
                    setFilterScope('all');
                  }}
                  className="ml-auto text-2xs font-medium text-lagoon-700 hover:underline"
                >
                  Tout afficher
                </button>
              )}
            </div>
          )}

          {/* Recherche + en-tête du thème actif */}
          {!loading && articles.length > 0 && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Rechercher dans « ${activeThemeLabel} »…`}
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

              {selectedCat === 'all' && categories.length > 0 && (
                <button
                  type="button"
                  aria-pressed={groupByTheme}
                  onClick={() => setGroupByTheme((v) => !v)}
                  className={cn(
                    'h-9 shrink-0 rounded-lg border px-3 text-xs font-medium transition-colors',
                    groupByTheme
                      ? 'border-lagoon-300 bg-lagoon-50 text-lagoon-700'
                      : 'border-mist-300 bg-white text-ink-600 hover:bg-mist-50'
                  )}
                >
                  Grouper par thème
                </button>
              )}
            </div>
          )}

          {loading && <SkeletonList count={4} />}

          {!loading && loadError && (
            <EmptyState
              icon={<Icon name="alert" className="h-5 w-5" />}
              title="Chargement impossible"
              description={loadError}
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    setLoading(true);
                    load();
                  }}
                >
                  Réessayer
                </Button>
              }
            />
          )}

          {!loading && !loadError && articles.length === 0 && (
            <EmptyState
              icon={<Icon name="knowledge" className="h-5 w-5" />}
              title="Aucun article pour l'instant"
              description="Créez des thèmes, déposez vos documents (.md, .json, .csv) ou rédigez un premier article pour que l’IA réponde précisément à vos clients."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="primary" size="sm" onClick={() => openNewArticle()}>
                    <Icon name="plus" className="h-3.5 w-3.5" />
                    Créer un article
                  </Button>
                  <Button
                    size="sm"
                    onClick={() =>
                      setImporter({
                        stage: 'upload',
                        fileName: '',
                        rawContent: '',
                        mode: 'append',
                        scope: 'scoped',
                        botIds: defaultTargetBotIds(),
                        articles: []
                      })
                    }
                  >
                    <Icon name="upload" className="h-3.5 w-3.5" />
                    Importer un document
                  </Button>
                </div>
              }
            />
          )}

          {!loading && articles.length > 0 && filteredArticles.length === 0 && (
            <EmptyState
              icon={<Icon name="knowledge" className="h-5 w-5" />}
              title={searchQuery ? 'Aucun article correspondant' : `Aucun article dans « ${activeThemeLabel} »`}
              description={
                searchQuery
                  ? `Aucun résultat pour « ${searchQuery} ».`
                  : 'Ajoutez directement un premier article dans ce thème.'
              }
              action={
                searchQuery ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCat('all');
                    }}
                  >
                    Réinitialiser les filtres
                  </Button>
                ) : (
                  <Button size="sm" variant="primary" onClick={() => openNewArticle()}>
                    <Icon name="plus" className="h-3.5 w-3.5" />
                    Ajouter un article dans ce thème
                  </Button>
                )
              }
            />
          )}

          {!loading && groupedByTheme && groupedByTheme.length > 0 && (
            <div className="space-y-4">
              {groupedByTheme.map(([themeName, list]) => (
                <section key={themeName} className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-600">{themeName}</h3>
                      <Badge tone="neutral">{list.length}</Badge>
                    </div>
                    {themeName !== 'Sans thème' && (
                      <button
                        type="button"
                        onClick={() => openNewArticle(themeName)}
                        className="text-2xs font-semibold text-lagoon-700 hover:underline"
                      >
                        + Article
                      </button>
                    )}
                  </div>
                  <ul className="space-y-2">{list.map(renderArticleItem)}</ul>
                </section>
              ))}
            </div>
          )}

          {!loading && !groupedByTheme && filteredArticles.length > 0 && (
            <ul className="space-y-2">{filteredArticles.map(renderArticleItem)}</ul>
          )}
        </div>
      </div>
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
                    Luminae récupère la page, puis l’IA la découpe en articles à relire avant publication.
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

                <BotScopeSelector
                  scope={urlScope}
                  botIds={urlBotIds}
                  brands={brands}
                  disabled={urlBusy}
                  resourceLabel="ces articles extraits"
                  onChange={({ scope, botIds }) => {
                    setUrlScope(scope);
                    setUrlBotIds(botIds);
                  }}
                />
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

            {gapDraftError && !gapsBusy && (
              <p role="alert" className="mb-2 rounded-lg border border-coral-300 bg-coral-50 px-3 py-2 text-xs font-medium text-coral-600">
                {gapDraftError}
              </p>
            )}
            {gapsBusy ? (
              <SkeletonList count={3} />
            ) : gapsError ? (
              <div className="space-y-2 rounded-xl border border-coral-300 bg-coral-50 p-6 text-center">
                <p className="text-ui font-semibold text-coral-600">{gapsError}</p>
                <Button type="button" size="sm" onClick={openKnowledgeGaps}>
                  Réessayer
                </Button>
              </div>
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
      <RevisionHistoryModal target={historyTarget} onClose={() => setHistoryTarget(null)} />
    </div>
  );
}
