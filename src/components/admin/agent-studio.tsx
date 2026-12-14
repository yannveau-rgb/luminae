'use client';

/**
 * Studio de l'agent : un seul parcours guidé pour l'identité, le ton, les
 * règles et les messages. Les réglages avancés (seuil de pertinence, nombre
 * d'articles) sont repliés : ils ne sont pas nécessaires pour démarrer.
 *
 * Le panneau ne prétend jamais tester l'IA : le test réel se fait dans
 * « Tester l'agent », qui utilise le moteur effectivement déployé.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Icon, type IconName } from '@/components/icons';
import { Badge, Button, Card, Field, InfoHint, Input, Notice, SaveBar, Section, Select, Skeleton, Switch, Tabs, Textarea } from '@/components/ui';
import { BotOrb } from '@/components/widget/parts';
import { cn } from '@/lib/utils';
import { usePageChrome } from './page-chrome';
import { AiProviderPanel } from './ai-provider-panel';
import { AgentTestPanel } from './agent-test';
import { DRAFT_KEY } from './agent-draft';
import type { BotSettings } from '@/lib/types';

type AgentSettings = BotSettings & { updated_at?: string };

type StudioMode = 'general' | 'collections' | 'provider' | 'test';

// Le widget affiche 4 questions rapides : en accepter davantage en créait
// d'invisibles pour le visiteur.
const MAX_SUGGESTIONS = 4;

const ACCENT_SWATCHES = ['#0B7A6E', '#0F2233', '#2563EB', '#7C3AED', '#C7452F', '#9A5B00'];

const TONE_PRESETS = [
  {
    id: 'warm',
    icon: 'user' as IconName,
    label: 'Chaleureux',
    summary: 'Accueillant et souriant',
    vibe: 'Chaleureux, bienveillant, dynamique et souriant',
    tone: 'casual' as const,
    length: 'normal' as const
  },
  {
    id: 'pro',
    icon: 'shield' as IconName,
    label: 'Professionnel',
    summary: 'Courtois et rassurant',
    vibe: 'Expert, courtois, rassurant et rigoureux',
    tone: 'formal' as const,
    length: 'normal' as const
  },
  {
    id: 'direct',
    icon: 'canned' as IconName,
    label: 'Direct',
    summary: 'Bref et orienté solution',
    vibe: 'Concis, rapide, axé sur les faits et les solutions',
    tone: 'casual' as const,
    length: 'concise' as const
  },
  {
    id: 'sales',
    icon: 'megaphone' as IconName,
    label: 'Conseil',
    summary: 'Guidé et commercial',
    vibe: 'Conseiller commercial enthousiaste, met en avant les produits et les promotions',
    tone: 'casual' as const,
    length: 'normal' as const
  }
];

const FIELDS: (keyof AgentSettings)[] = [
  'bot_name',
  'accent_color',
  'avatar_url',
  'company_name',
  'company_activity',
  'company_description',
  'brand_vibe',
  'custom_instructions',
  'operating_guidelines',
  'welcome_message',
  'fallback_message',
  'offline_message',
  'tone',
  'reply_length',
  'small_talk_enabled',
  'suggestions',
  'rag_threshold',
  'rag_top_k',
  'privacy_url'
];

function fingerprint(s: AgentSettings): string {
  const subset: Record<string, unknown> = {};
  for (const f of FIELDS) subset[f] = s[f] ?? null;
  return JSON.stringify(subset);
}

/**
 * `suggestions` peut arriver sous forme d'objet JSONB (ligne historique ou
 * réponse d'API non normalisée). On ne laisse jamais un objet atteindre le
 * rendu : l'écran plantait sur `.join` après un enregistrement.
 */
function suggestionList(value: unknown, fallback: string[] = []): string[] {
  return Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string') : fallback;
}

