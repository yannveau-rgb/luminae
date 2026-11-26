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
import { Icon, type IconName } from '@/components/icons';
import { Badge, Button, Card, Field, InfoHint, Input, Notice, Section, Select, Skeleton, Switch, Textarea } from '@/components/ui';
import { BotOrb } from '@/components/widget/parts';
import { cn } from '@/lib/utils';
import { usePageChrome } from './page-chrome';
import { ProfileStudio } from './profile-studio';
import { AiProviderPanel } from './ai-provider-panel';
import { WorkflowsPanel } from './workflows';
import { AiCoachPanel } from './ai-coach-panel';
import type { BotSettings } from '@/lib/types';

type AgentSettings = BotSettings & { updated_at?: string };

const DRAFT_KEY = 'luminae:agent-draft';

const TONE_PRESETS = [
  {
    id: 'warm',
    icon: 'user' as IconName,
    label: 'Chaleureux',
    vibe: 'Chaleureux, bienveillant, dynamique et souriant',
    tone: 'casual' as const,
    length: 'normal' as const
  },
  {
    id: 'pro',
    icon: 'shield' as IconName,
    label: 'Professionnel',
    vibe: 'Expert, courtois, rassurant et rigoureux',
    tone: 'formal' as const,
    length: 'normal' as const
  },
  {
    id: 'direct',
    icon: 'canned' as IconName,
    label: 'Direct',
    vibe: 'Concis, rapide, axé sur les faits et les solutions',
    tone: 'casual' as const,
    length: 'concise' as const
  },
  {
    id: 'sales',
    icon: 'megaphone' as IconName,
    label: 'Conseil commercial',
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
  initialMode = 'profiles'
}: {
  onNavigate: (tab: string) => void;
  initialMode?: 'profiles' | 'coach' | 'general' | 'provider' | 'workflows';
}) {
  const [studioMode, setStudioMode] = useState<'profiles' | 'coach' | 'general' | 'provider' | 'workflows'>(initialMode);
  const [profilesDirty, setProfilesDirty] = useState(false);
  const inWorkspace = usePageChrome();
  const [saved, setSaved] = useState<AgentSettings | null>(null);
  const [draft, setDraft] = useState<AgentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/bot-settings', { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status === 404 ? 'Réglages introuvables : le jeu de données initial n’a pas été exécuté.' : `HTTP ${res.status}`);
      const j = (await res.json()) as { settings: AgentSettings };
      setSaved(j.settings);

      // Un brouillon non enregistré (navigation, rechargement) est restauré tel
      // quel : l'utilisateur ne perd jamais sa saisie.
      let restored: AgentSettings | null = null;
      try {
        const raw = sessionStorage.getItem(DRAFT_KEY);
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
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const dirty = useMemo(() => !!saved && !!draft && fingerprint(saved) !== fingerprint(draft), [saved, draft]);

  // Conserve le brouillon tant qu'il diffère de la configuration enregistrée.
  // Il survit ainsi à une navigation ou à un rechargement accidentel.
  useEffect(() => {
    if (!saved || !draft) return;
    try {
      if (dirty) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      /* stockage indisponible : la saisie reste en mémoire */
    }
  }, [draft, dirty, saved]);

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
        body: JSON.stringify({ ...draft, suggestions: (draft.suggestions ?? []).filter(Boolean) })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'La sauvegarde a échoué. Vos saisies sont conservées.' });
        return;
      }
      setSaved(j.settings);
      setDraft({ ...j.settings, suggestions: suggestionList(j.settings.suggestions) });
      try {
        sessionStorage.removeItem(DRAFT_KEY);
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
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
    setNotice(null);
    setErrors({});
  }

  function openTest(useDraft: boolean) {
    if (useDraft && draft) {
      try {
        sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      } catch {
        /* stockage indisponible : le test utilisera la configuration enregistrée */
      }
    } else {
      try {
        sessionStorage.removeItem(DRAFT_KEY);
      } catch {
        /* ignore */
      }
    }
    onNavigate('agent-test');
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

  function switchStudioMode(next: 'profiles' | 'coach' | 'general' | 'provider' | 'workflows') {
    if (next === studioMode) return;
    if (studioMode === 'profiles' && profilesDirty) {
      const ok = window.confirm(
        'Vous avez des modifications non enregistrées dans Profils & Règles. Quitter cet onglet sans enregistrer ?'
      );
      if (!ok) return;
      setProfilesDirty(false);
    }
    setStudioMode(next);
  }

  const modeSwitcher = (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="inline-flex flex-wrap rounded-xl border border-mist-200 bg-white p-1 shadow-card">
        <button
          type="button"
          onClick={() => switchStudioMode('profiles')}
          className={cn(
            'rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
            studioMode === 'profiles' ? 'bg-ink-900 text-white shadow-card' : 'text-ink-600 hover:text-ink'
          )}
        >
          Profils, Règles &amp; Test en direct{profilesDirty ? ' •' : ''}
        </button>
        <button
          type="button"
          onClick={() => switchStudioMode('coach')}
          className={cn(
            'rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
            studioMode === 'coach' ? 'bg-ink-900 text-white shadow-card' : 'text-ink-600 hover:text-ink'
          )}
        >
          🧠 Coach IA
        </button>
        <button
          type="button"
          onClick={() => switchStudioMode('general')}
          className={cn(
            'rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
            studioMode === 'general' ? 'bg-ink-900 text-white shadow-card' : 'text-ink-600 hover:text-ink'
          )}
        >
          Identité &amp; Paramètres généraux
        </button>
        <button
          type="button"
          onClick={() => switchStudioMode('provider')}
          className={cn(
            'rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
            studioMode === 'provider' ? 'bg-ink-900 text-white shadow-card' : 'text-ink-600 hover:text-ink'
          )}
        >
          🔑 Moteur IA &amp; Clé API
        </button>
        <button
          type="button"
          onClick={() => switchStudioMode('workflows')}
          className={cn(
            'rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
            studioMode === 'workflows' ? 'bg-ink-900 text-white shadow-card' : 'text-ink-600 hover:text-ink'
          )}
        >
          ⚡ Workflows avancés
        </button>
      </div>
    </div>
  );

  if (studioMode === 'profiles') {
    return (
      <div>
        {modeSwitcher}
        <ProfileStudio onDirtyChange={setProfilesDirty} />
      </div>
    );
  }

  if (studioMode === 'coach') {
    return (
      <div>
        {modeSwitcher}
        <AiCoachPanel />
      </div>
    );
  }

  if (studioMode === 'provider') {
    return (
      <div>
        {modeSwitcher}
        <AiProviderPanel />
      </div>
    );
  }

  if (studioMode === 'workflows') {
    return (
      <div>
        {modeSwitcher}
        <WorkflowsPanel />
      </div>
    );
  }

  return (
    <div>
      {modeSwitcher}
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-4">
        {!inWorkspace && <h1 className="font-display text-title font-semibold text-ink">Agent IA</h1>}

        {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}

        {dirty && (
          <Notice kind="warn" title="Modifications non enregistrées">
            Le widget continue d’utiliser la configuration enregistrée tant que vous n’avez pas validé.
            <span className="mt-1 block">
              <button type="button" onClick={() => openTest(true)} className="font-semibold underline underline-offset-2">
                Tester ces modifications sans les enregistrer
              </button>
            </span>
          </Notice>
        )}

        {/* 1 — Identité */}
        <Section
          title="Identité de l’assistant"
          description="Ce que voient vos visiteurs : le nom, la couleur et l’entreprise représentée."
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
              label="Couleur d’accent"
              htmlFor="accent_color"
              hint="Utilisée par le widget public (bouton, en-tête)."
              error={errors.accent_color}
            >
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Choisir la couleur d’accent"
                  value={/^#[0-9a-fA-F]{6}$/.test(draft.accent_color) ? draft.accent_color : '#0B7A6E'}
                  onChange={(e) => set('accent_color', e.target.value)}
                  className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-mist-300 bg-white p-1"
                />
                <Input
                  id="accent_color"
                  value={draft.accent_color}
                  onChange={(e) => set('accent_color', e.target.value)}
                  aria-invalid={!!errors.accent_color}
                  placeholder="#0B7A6E"
                />
              </div>
            </Field>

            <Field label="Nom de l’entreprise" htmlFor="company_name" hint="Aide l’agent à se présenter correctement.">
              <Input
                id="company_name"
                value={draft.company_name ?? ''}
                maxLength={100}
                onChange={(e) => set('company_name', e.target.value)}
                placeholder="Maison Nova"
              />
            </Field>

            <Field label="Activité principale" htmlFor="company_activity" hint="Ex. boutique de mode en ligne, SaaS B2B, matériel médical.">
              <Input
                id="company_activity"
                value={draft.company_activity ?? ''}
                maxLength={150}
                onChange={(e) => set('company_activity', e.target.value)}
                placeholder="Boutique de prêt-à-porter et accessoires"
              />
            </Field>
          </div>
        </Section>

        {/* 2 — Ton */}
        <Section
          title="Ton et style de réponse"
          description="Comment l’agent s’exprime. Un choix rapide suffit dans la plupart des cas."
          icon={<Icon name="sparkles" className="h-4 w-4" />}
        >
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-xs font-semibold text-ink-700">Choisir une ambiance</p>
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
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-2xs text-ink-500">
                Vous pouvez affiner librement l’ambiance ci-dessous ; ces choix ne sont pas figés.
              </p>
            </div>

            <Field
              label="Ambiance personnalisée"
              htmlFor="brand_vibe"
              hint="Décrivez en quelques mots le style attendu. Cette phrase est transmise au modèle."
            >
              <Input
                id="brand_vibe"
                value={draft.brand_vibe ?? ''}
                maxLength={300}
                onChange={(e) => set('brand_vibe', e.target.value)}
                placeholder="Chaleureux, bienveillant, dynamique et souriant"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Vouvoiement" htmlFor="tone" hint="S’applique à toutes les réponses générées.">
                <Select id="tone" value={draft.tone} onChange={(e) => set('tone', e.target.value as BotSettings['tone'])}>
                  <option value="formal">Vouvoiement (professionnel)</option>
                  <option value="casual">Tutoiement possible (chaleureux)</option>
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
                label="Autoriser les salutations et remerciements"
                description="L’agent répond brièvement aux « bonjour » et « merci » sans chercher dans la base de connaissances."
              />
            </div>
          </div>
        </Section>

        {/* 3 — Instructions */}
        <Section
          title="Instructions et règles"
          description="Le contexte métier que l’agent doit connaître, et les règles qu’il ne doit jamais enfreindre."
          icon={<Icon name="shield" className="h-4 w-4" />}
        >
          <div className="space-y-4">
            <Field
              label="Présentation de l’entreprise"
              htmlFor="company_description"
              hint="Activité, offre, engagements, délais de livraison… Ce texte est fourni au modèle à chaque réponse."
            >
              <Textarea
                id="company_description"
                rows={3}
                maxLength={1000}
                value={draft.company_description ?? ''}
                onChange={(e) => set('company_description', e.target.value)}
                placeholder="Marque française éco-responsable créée en 2022. Livraison sous 48 h, retours gratuits sous 30 jours."
              />
              <p className="mt-1 text-right text-2xs text-ink-500">{(draft.company_description ?? '').length}/1000</p>
            </Field>

            <Field
              label="Règles de conduite"
              htmlFor="custom_instructions"
              hint="Consignes précises : ce qu’il peut promettre, ce qu’il doit refuser, quand proposer un conseiller."
            >
              <Textarea
                id="custom_instructions"
                rows={4}
                maxLength={1500}
                value={draft.custom_instructions ?? ''}
                onChange={(e) => set('custom_instructions', e.target.value)}
                placeholder="Ne jamais promettre de remboursement sans retour du colis. Toujours mentionner la livraison offerte dès 50 €."
              />
              <p className="mt-1 text-right text-2xs text-ink-500">{(draft.custom_instructions ?? '').length}/1500</p>
            </Field>

            <Notice kind="info">
              L’agent ne répond qu’à partir de votre base de connaissances. Une question hors périmètre déclenche le
              message de repli puis un transfert à un conseiller — il n’invente pas de réponse.
            </Notice>
          </div>
        </Section>

        {/* 4 — Messages */}
        <Section
          title="Messages du widget"
          description="Textes affichés au visiteur, y compris lorsque l’équipe est indisponible."
          icon={<Icon name="prechat" className="h-4 w-4" />}
        >
          <div className="space-y-4">
            <Field label="Message de bienvenue" htmlFor="welcome_message" hint="Premier message affiché à l’ouverture du widget.">
              <Textarea
                id="welcome_message"
                rows={2}
                maxLength={500}
                value={draft.welcome_message}
                onChange={(e) => set('welcome_message', e.target.value)}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Message de repli" htmlFor="fallback_message" hint="Affiché quand l’agent passe la main à un conseiller.">
                <Textarea
                  id="fallback_message"
                  rows={3}
                  maxLength={500}
                  value={draft.fallback_message}
                  onChange={(e) => set('fallback_message', e.target.value)}
                />
              </Field>
              <Field label="Message hors horaires" htmlFor="offline_message" hint="Affiché quand l’équipe est fermée.">
                <Textarea
                  id="offline_message"
                  rows={3}
                  maxLength={500}
                  value={draft.offline_message}
                  onChange={(e) => set('offline_message', e.target.value)}
                />
              </Field>
            </div>

            <Field
              label="Suggestions de départ"
              htmlFor="suggestions"
              hint="Une proposition par ligne, six maximum. Elles aident le visiteur à formuler sa demande."
            >
              <Textarea
                id="suggestions"
                rows={4}
                value={(draft.suggestions ?? []).join('\n')}
                onChange={(e) => set('suggestions', e.target.value.split('\n').slice(0, 6))}
                placeholder={'Où est ma commande ?\nQuels sont les délais de livraison ?\nComment retourner un article ?'}
              />
            </Field>

            <Field
              label="Politique de confidentialité"
              htmlFor="privacy_url"
              hint="Lien https affiché dans le pied du widget. Laisser vide pour le masquer."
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
          </div>
        </Section>

        {/* 5 — Avancé */}
        <Card className="overflow-hidden">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            aria-expanded={advancedOpen}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-mist-50 sm:px-5"
          >
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                Réglages avancés
                <Badge tone="neutral">rarement nécessaires</Badge>
              </h2>
              <p className="mt-0.5 text-xs text-ink-500">Recherche dans la base de connaissances et avatar.</p>
            </div>
            <Icon name="chevron-down" className={cn('h-4 w-4 shrink-0 text-ink-400 transition-transform', advancedOpen && 'rotate-180')} />
          </button>

          {advancedOpen && (
            <div className="space-y-4 border-t border-mist-200 px-4 py-4 sm:px-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Seuil de pertinence"
                  htmlFor="rag_threshold"
                  hint="Sous ce score (0 à 1), l’article est ignoré. Plus la valeur est haute, plus l’agent est prudent."
                  error={errors.rag_threshold}
                >
                  <div className="flex items-center gap-3">
                    <input
                      id="rag_threshold"
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={draft.rag_threshold}
                      onChange={(e) => set('rag_threshold', Number(e.target.value))}
                      className="h-1.5 w-full cursor-pointer accent-lagoon-600"
                    />
                    <span className="w-12 shrink-0 rounded-md bg-mist-100 px-1.5 py-1 text-center text-xs font-semibold text-ink">
                      {draft.rag_threshold.toFixed(2)}
                    </span>
                  </div>
                  <p className="mt-1 text-2xs text-ink-500">Valeur par défaut : 0,35.</p>
                </Field>

                <Field
                  label="Articles analysés par question"
                  htmlFor="rag_top_k"
                  hint="Nombre maximum d’articles transmis au modèle (1 à 10)."
                  error={errors.rag_top_k}
                >
                  <Input
                    id="rag_top_k"
                    type="number"
                    min={1}
                    max={10}
                    value={draft.rag_top_k}
                    aria-invalid={!!errors.rag_top_k}
                    onChange={(e) => set('rag_top_k', Number(e.target.value))}
                  />
                  <p className="mt-1 text-2xs text-ink-500">Valeur par défaut : 4.</p>
                </Field>
              </div>

              <Field
                label="Avatar de l’assistant"
                htmlFor="avatar_url"
                hint="Adresse https publique d’une image carrée. Laisser vide pour utiliser l’orbe Luminae."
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
          )}
        </Card>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" onClick={save} loading={busy} disabled={!dirty}>
            Enregistrer les modifications
          </Button>
          {dirty && (
            <Button onClick={reset} disabled={busy}>
              Annuler
            </Button>
          )}
          <Button variant="ghost" onClick={() => openTest(dirty)}>
            <Icon name="play" className="h-3.5 w-3.5" />
            {dirty ? 'Tester le brouillon' : 'Tester l’agent'}
          </Button>
        </div>
      </div>

      {/* Colonne de synthèse — pas d'aperçu simulé, uniquement l'état réel */}
      <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
        <Card className="p-4">
          <div className="flex items-center gap-3">
            <BotOrb size={36} accent={draft.accent_color} glow />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{draft.bot_name || 'Sans nom'}</p>
              <p className="truncate text-2xs text-ink-500">{draft.company_name || 'Entreprise non renseignée'}</p>
            </div>
          </div>

          <dl className="mt-3 space-y-2 border-t border-mist-200 pt-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-500">Ton</dt>
              <dd className="font-medium text-ink">
                {TONE_PRESETS.find((p) => p.vibe === draft.brand_vibe)?.label ??
                  (draft.tone === 'formal' ? 'Vouvoiement' : 'Chaleureux')}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-500">Longueur</dt>
              <dd className="font-medium text-ink">
                {draft.reply_length === 'concise' ? 'Courtes' : draft.reply_length === 'detailed' ? 'Détaillées' : 'Équilibrées'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-ink-500">État</dt>
              <dd>
                {dirty ? <Badge tone="warning">Brouillon</Badge> : <Badge tone="success">Enregistré</Badge>}
              </dd>
            </div>
            {saved?.updated_at && !dirty && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-ink-500">Dernière modification</dt>
                <dd className="font-medium text-ink">
                  {new Date(saved.updated_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}
                </dd>
              </div>
            )}
          </dl>

          <div className="mt-3 border-t border-mist-200 pt-3">
            <p className="text-2xs font-semibold uppercase tracking-wider text-ink-500">Message d’accueil</p>
            <div className="mt-1.5 rounded-lg rounded-tl-sm bg-mist-50 p-2.5 text-xs leading-relaxed text-ink-700">
              {draft.welcome_message || <span className="text-ink-500">Aucun message défini.</span>}
            </div>
            <p className="mt-1.5 flex items-center gap-1 text-2xs text-ink-500">
              <InfoHint text="Aperçu du texte réellement envoyé au widget. Les réponses de l’agent dépendent de la base de connaissances et se testent dans « Tester l’agent »." />
              Texte affiché tel quel, sans simulation de réponse.
            </p>
          </div>
        </Card>

        <Card className="p-4">
          <h3 className="text-xs font-semibold text-ink">Vérifier avant publication</h3>
          <p className="mt-1 text-2xs leading-relaxed text-ink-500">
            Posez une question réelle : le test utilise le moteur IA et la configuration choisie, puis affiche les
            sources utilisées.
          </p>
          <Button className="mt-3 w-full" onClick={() => openTest(dirty)}>
            <Icon name="play" className="h-3.5 w-3.5" />
            Ouvrir le banc de test
          </Button>
        </Card>
      </aside>
    </div>
    </div>
  );
}

export { DRAFT_KEY };