export function AgentStudio({
  onNavigate,
  initialMode = 'general'
}: {
  onNavigate: (tab: string) => void;
  initialMode?: StudioMode;
}) {
  const searchParams = useSearchParams();
  const urlBotId = searchParams?.get('botId') ?? null;
  const [botsList, setBotsList] = useState<Array<{
    id: string;
    name: string;
    display_name: string;
    status: string;
    is_default: boolean;
    brand_id: string;
    brand?: { id: string; name: string; primary_color: string } | null;
  }>>([]);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(urlBotId);
  const [studioMode, setStudioMode] = useState<StudioMode>(initialMode);
  const [botCollections, setBotCollections] = useState<
    Array<{ id: string; name: string; brand_name: string | null; is_public_help_center: boolean; bot_ids: string[]; article_count: number }>
  >([]);
  const [collectionsBusyId, setCollectionsBusyId] = useState<string | null>(null);
  const [legacyContextOpen, setLegacyContextOpen] = useState(false);
  const inWorkspace = usePageChrome();
  const [saved, setSaved] = useState<AgentSettings | null>(null);
  const [draft, setDraft] = useState<AgentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [customVibeOpen, setCustomVibeOpen] = useState(false);
  const [newSuggestion, setNewSuggestion] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    if (urlBotId) setSelectedBotId(urlBotId);
  }, [urlBotId]);

  useEffect(() => {
    fetch('/api/admin/bots', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j?.bots) return;
        setBotsList(j.bots);
        setSelectedBotId((prev) => {
          if (prev && j.bots.some((b: { id: string }) => b.id === prev)) return prev;
          const def = j.bots.find((b: { is_default: boolean }) => b.is_default) ?? j.bots[0];
          return def?.id ?? null;
        });
      })
      .catch(() => {});
  }, []);

  const draftStorageKey = selectedBotId ? `${DRAFT_KEY}:${selectedBotId}` : DRAFT_KEY;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const qs = selectedBotId ? `?botId=${encodeURIComponent(selectedBotId)}` : '';
      const res = await fetch(`/api/admin/bot-settings${qs}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status === 404 ? 'Réglages introuvables : le jeu de données initial n’a pas été exécuté.' : `HTTP ${res.status}`);
      const j = (await res.json()) as { settings: AgentSettings; bot?: { id: string } };
      if (!selectedBotId && j.bot?.id) setSelectedBotId(j.bot.id);
      setSaved(j.settings);

      let restored: AgentSettings | null = null;
      try {
        const raw = sessionStorage.getItem(draftStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as AgentSettings;
          if (parsed && typeof parsed === 'object' && fingerprint(parsed) !== fingerprint(j.settings)) {
            restored = {
              ...j.settings,
              ...parsed,
              suggestions: suggestionList(parsed.suggestions, suggestionList(j.settings.suggestions))
            };
          }
        }
      } catch {
        /* brouillon illisible : on ignore */
      }

      setDraft(restored ?? { ...j.settings, suggestions: suggestionList(j.settings.suggestions) });
      if (restored) {
        setNotice({ kind: 'warn', text: 'Un brouillon non enregistré a été restauré. Il n’est pas encore appliqué aux visiteurs.' });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Impossible de charger les réglages.');
    } finally {
      setLoading(false);
    }
  }, [selectedBotId, draftStorageKey]);

  useEffect(() => {
    load();
  }, [load]);

  const dirty = useMemo(() => !!saved && !!draft && fingerprint(saved) !== fingerprint(draft), [saved, draft]);

  // Conserve le brouillon tant qu'il diffère de la configuration enregistrée.
  // Il survit ainsi à une navigation ou à un rechargement accidentel.
  useEffect(() => {
    if (!saved || !draft) return;
    try {
      if (dirty) sessionStorage.setItem(draftStorageKey, JSON.stringify(draft));
      else sessionStorage.removeItem(draftStorageKey);
    } catch {
      /* stockage indisponible : la saisie reste en mémoire */
    }
  }, [draft, dirty, saved, draftStorageKey]);

  // Quitter la page avec des modifications non enregistrées doit être explicite.
  useEffect(() => {
    if (!dirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (studioMode !== 'collections') return;
    fetch('/api/admin/collections', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (Array.isArray(j?.collections)) setBotCollections(j.collections);
      })
      .catch(() => {});
  }, [studioMode, selectedBotId]);

  function set<K extends keyof AgentSettings>(key: K, value: AgentSettings[K]) {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setNotice(null);
    setErrors((prev) => {
      if (!prev[key as string]) return prev;
      const next = { ...prev };
      delete next[key as string];
      return next;
    });
  }

  function validate(s: AgentSettings): Record<string, string> {
    const e: Record<string, string> = {};
    if (!s.bot_name?.trim()) e.bot_name = 'Le nom de l’assistant est obligatoire.';
    if (!/^#[0-9a-fA-F]{6}$/.test(s.accent_color ?? '')) e.accent_color = 'Couleur attendue au format #RRGGBB.';
    if (s.privacy_url) {
      try {
        if (new URL(s.privacy_url).protocol !== 'https:') throw new Error();
      } catch {
        e.privacy_url = 'Adresse https attendue (ex. https://exemple.fr/confidentialite).';
      }
    }
    if (s.avatar_url) {
      try {
        if (new URL(s.avatar_url).protocol !== 'https:') throw new Error();
      } catch {
        e.avatar_url = 'Adresse https attendue.';
      }
    }
    if (!(s.rag_threshold >= 0 && s.rag_threshold <= 1)) e.rag_threshold = 'Valeur entre 0 et 1.';
    if (!(s.rag_top_k >= 1 && s.rag_top_k <= 10)) e.rag_top_k = 'Valeur entre 1 et 10.';
    return e;
  }

  async function save() {
    if (!draft) return;
    const e = validate(draft);
    setErrors(e);
    if (Object.keys(e).length > 0) {
      setNotice({ kind: 'error', text: 'Corrigez les champs signalés avant d’enregistrer.' });
      setAdvancedOpen(e.rag_threshold || e.rag_top_k ? true : advancedOpen);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/bot-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...draft,
          ...(selectedBotId ? { botId: selectedBotId } : {}),
          suggestions: (draft.suggestions ?? []).filter(Boolean)
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'La sauvegarde a échoué. Vos saisies sont conservées.' });
        return;
      }
      setSaved(j.settings);
      setDraft({ ...j.settings, suggestions: suggestionList(j.settings.suggestions) });
      try {
        sessionStorage.removeItem(draftStorageKey);
      } catch {
        /* ignore */
      }
      setNotice({
        kind: 'ok',
        text: 'Réglages enregistrés. Ils s’appliquent immédiatement aux nouvelles conversations du widget.'
      });
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : la sauvegarde n’a pas abouti. Vos saisies sont conservées.' });
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    if (!saved) return;
    setDraft({ ...saved, suggestions: saved.suggestions ?? [] });
    try {
      sessionStorage.removeItem(draftStorageKey);
    } catch {
      /* ignore */
    }
    setNotice(null);
    setErrors({});
  }

  // Le banc de test reçoit le brouillon en direct (prop) : il teste exactement
  // ce qui est à l'écran, enregistré ou non.
  function openTest() {
    setStudioMode('test');
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (loadError || !draft) {
    return (
      <Notice
        kind="error"
        title="Réglages de l’agent indisponibles"
        action={
          <Button size="sm" onClick={load}>
            Réessayer
          </Button>
        }
      >
        {loadError}
      </Notice>
    );
  }

  const presetsActive = TONE_PRESETS.find((p) => p.vibe === draft.brand_vibe);

  function switchStudioMode(next: StudioMode) {
    if (next === studioMode) return;
    setStudioMode(next);
  }

  async function toggleBotCollection(col: { id: string; bot_ids: string[] }) {
    if (!selectedBotId) return;
    setCollectionsBusyId(col.id);
    const has = col.bot_ids.includes(selectedBotId);
    const nextBotIds = has ? col.bot_ids.filter((id) => id !== selectedBotId) : [...col.bot_ids, selectedBotId];
    try {
      const res = await fetch(`/api/admin/collections/${col.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bot_ids: nextBotIds })
      });
      if (res.ok) {
        setBotCollections((prev) => prev.map((c) => (c.id === col.id ? { ...c, bot_ids: nextBotIds } : c)));
      }
    } finally {
      setCollectionsBusyId(null);
    }
  }

  const activeBotMeta = botsList.find((b) => b.id === selectedBotId) ?? null;

  const modeSwitcher = (
    <div className="mb-4 space-y-3">
      {botsList.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-mist-300/70 bg-white px-4 py-2.5 shadow-card">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            {activeBotMeta?.brand && (
              <span
                className="h-3 w-3 shrink-0 rounded-full"
                style={{ backgroundColor: activeBotMeta.brand.primary_color || '#0B7A6E' }}
              />
            )}
            <label htmlFor="studio-bot-select" className="text-xs font-medium text-ink-600">
              Assistant configuré :
            </label>
            <Select
              id="studio-bot-select"
              value={selectedBotId ?? ''}
              onChange={(e) => {
                setSelectedBotId(e.target.value || null);
                setNotice(null);
              }}
              className="h-8 w-full min-w-0 py-1 text-xs font-medium sm:w-auto sm:min-w-[220px]"
            >
              {botsList.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.brand?.name ? `${b.brand.name} — ` : ''}{b.name} ({b.display_name})
                </option>
              ))}
            </Select>
            {activeBotMeta && (
              <Badge tone={activeBotMeta.status === 'active' ? 'success' : 'neutral'}>
                {activeBotMeta.status === 'active' ? 'Actif' : 'Inactif'}
              </Badge>
            )}
          </div>
          <Button size="sm" variant="ghost" onClick={() => onNavigate('brands')}>
            <Icon name="globe" className="h-3.5 w-3.5" />
            Gérer les marques &amp; bots
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<StudioMode>
          value={studioMode}
          onChange={switchStudioMode}
          tabs={[
            { key: 'general', label: dirty ? 'Identité & Ton •' : 'Identité & Ton' },
            { key: 'collections', label: 'Collections' },
            { key: 'provider', label: 'Moteur IA' },
            { key: 'test', label: 'Tester' }
          ]}
        />
        <Button size="sm" variant="ghost" onClick={() => onNavigate('workflows')}>
          <Icon name="workflow" className="h-3.5 w-3.5" />
          Règles &amp; Parcours →
        </Button>
      </div>
    </div>
  );

  if (studioMode === 'test') {
    return (
      <div>
        {modeSwitcher}
        <AgentTestPanel
          botId={selectedBotId}
          draft={dirty ? (draft as unknown as Record<string, unknown>) : null}
          onEdit={() => setStudioMode('general')}
        />
      </div>
    );
  }

  if (studioMode === 'collections') {
    return (
      <div className="space-y-4">
        {modeSwitcher}
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink">Collections lues par cet assistant</h2>
              <p className="text-xs text-ink-500">
                Cochez les collections auxquelles cet assistant est abonné. Les articles se gèrent dans Connaissances.
              </p>
            </div>
            <Button size="sm" onClick={() => onNavigate('kb')}>
              Ouvrir Connaissances →
            </Button>
          </div>
          <div className="divide-y divide-mist-200 rounded-xl border border-mist-200">
            {botCollections.length === 0 ? (
              <p className="p-4 text-xs text-ink-500">Aucune collection configurée pour l’instant.</p>
            ) : (
              botCollections.map((col) => {
                const checked = Boolean(selectedBotId && col.bot_ids.includes(selectedBotId));
                return (
                  <label
                    key={col.id}
                    className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:bg-mist-50"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-ink">
                        {col.name}{' '}
                        <span className="font-normal text-ink-500">
                          · {col.brand_name ?? 'Partagée'} · {col.article_count} article{col.article_count > 1 ? 's' : ''}
                        </span>
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!selectedBotId || collectionsBusyId === col.id}
                      onChange={() => toggleBotCollection(col)}
                      className="h-4 w-4 accent-lagoon-600"
                    />
                  </label>
                );
              })
            )}
          </div>
        </Card>
      </div>
    );
  }

  if (studioMode === 'provider') {
    return (
      <div>
        {modeSwitcher}
        <AiProviderPanel botId={selectedBotId} />
      </div>
    );
  }

  const cleanSuggestions = (draft.suggestions ?? []).map((s) => s.trim()).filter(Boolean);

  function addSuggestionChip() {
    const clean = newSuggestion.trim();
    if (!clean || cleanSuggestions.length >= MAX_SUGGESTIONS) return;
    set('suggestions', [...cleanSuggestions, clean]);
    setNewSuggestion('');
  }

  return (
    <div>
      {modeSwitcher}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_310px]">
        <div className="min-w-0 space-y-4">
          {!inWorkspace && <h1 className="font-display text-title font-semibold text-ink">Studio Lumi</h1>}

          {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}

          {/* 1 — Identité */}
          <Section
            title="Identité de l’assistant"
            description="Nom, couleur et entreprise affichés dans le widget."
            icon={<Icon name="agent" className="h-4 w-4" />}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Nom de l’assistant"
                required
                htmlFor="bot_name"
                hint="Affiché dans l’en-tête du widget et dans les réponses."
                error={errors.bot_name}
              >
                <Input
                  id="bot_name"
                  value={draft.bot_name}
                  maxLength={60}
                  aria-invalid={!!errors.bot_name}
                  onChange={(e) => set('bot_name', e.target.value)}
                  placeholder="Lumi"
                />
              </Field>

              <Field
                label="Couleur principale"
                htmlFor="accent_color"
                hint="Appliquée au bouton et à l’en-tête du widget public."
                error={errors.accent_color}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    {ACCENT_SWATCHES.map((hex) => {
                      const active = draft.accent_color.toLowerCase() === hex.toLowerCase();
                      return (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => set('accent_color', hex)}
                          aria-label={`Choisir la couleur ${hex}`}
                          className={cn(
                            'h-7 w-7 rounded-full border-2 transition-transform',
                            active ? 'scale-110 border-ink ring-2 ring-lagoon-400/40' : 'border-white shadow-card hover:scale-105'
                          )}
                          style={{ background: hex }}
                        />
                      );
                    })}
                  </div>
                  <input
                    id="accent_color"
                    type="color"
                    aria-label="Couleur personnalisée"
                    value={/^#[0-9a-fA-F]{6}$/.test(draft.accent_color) ? draft.accent_color : '#0B7A6E'}
                    onChange={(e) => set('accent_color', e.target.value)}
                    className="h-8 w-9 shrink-0 cursor-pointer rounded-lg border border-mist-300 bg-white p-0.5"
                  />
                </div>
              </Field>

              <Field label="Entreprise" htmlFor="company_name" hint="Aide l’assistant à se présenter correctement.">
                <Input
                  id="company_name"
                  value={draft.company_name ?? ''}
                  maxLength={100}
                  onChange={(e) => set('company_name', e.target.value)}
                  placeholder="Maison Nova"
                />
              </Field>

              <Field label="Activité" htmlFor="company_activity" hint="Ex. boutique en ligne, SaaS B2B, formation.">
                <Input
                  id="company_activity"
                  value={draft.company_activity ?? ''}
                  maxLength={150}
                  onChange={(e) => set('company_activity', e.target.value)}
                  placeholder="Plateforme de formation en ligne"
                />
              </Field>
            </div>
          </Section>

          {/* 2 — Ton */}
          <Section
            title="Ton et style"
            description="Un préréglage suffit pour démarrer."
            icon={<Icon name="sparkles" className="h-4 w-4" />}
          >
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {TONE_PRESETS.map((p) => {
                  const active = presetsActive?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        set('brand_vibe', p.vibe);
                        set('tone', p.tone);
                        set('reply_length', p.length);
                      }}
                      className={cn(
                        'flex flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition',
                        active
                          ? 'border-lagoon-500 bg-lagoon-50 ring-1 ring-lagoon-500/20'
                          : 'border-mist-300 bg-white hover:border-mist-400 hover:bg-mist-50'
                      )}
                      aria-pressed={active}
                    >
                      <Icon name={p.icon} className={cn('h-4 w-4', active ? 'text-lagoon-600' : 'text-ink-400')} />
                      <span className={cn('text-xs font-semibold', active ? 'text-lagoon-700' : 'text-ink')}>{p.label}</span>
                      <span className="text-2xs text-ink-500">{p.summary}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setCustomVibeOpen((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-lagoon-700 hover:underline"
                >
                  <Icon name="chevron-down" className={cn('h-3.5 w-3.5 transition-transform', customVibeOpen && 'rotate-180')} />
                  <span>{customVibeOpen ? 'Masquer le style personnalisé' : 'Affiner le style avec vos propres mots'}</span>
                </button>
                {customVibeOpen && (
                  <div className="mt-2">
                    <Field
                      label="Style personnalisé"
                      htmlFor="brand_vibe"
                      hint="Phrase transmise au modèle pour ajuster le ton."
                    >
                      <Input
                        id="brand_vibe"
                        value={draft.brand_vibe ?? ''}
                        maxLength={300}
                        onChange={(e) => set('brand_vibe', e.target.value)}
                        placeholder="Chaleureux, bienveillant, dynamique et souriant"
                      />
                    </Field>
                  </div>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Formule par défaut"
                  htmlFor="tone"
                  hint="Utilisée par défaut ; chaque profil peut définir sa propre préférence dans Profils & Règles."
                >
                  <Select id="tone" value={draft.tone} onChange={(e) => set('tone', e.target.value as BotSettings['tone'])}>
                    <option value="formal">Vouvoiement</option>
                    <option value="casual">Tutoiement possible</option>
                  </Select>
                </Field>
                <Field label="Longueur des réponses" htmlFor="reply_length">
                  <Select
                    id="reply_length"
                    value={draft.reply_length}
                    onChange={(e) => set('reply_length', e.target.value as BotSettings['reply_length'])}
                  >
                    <option value="concise">Courtes (1 à 3 phrases)</option>
                    <option value="normal">Équilibrées (2 à 4 phrases)</option>
                    <option value="detailed">Détaillées (4 à 5 phrases)</option>
                  </Select>
                </Field>
              </div>

              <div className="rounded-lg border border-mist-200 bg-mist-50 px-3 py-2">
                <Switch
                  checked={draft.small_talk_enabled}
                  onChange={(v) => set('small_talk_enabled', v)}
                  label="Répondre aux salutations (« bonjour », « merci »)"
                  description="Évite une recherche inutile dans vos articles d’aide."
                />
              </div>
            </div>
          </Section>

          {/* 3 — Accueil & Suggestions */}
          <Section
            title="Accueil du widget"
            description="Premier message et boutons rapides proposés au visiteur."
            icon={<Icon name="prechat" className="h-4 w-4" />}
          >
            <div className="space-y-4">
              <Field label="Message de bienvenue" htmlFor="welcome_message" hint="Affiché à l’ouverture du chat (surchargeable par profil).">
                <Textarea
                  id="welcome_message"
                  rows={2}
                  maxLength={500}
                  value={draft.welcome_message}
                  onChange={(e) => set('welcome_message', e.target.value)}
                />
              </Field>

              <div>
                <label htmlFor="new-suggestion" className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-ink-700">
                  <span>Questions rapides ({cleanSuggestions.length}/{MAX_SUGGESTIONS})</span>
                  <InfoHint text="Boutons cliquables affichés dès l’ouverture pour guider le visiteur." />
                </label>
                {cleanSuggestions.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {cleanSuggestions.map((s, idx) => (
                      <span
                        key={`${s}-${idx}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-lagoon-200 bg-lagoon-50 py-1 pl-3 pr-1.5 text-xs font-medium text-lagoon-700"
                      >
                        <span>{s}</span>
                        <button
                          type="button"
                          aria-label={`Retirer ${s}`}
                          onClick={() => set('suggestions', cleanSuggestions.filter((_, i) => i !== idx))}
                          className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-lagoon-200/70"
                        >
                          <Icon name="close" className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {cleanSuggestions.length < MAX_SUGGESTIONS && (
                  <div className="flex gap-2">
                    <Input
                      id="new-suggestion"
                      value={newSuggestion}
                      onChange={(e) => setNewSuggestion(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addSuggestionChip();
                        }
                      }}
                      placeholder="Ex. Où est ma commande ?"
                    />
                    <Button type="button" size="sm" onClick={addSuggestionChip} disabled={!newSuggestion.trim()} className="h-9 shrink-0">
                      <Icon name="plus" className="h-3.5 w-3.5" />
                      Ajouter
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </Section>

          {/* 4 — Consignes générales (un champ unique ; les consignes par profil se règlent dans Parcours) */}
          <Section
            title="Consignes générales"
            description="Ce que l'assistant doit savoir sur votre activité et ses limites. Les consignes propres à un profil se placent dans Parcours → Règles."
            icon={<Icon name="shield" className="h-4 w-4" />}
            actions={
              <InfoHint text="Lumi s’appuie uniquement sur ses collections. Hors périmètre, il passe la main à un conseiller sans inventer." />
            }
          >
            <div className="space-y-4">
              <Field
                label="Consignes générales de l’assistant"
                htmlFor="custom_instructions"
                hint="Activité, rôle, périmètre et limites globales. Pour une consigne propre à un profil ou une étape, utilisez une règle dans Parcours."
              >
                <Textarea
                  id="custom_instructions"
                  rows={4}
                  maxLength={2500}
                  value={draft.custom_instructions ?? ''}
                  onChange={(e) => set('custom_instructions', e.target.value)}
                  placeholder="Ex. Livraison sous 48 h. Ne jamais promettre de remboursement sans validation d’un conseiller."
                />
              </Field>

              <div>
                <button
                  type="button"
                  onClick={() => setLegacyContextOpen((v) => !v)}
                  className="text-2xs font-medium text-ink-500 hover:text-ink hover:underline"
                >
                  {legacyContextOpen ? 'Masquer les champs complémentaires hérités ▲' : 'Afficher les champs complémentaires hérités (présentation / directives) ▼'}
                </button>
                {legacyContextOpen && (
                  <div className="mt-3 space-y-3 rounded-lg border border-mist-200 bg-mist-50/70 p-3">
                    <Field label="Présentation de l’entreprise" htmlFor="company_description">
                      <Textarea
                        id="company_description"
                        rows={2}
                        maxLength={1000}
                        value={draft.company_description ?? ''}
                        onChange={(e) => set('company_description', e.target.value)}
                      />
                    </Field>
                    <Field label="Consignes de fonctionnement" htmlFor="operating_guidelines">
                      <Textarea
                        id="operating_guidelines"
                        rows={2}
                        maxLength={2000}
                        value={draft.operating_guidelines ?? ''}
                        onChange={(e) => set('operating_guidelines', e.target.value)}
                      />
                    </Field>
                  </div>
                )}
              </div>
            </div>
          </Section>

          {/* 5 — Messages secondaires & Réglages avancés (repliés par défaut) */}
          <Card className="overflow-hidden">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              aria-expanded={advancedOpen}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-mist-50 sm:px-5"
            >
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                  Messages secondaires &amp; réglages avancés
                  <Badge tone="neutral">Optionnel</Badge>
                </h2>
                <p className="mt-0.5 text-xs text-ink-500">
                  Messages de repli / hors horaires, confidentialité, précision de recherche et avatar.
                </p>
              </div>
              <Icon name="chevron-down" className={cn('h-4 w-4 shrink-0 text-ink-400 transition-transform', advancedOpen && 'rotate-180')} />
            </button>

            {advancedOpen && (
              <div className="space-y-4 border-t border-mist-200 px-4 py-4 sm:px-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Message de transfert" htmlFor="fallback_message" hint="Affiché quand l’assistant passe la main à un conseiller.">
                    <Textarea
                      id="fallback_message"
                      rows={2}
                      maxLength={500}
                      value={draft.fallback_message}
                      onChange={(e) => set('fallback_message', e.target.value)}
                    />
                  </Field>
                  <div className="flex flex-col justify-between rounded-lg border border-mist-200 bg-mist-50/70 p-3 text-xs text-ink-600">
                    <div>
                      <p className="font-semibold text-ink">Réactions et messages hors horaires</p>
                      <p className="mt-0.5 text-2xs text-ink-500">
                        Configurés à un seul endroit pour éviter les doublons entre le Studio et l’équipe.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate('workflows')}
                      className="mt-2 self-start text-2xs font-semibold text-lagoon-700 hover:underline"
                    >
                      Régler dans Parcours → Horaires &amp; Repli →
                    </button>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Précision de recherche"
                    htmlFor="rag_threshold"
                    hint={`Score minimum d’un article d’aide pour être utilisé (actuellement ${draft.rag_threshold.toFixed(2)}).`}
                    error={errors.rag_threshold}
                  >
                    <Select
                      id="rag_threshold"
                      value={draft.rag_threshold >= 0.45 ? '0.5' : draft.rag_threshold <= 0.25 ? '0.2' : '0.35'}
                      onChange={(e) => set('rag_threshold', Number(e.target.value))}
                    >
                      <option value="0.5">Prudent (répond seulement si très sûr)</option>
                      <option value="0.35">Équilibré (recommandé)</option>
                      <option value="0.2">Souple (répond plus largement)</option>
                    </Select>
                  </Field>

                  <Field
                    label="Profondeur documentaire"
                    htmlFor="rag_top_k"
                    hint={`Nombre maximum d’articles consultés par question (actuellement ${draft.rag_top_k}).`}
                    error={errors.rag_top_k}
                  >
                    <Select
                      id="rag_top_k"
                      value={String(draft.rag_top_k <= 2 ? 2 : draft.rag_top_k >= 6 ? 6 : 4)}
                      onChange={(e) => set('rag_top_k', Number(e.target.value))}
                    >
                      <option value="2">Rapide (2 articles)</option>
                      <option value="4">Standard (4 articles)</option>
                      <option value="6">Approfondi (6 articles)</option>
                    </Select>
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Politique de confidentialité"
                    htmlFor="privacy_url"
                    hint="Lien https affiché dans le pied du widget."
                    error={errors.privacy_url}
                  >
                    <Input
                      id="privacy_url"
                      type="url"
                      value={draft.privacy_url ?? ''}
                      aria-invalid={!!errors.privacy_url}
                      onChange={(e) => set('privacy_url', e.target.value)}
                      placeholder="https://votre-site.fr/confidentialite"
                    />
                  </Field>
                  <Field
                    label="Logo du bouton flottant"
                    htmlFor="avatar_url"
                    hint="Image https carrée affichée dans la bulle sur votre site. Vide = icône par défaut."
                    error={errors.avatar_url}
                  >
                    <Input
                      id="avatar_url"
                      type="url"
                      value={draft.avatar_url ?? ''}
                      aria-invalid={!!errors.avatar_url}
                      onChange={(e) => set('avatar_url', e.target.value)}
                      placeholder="https://votre-site.fr/avatar.png"
                    />
                  </Field>
                </div>
              </div>
            )}
          </Card>

          <SaveBar
            dirty={dirty}
            busy={busy}
            onSave={save}
            onReset={reset}
            label="Enregistrer"
            hint="Modifications en attente sur l’identité de l’assistant."
          />
        </div>

        {/* Colonne droite : mini-aperçu fidèle du widget */}
        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Card className="overflow-hidden">
            {/* En-tête simulé aux couleurs du widget */}
            <div
              className="flex items-center gap-3 px-4 py-3 text-white"
              style={{ background: /^#[0-9a-fA-F]{6}$/.test(draft.accent_color) ? draft.accent_color : '#0B7A6E' }}
            >
              <BotOrb size={32} accent={draft.accent_color} glow />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold">{draft.bot_name || 'Lumi'}</p>
                <p className="truncate text-2xs text-white/80">{draft.company_name || 'Assistant automatique'}</p>
              </div>
              <Badge tone="neutral" className="border-white/25 bg-white/15 text-white">
                {dirty ? 'Brouillon' : 'Actif'}
              </Badge>
            </div>

            <div className="space-y-3 bg-mist-50/70 p-4">
              <div className="rounded-xl rounded-tl-sm border border-mist-200 bg-white p-3 text-xs leading-relaxed text-ink shadow-card">
                {draft.welcome_message || 'Bonjour ! Comment puis-je vous aider ?'}
              </div>

              {cleanSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {cleanSuggestions.slice(0, MAX_SUGGESTIONS).map((s, i) => (
                    <span
                      key={`${s}-${i}`}
                      className="rounded-full border border-lagoon-200 bg-white px-2.5 py-1 text-2xs font-medium text-lagoon-700"
                    >
                      {s}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between border-t border-mist-200 pt-2.5 text-2xs text-ink-500">
                <span>
                  {TONE_PRESETS.find((p) => p.vibe === draft.brand_vibe)?.label ?? 'Personnalisé'} ·{' '}
                  {draft.reply_length === 'concise' ? 'Court' : draft.reply_length === 'detailed' ? 'Détaillé' : 'Équilibré'}
                </span>
                <Button size="sm" variant="ghost" onClick={openTest} className="h-7 px-2 text-2xs">
                  <Icon name="play" className="h-3 w-3" />
                  Tester
                </Button>
              </div>
            </div>
          </Card>

          {/* Bulle flottante telle qu'elle apparaît sur le site client (embed.js) */}
          <div className="flex items-center justify-end gap-2.5 pr-1">
            <span className="text-2xs text-ink-500">Bouton sur votre site</span>
            <span
              className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full text-white shadow-card"
              style={{ background: /^#[0-9a-fA-F]{6}$/.test(draft.accent_color) ? draft.accent_color : '#0B7A6E' }}
            >
              {/^https:\/\//i.test(draft.avatar_url?.trim() ?? '') ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={draft.avatar_url!.trim()} alt="" className="h-full w-full object-cover" />
              ) : (
                <Icon name="inbox" className="h-5 w-5" />
              )}
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}

export { DRAFT_KEY };
