'use client';

/**
 * Lumi Studio par Profils & Contexte :
 * - Écran unique par profil (Visiteur, Candidat, Intervenant, Gestionnaire)
 * - Mode IA vs Transfert direct, Ton/Consignes, Audiences RAG
 * - Règles contextuelles « SI… ALORS… » combinant TOUT le contexte :
 *   • Contexte auto-détecté (OS PC/Mac/iOS/Android, Navigateur Chrome/Safari/Firefox/Edge,
 *     Appareil desktop/mobile/tablet, Page consultée URL, Langue)
 *   • Données personnalisées envoyées par votre plateforme (statut_examen, etablissement, etc.)
 *   • Message du visiteur (mots-clés)
 * - Conseils instantanés + analyse IA Mistral sur les règles mal paramétrées
 * - Fenêtre de test en direct TOUJOURS visible à droite (simule le profil, l'OS, le navigateur,
 *   la page et n'importe quelle donnée personnalisée avant même de sauvegarder)
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { BotOrb } from '@/components/widget/parts';
import { cn } from '@/lib/utils';
import {
  COLLECT_FIELD_META,
  DEFAULT_PROFILES,
  lintProfileConfig,
  normalizeRuleConditions,
  PROFILE_KEYS,
  PROFILE_META,
  resolveProfilesMap,
  RULE_FIELD_META,
  RULE_OPERATOR_LABELS,
  type CollectFieldKey,
  type ProfileConfig,
  type ProfileKey,
  type ProfileLintIssue,
  type ProfileRule,
  type ProfilesMap,
  type RuleCondition,
  type RuleConditionField,
  type RuleOperator
} from '@/lib/profiles';

interface SimMessage {
  id: string;
  sender: 'visitor' | 'bot';
  content: string;
  trace?: {
    kind: 'rule' | 'direct_human' | 'rag' | 'escalate' | 'smalltalk';
    badge: string;
    detail?: string;
    sources?: Array<{ title: string; score: number }>;
  };
}

interface CustomPair {
  id: string;
  key: string;
  value: string;
}

const AUDIENCE_OPTIONS = [
  { key: 'all', label: 'Commun (tous)' },
  { key: 'visiteur', label: 'Visiteur' },
  { key: 'candidat', label: 'Candidat' },
  { key: 'intervenant', label: 'Intervenant' },
  { key: 'gestionnaire', label: 'Gestionnaire' }
] as const;

const RULE_FIELD_KEYS: RuleConditionField[] = [
  'message',
  'os',
  'browser',
  'device',
  'page_url',
  'language',
  'custom'
];

const RULE_OPERATORS: RuleOperator[] = ['contains', 'equals', 'not_equals', 'exists', 'not_exists'];

const SUGGESTED_CUSTOM_KEYS = [
  'statut_examen',
  'examen_titre',
  'temps_restant_min',
  'tiers_temps',
  'etablissement',
  'centre_examen',
  'session_id'
];

export function ProfileStudio({
  botId,
  onDirtyChange
}: {
  botId?: string | null;
  onDirtyChange?: (dirty: boolean) => void;
} = {}) {
  const [profiles, setProfiles] = useState<ProfilesMap>(DEFAULT_PROFILES);
  const [dirty, setDirty] = useState(false);
  const [activeKey, setActiveKey] = useState<ProfileKey>('candidat');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [articlesByAudience, setArticlesByAudience] = useState<Record<string, number>>({});

  // Conseiller IA Mistral
  const [reviewing, setReviewing] = useState(false);
  const [aiReview, setAiReview] = useState<{ summary: string; issues: ProfileLintIssue[] } | null>(null);

  // Simulateur en direct (toujours visible à droite) : contexte auto + données personnalisées
  const [simName, setSimName] = useState('Camille');
  const [simOs, setSimOs] = useState('macOS 15');
  const [simBrowser, setSimBrowser] = useState('Safari 18');
  const [simDevice, setSimDevice] = useState('desktop');
  const [simPageUrl, setSimPageUrl] = useState('/examen/droit');
  const [simCustomPairs, setSimCustomPairs] = useState<CustomPair[]>([
    { id: 'c1', key: 'examen_titre', value: 'Droit des Obligations' },
    { id: 'c2', key: 'statut_examen', value: 'en_cours' }
  ]);
  const [simCtxExpanded, setSimCtxExpanded] = useState(false);
  const [expandedRuleId, setExpandedRuleId] = useState<string | null>(null);
  const [simInput, setSimInput] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [simMessages, setSimMessages] = useState<SimMessage[]>([]);
  const simEndRef = useRef<HTMLDivElement | null>(null);

  const profile = profiles[activeKey];
  const meta = PROFILE_META[activeKey];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const botQs = botId ? `&botId=${encodeURIComponent(botId)}` : '';
        const artQs = botId ? `?botId=${encodeURIComponent(botId)}` : '';
        const [profRes, artRes] = await Promise.all([
          fetch(`/api/admin/advanced-settings?section=profiles${botQs}`, { cache: 'no-store' }),
          fetch(`/api/admin/articles${artQs}`, { cache: 'no-store' })
        ]);
        if (cancelled) return;
        if (profRes.ok) {
          const j = await profRes.json().catch(() => ({}));
          setProfiles(resolveProfilesMap({ profiles: j.profiles }));
        }
        if (artRes.ok) {
          const aj = await artRes.json().catch(() => ({}));
          const counts: Record<string, number> = { all: 0, visiteur: 0, candidat: 0, intervenant: 0, gestionnaire: 0 };
          for (const a of aj.articles ?? []) {
            const auds: string[] = Array.isArray(a.audiences) && a.audiences.length > 0 ? a.audiences : ['all'];
            for (const k of auds) counts[k] = (counts[k] ?? 0) + 1;
          }
          setArticlesByAudience(counts);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [botId]);

  const matchingArticlesCount = useMemo(() => {
    return profile.allowedAudiences.reduce((acc, k) => acc + (articlesByAudience[k] ?? 0), 0);
  }, [profile.allowedAudiences, articlesByAudience]);

  // Vérification instantanée 0 latence dès qu'une règle ou condition change
  const instantIssues = useMemo(
    () => lintProfileConfig(profile, matchingArticlesCount),
    [profile, matchingArticlesCount]
  );

  const updateProfile = useCallback(
    (patch: Partial<ProfileConfig>) => {
      setProfiles((prev) => ({
        ...prev,
        [activeKey]: { ...prev[activeKey], ...patch }
      }));
      setDirty(true);
      onDirtyChange?.(true);
      setSaveNotice(null);
      setAiReview(null);
    },
    [activeKey, onDirtyChange]
  );

  function addRule(preset?: 'blank' | 'mac_safari' | 'mobile' | 'custom_data' | 'transfer_keywords') {
    const id = `rule_${Date.now()}`;
    let newRule: ProfileRule;
    if (preset === 'transfer_keywords') {
      newRule = {
        id,
        name: 'Transfert conseiller sur mots-clés (urgence / frustration)',
        enabled: true,
        matchMode: 'all',
        conditions: [
          {
            field: 'message',
            operator: 'contains',
            value: 'urgent, bloqué, impossible, énervé, inacceptable, conseiller, humain'
          }
        ],
        actionType: 'transfer_human',
        priority: 'urgent',
        autoTag: 'urgence',
        replyMessage:
          'Je comprends la situation {{nom}}, je transfère immédiatement votre conversation à un conseiller.'
      };
    } else if (preset === 'mac_safari') {
      newRule = {
        id,
        name: 'Mac + Safari : déblocage micro/caméra',
        enabled: true,
        matchMode: 'all',
        conditions: [
          { field: 'os', operator: 'contains', value: 'macOS, iOS' },
          { field: 'browser', operator: 'contains', value: 'Safari' }
        ],
        actionType: 'trigger_media_test',
        autoTag: 'safari-mac',
        replyMessage:
          'Je vois que vous êtes sur {{navigateur}} ({{os}}). J’ouvre le testeur Micro & Caméra pour vérifier vos autorisations macOS/Safari.'
      };
    } else if (preset === 'mobile') {
      newRule = {
        id,
        name: 'Utilisateur sur téléphone ou tablette',
        enabled: true,
        matchMode: 'all',
        conditions: [{ field: 'device', operator: 'contains', value: 'mobile, tablet' }],
        actionType: 'reply_fixed',
        replyMessage:
          'Pour passer votre épreuve dans de bonnes conditions, nous recommandons un ordinateur (PC ou Mac) avec Chrome ou Edge à jour.'
      };
    } else if (preset === 'custom_data') {
      newRule = {
        id,
        name: 'Épreuve en cours → transfert prioritaire',
        enabled: true,
        matchMode: 'all',
        conditions: [{ field: 'custom', customKey: 'statut_examen', operator: 'equals', value: 'en_cours' }],
        actionType: 'transfer_human',
        priority: 'urgent',
        autoTag: 'urgence-epreuve',
        replyMessage:
          'Bonjour {{nom}}, votre épreuve {{examen_titre}} étant en cours, je transfère immédiatement votre demande en priorité à un conseiller.'
      };
    } else {
      newRule = {
        id,
        name: 'Nouvelle règle contextuelle',
        enabled: true,
        matchMode: 'all',
        conditions: [{ field: 'os', operator: 'contains', value: '' }],
        actionType: 'transfer_human',
        priority: 'urgent',
        replyMessage: 'Je transmets immédiatement votre demande à un conseiller.'
      };
    }
    updateProfile({ rules: [...profile.rules, newRule] });
  }

  function updateRule(id: string, patch: Partial<ProfileRule>) {
    updateProfile({
      rules: profile.rules.map((r) => (r.id === id ? { ...r, ...patch } : r))
    });
  }

  function updateRuleCondition(ruleId: string, condIndex: number, patch: Partial<RuleCondition>) {
    const rule = profile.rules.find((r) => r.id === ruleId);
    if (!rule) return;
    const list = normalizeRuleConditions(rule);
    const next = list.map((c, idx) => (idx === condIndex ? { ...c, ...patch } : c));
    updateRule(ruleId, { conditions: next });
  }

  function addRuleCondition(ruleId: string) {
    const rule = profile.rules.find((r) => r.id === ruleId);
    if (!rule) return;
    const list = normalizeRuleConditions(rule);
    updateRule(ruleId, {
      conditions: [...list, { field: 'browser', operator: 'contains', value: '' }]
    });
  }

  function removeRuleCondition(ruleId: string, condIndex: number) {
    const rule = profile.rules.find((r) => r.id === ruleId);
    if (!rule) return;
    const list = normalizeRuleConditions(rule);
    updateRule(ruleId, { conditions: list.filter((_, idx) => idx !== condIndex) });
  }

  function removeRule(id: string) {
    updateProfile({ rules: profile.rules.filter((r) => r.id !== id) });
  }

  async function saveAll() {
    setSaving(true);
    setSaveNotice(null);
    try {
      const res = await fetch('/api/admin/advanced-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section: 'profiles', data: profiles, ...(botId ? { botId } : {}) })
      });
      if (res.ok) {
        setDirty(false);
        onDirtyChange?.(false);
        setSaveNotice('Profils et règles contextuelles enregistrés.');
      } else {
        const j = await res.json().catch(() => ({}));
        setSaveNotice(j.error ?? 'Erreur lors de l’enregistrement.');
      }
    } catch {
      setSaveNotice('Erreur réseau.');
    } finally {
      setSaving(false);
    }
  }

  async function runMistralReview() {
    setReviewing(true);
    try {
      const res = await fetch('/api/admin/profiles/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile })
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok) {
        setAiReview({ summary: j.summary ?? '', issues: Array.isArray(j.issues) ? j.issues : [] });
      }
    } finally {
      setReviewing(false);
    }
  }

  async function sendSimMessage(textOverride?: string) {
    const q = (textOverride ?? simInput).trim();
    if (!q || simBusy) return;
    setSimInput('');
    const userMsg: SimMessage = { id: `u_${Date.now()}`, sender: 'visitor', content: q };
    const nextHistory = [...simMessages, userMsg];
    setSimMessages(nextHistory);
    setSimBusy(true);

    const customContextObj: Record<string, string> = {};
    for (const pair of simCustomPairs) {
      const k = pair.key.trim();
      if (k) customContextObj[k] = pair.value.trim();
    }

    try {
      const res = await fetch('/api/admin/agent-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(botId ? { botId } : {}),
          question: q,
          profileKey: activeKey,
          draftProfile: profile,
          visitorName: simName,
          customContext: customContextObj,
          deviceContext: {
            os: simOs,
            browser: simBrowser,
            device: simDevice,
            pageUrl: simPageUrl,
            language: 'fr'
          },
          history: simMessages.slice(-6).map((m) => ({ sender: m.sender, content: m.content }))
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSimMessages((prev) => [
          ...prev,
          { id: `b_${Date.now()}`, sender: 'bot', content: j.error ?? 'Test indisponible.' }
        ]);
      } else {
        let trace: SimMessage['trace'];
        if (j.trace?.type === 'direct_human') {
          trace = { kind: 'direct_human', badge: j.trace.label };
        } else if (j.trace?.type === 'rule') {
          trace = {
            kind: 'rule',
            badge: `Règle « ${j.trace.ruleName} » → ${j.trace.actionLabel}`,
            detail: `${j.trace.matchedBy}${j.trace.priority ? ` · Priorité ${j.trace.priority}` : ''}${j.trace.autoTag ? ` · #${j.trace.autoTag}` : ''}`
          };
        } else if (j.decision === 'answered') {
          trace = {
            kind: 'rag',
            badge: `Réponse IA (${j.sources?.length ?? 0} source${(j.sources?.length ?? 0) > 1 ? 's' : ''} · ${j.latencyMs ?? 0} ms)`,
            sources: (j.sources ?? []).map((s: any) => ({ title: s.title, score: s.score }))
          };
        } else if (j.decision === 'smalltalk') {
          trace = { kind: 'smalltalk', badge: 'Politesse (sans RAG)' };
        } else {
          trace = {
            kind: 'escalate',
            badge: `Escalade vers un conseiller (${j.reason ?? 'no_match'})`,
            detail: 'Aucun article autorisé pour ce profil ne couvre cette question.'
          };
        }

        setSimMessages((prev) => [
          ...prev,
          {
            id: `b_${Date.now()}`,
            sender: 'bot',
            content: j.visitorMessage || j.answer || 'Escalade vers un conseiller.',
            trace
          }
        ]);
      }
    } catch {
      setSimMessages((prev) => [
        ...prev,
        { id: `b_${Date.now()}`, sender: 'bot', content: 'Erreur réseau lors du test.' }
      ]);
    } finally {
      setSimBusy(false);
      requestAnimationFrame(() => simEndRef.current?.scrollIntoView({ behavior: 'smooth' }));
    }
  }

  const displayedIssues = aiReview ? aiReview.issues : instantIssues;

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-14 animate-pulse rounded-xl border border-mist-200 bg-white" />
        <div className="h-44 animate-pulse rounded-xl border border-mist-200 bg-white" />
        <div className="h-44 animate-pulse rounded-xl border border-mist-200 bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Barre d'onglets par Profil + Actions globales ──────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-mist-200 bg-white p-3 shadow-card">
        <div role="tablist" aria-label="Profils d'utilisateurs" className="flex flex-wrap items-center gap-1.5">
          {PROFILE_KEYS.map((k) => {
            const m = PROFILE_META[k];
            const isDirect = profiles[k].routing === 'direct_human';
            const active = activeKey === k;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveKey(k);
                  setAiReview(null);
                  setExpandedRuleId(null);
                  setSimMessages([]);
                }}
                className={cn(
                  'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all',
                  active
                    ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700 shadow-card'
                    : 'border-mist-200 bg-mist-50/70 text-ink-600 hover:bg-mist-100'
                )}
              >
                <span>{m.label}</span>
                {isDirect && (
                  <span className="rounded bg-sun-100 px-1.5 py-0.5 text-2xs font-semibold text-sun-700">
                    Transfert direct
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={reviewing}
            onClick={runMistralReview}
            className="btn-moment btn-moment-secondary inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50"
          >
            <Icon name="sparkles" className="h-3.5 w-3.5 text-aurora-600" />
            <span>{reviewing ? 'Vérification…' : 'Vérifier la configuration'}</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={saveAll}
            className="btn-moment btn-moment-primary inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold disabled:opacity-50"
          >
            <Icon name="check" className="h-3.5 w-3.5" />
            <span>{saving ? 'Enregistrement…' : dirty ? 'Enregistrer *' : 'Enregistrer'}</span>
          </button>
        </div>
      </div>

      {saveNotice && (
        <div role="status" className="rounded-xl border border-lagoon-200 bg-lagoon-50 px-3.5 py-2 text-xs font-medium text-lagoon-700">
          {saveNotice}
        </div>
      )}

      {/* ── Split-Screen : Config à gauche | Testeur LIVE toujours visible à droite ── */}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
        {/* COLONNE GAUCHE : 4 blocs simples */}
        <div className="space-y-4">
          {/* Conseils instantanés + IA */}
          {(displayedIssues.length > 0 || aiReview) && (
            <section className="space-y-2 rounded-xl border border-aurora-300/60 bg-white p-4 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <Icon name="sparkles" className="h-4 w-4 text-aurora-600" />
                  <span>{aiReview ? 'Vérification IA sur ce profil' : 'Vérification automatique'}</span>
                </h3>
                {aiReview?.summary && <span className="text-2xs text-ink-500">{aiReview.summary}</span>}
              </div>
              {displayedIssues.length === 0 ? (
                <p className="flex items-center gap-1.5 rounded-xl bg-lagoon-50 px-3 py-2 text-xs font-medium text-lagoon-700">
                  <Icon name="check" className="h-3.5 w-3.5 shrink-0" />
                  <span>Aucune anomalie détectée sur le profil {meta.label}. Testez vos scénarios dans la fenêtre à droite.</span>
                </p>
              ) : (
                <div className="space-y-1.5">
                  {displayedIssues.map((iss, idx) => (
                    <div
                      key={idx}
                      className={cn(
                        'rounded-xl border px-3 py-2 text-xs',
                        iss.severity === 'error'
                          ? 'border-coral-300 bg-coral-50 text-coral-600'
                          : iss.severity === 'warning'
                            ? 'border-sun-300/70 bg-sun-50 text-ink-800'
                            : 'border-mist-200 bg-mist-50 text-ink-700'
                      )}
                    >
                      <p className="font-semibold">{iss.title}</p>
                      <p className="mt-0.5 text-2xs opacity-90">{iss.advice}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* BLOC 1 : Comportement global */}
          <section className="space-y-3 rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
                <Icon name={meta.icon} className="h-4 w-4 text-lagoon-600" />
                <span>1. Comportement pour « {meta.label} »</span>
              </h3>
              <p className="text-xs text-ink-500">{meta.description}</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => updateProfile({ routing: 'ai' })}
                className={cn(
                  'rounded-xl border p-3 text-left transition',
                  profile.routing === 'ai'
                    ? 'border-lagoon-500 bg-lagoon-50/60 ring-2 ring-lagoon-500/15'
                    : 'border-mist-200 bg-white hover:bg-mist-50'
                )}
              >
                <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Icon name="bot" className="h-3.5 w-3.5 text-lagoon-600" />
                  <span>Lumi répond d’abord</span>
                </p>
                <p className="mt-0.5 text-2xs text-ink-500">
                  Applique les règles contextuelles + pioche dans les articles autorisés, puis transfère si besoin.
                </p>
              </button>
              <button
                type="button"
                onClick={() => updateProfile({ routing: 'direct_human' })}
                className={cn(
                  'rounded-xl border p-3 text-left transition',
                  profile.routing === 'direct_human'
                    ? 'border-sun-500 bg-sun-50/70 ring-2 ring-sun-500/15'
                    : 'border-mist-200 bg-white hover:bg-mist-50'
                )}
              >
                <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Icon name="bolt" className="h-3.5 w-3.5 text-sun-600" />
                  <span>Transfert direct à un agent</span>
                </p>
                <p className="mt-0.5 text-2xs text-ink-500">
                  Zéro réponse IA : escalade immédiate vers un conseiller dès le premier message.
                </p>
              </button>
            </div>

            {profile.routing === 'direct_human' && (
              <div className="grid gap-3 rounded-xl border border-sun-300/60 bg-sun-50/40 p-3 sm:grid-cols-[160px_1fr]">
                <label className="block">
                  <span className="mb-1 block text-2xs font-semibold text-ink-600">Priorité auto</span>
                  <select
                    value={profile.directHumanPriority}
                    onChange={(e) =>
                      updateProfile({ directHumanPriority: e.target.value as ProfileConfig['directHumanPriority'] })
                    }
                    className="h-8 w-full rounded-lg border border-mist-300 bg-white px-2 text-xs text-ink"
                  >
                    <option value="urgent">P1 Urgent</option>
                    <option value="normal">P2 Normale</option>
                    <option value="low">P3 Basse</option>
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-2xs font-semibold text-ink-600">Message affiché au correspondant</span>
                  <input
                    type="text"
                    value={profile.directHumanMessage}
                    onChange={(e) => updateProfile({ directHumanMessage: e.target.value })}
                    className="h-8 w-full rounded-lg border border-mist-300 bg-white px-2.5 text-xs text-ink"
                  />
                </label>
              </div>
            )}
          </section>

          {/* BLOC 2 : Ton, Accueil & Consignes */}
          <section className="space-y-3 rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-ink">2. Ton, accueil &amp; consignes du profil</h3>
              <div className="flex rounded-lg bg-mist-100 p-0.5 text-2xs">
                {(
                  [
                    ['formal', 'Vouvoiement'],
                    ['casual', 'Tutoiement / Chaleureux']
                  ] as const
                ).map(([t, lbl]) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => updateProfile({ tone: t })}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-semibold transition',
                      profile.tone === t ? 'bg-white text-ink shadow-card' : 'text-ink-500 hover:text-ink'
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <label className="block">
              <span className="mb-1 block text-2xs font-semibold text-ink-600">
                Message d’accueil (variables : <code className="text-lagoon-700">{'{{nom}}'}</code>,{' '}
                <code className="text-lagoon-700">{'{{os}}'}</code>,{' '}
                <code className="text-lagoon-700">{'{{navigateur}}'}</code>,{' '}
                <code className="text-lagoon-700">{'{{examen_titre}}'}</code>…)
              </span>
              <input
                type="text"
                value={profile.welcomeMessage}
                onChange={(e) => updateProfile({ welcomeMessage: e.target.value })}
                className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-2xs font-semibold text-ink-600">
                Consignes métier pour ce profil
              </span>
              <textarea
                rows={3}
                value={profile.customInstructions}
                onChange={(e) => updateProfile({ customInstructions: e.target.value })}
                placeholder="Ex. Le candidat est chronométré : sois rassurant, étapes courtes 1-2-3, aucune aide sur le fond de l'examen."
                className="w-full rounded-xl border border-mist-300 bg-mist-50/50 p-2.5 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
              />
            </label>

            {/* Informations à demander automatiquement par le bot (alimente le panneau Contexte & la relance e-mail) */}
            <div className="space-y-1.5 border-t border-mist-100 pt-2.5">
              <p className="flex items-center gap-1.5 text-2xs font-semibold text-ink-600">
                <Icon name="clipboard" className="h-3.5 w-3.5 text-lagoon-600" />
                <span>Informations à demander automatiquement si absentes (alimente le Contexte &amp; la relance e-mail)</span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(Object.keys(COLLECT_FIELD_META) as CollectFieldKey[]).map((fk) => {
                  const fm = COLLECT_FIELD_META[fk];
                  const active = (profile.collectFields ?? []).includes(fk);
                  return (
                    <button
                      key={fk}
                      type="button"
                      onClick={() => {
                        const cur = profile.collectFields ?? [];
                        const next = active ? cur.filter((x) => x !== fk) : [...cur, fk];
                        updateProfile({ collectFields: next });
                      }}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                        active
                          ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700'
                          : 'border-mist-200 bg-mist-50/70 text-ink-600 hover:bg-mist-100'
                      )}
                    >
                      <Icon name={fm.icon} className="h-3 w-3" />
                      <span>{fm.label}</span>
                      {active && <Icon name="check" className="h-3 w-3" />}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-ink-400">
                Si le correspondant communique son e-mail (ou s’il est transmis automatiquement) et quitte la page, la
                réponse de votre conseiller lui est automatiquement envoyée par e-mail.
              </p>
            </div>
          </section>

          {/* BLOC 3 : Sources RAG autorisées */}
          <section className="space-y-2.5 rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-ink">3. Base de connaissances autorisée</h3>
                <p className="text-xs text-ink-500">
                  Cloisonnement strict : ce profil ne piochera JAMAIS dans les articles non cochés.
                </p>
              </div>
              <span className="rounded-full bg-lagoon-50 px-2.5 py-1 text-2xs font-semibold text-lagoon-700">
                {matchingArticlesCount} article{matchingArticlesCount > 1 ? 's' : ''}
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {AUDIENCE_OPTIONS.map((opt) => {
                const checked = profile.allowedAudiences.includes(opt.key);
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      const next = checked
                        ? profile.allowedAudiences.filter((a) => a !== opt.key)
                        : [...profile.allowedAudiences, opt.key];
                      updateProfile({ allowedAudiences: next.length > 0 ? next : ['all'] });
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition',
                      checked
                        ? 'border-lagoon-500 bg-lagoon-600 text-white'
                        : 'border-mist-300 bg-mist-50 text-ink-600 hover:bg-mist-100'
                    )}
                  >
                    <Icon name={checked ? 'check' : 'plus'} className="h-3 w-3" />
                    <span>{opt.label}</span>
                    <span className={cn('text-[10px]', checked ? 'text-white/80' : 'text-ink-400')}>
                      ({articlesByAudience[opt.key] ?? 0})
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* BLOC 4 : Règles contextuelles « SI… ALORS… » */}
          <section className="space-y-3 rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-ink">4. Règles contextuelles « SI… ALORS… »</h3>
                <p className="text-xs text-ink-500">
                  Combinez n’importe quelle info du contexte : OS (PC/Mac), navigateur, appareil, URL, données
                  personnalisées ou mots-clés.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => addRule('transfer_keywords')}
                  className="rounded-lg border border-sun-300 bg-sun-50 px-2.5 py-1 text-[11px] font-semibold text-sun-700 hover:bg-sun-100"
                >
                  + Mots-clés transfert agent
                </button>
                <button
                  type="button"
                  onClick={() => addRule('mac_safari')}
                  className="rounded-lg border border-mist-300 bg-mist-50 px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:border-lagoon-400 hover:bg-lagoon-50 hover:text-lagoon-700"
                >
                  + Mac / Safari
                </button>
                <button
                  type="button"
                  onClick={() => addRule('mobile')}
                  className="rounded-lg border border-mist-300 bg-mist-50 px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:border-lagoon-400 hover:bg-lagoon-50 hover:text-lagoon-700"
                >
                  + Mobile
                </button>
                <button
                  type="button"
                  onClick={() => addRule('custom_data')}
                  className="rounded-lg border border-mist-300 bg-mist-50 px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:border-lagoon-400 hover:bg-lagoon-50 hover:text-lagoon-700"
                >
                  + Donnée perso
                </button>
                <button
                  type="button"
                  onClick={() => addRule('blank')}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-ink-900 px-2.5 text-[11px] font-semibold text-white hover:bg-ink-800"
                >
                  <Icon name="plus" className="h-3 w-3" />
                  <span>Règle vide</span>
                </button>
              </div>
            </div>

            {profile.rules.length === 0 ? (
              <p className="rounded-xl border border-dashed border-mist-300 bg-mist-50/50 p-4 text-center text-xs text-ink-500">
                Aucune règle contextuelle pour ce profil. Cliquez sur un modèle ci-dessus (+ Mac / Safari, + Mobile,
                + Donnée perso) pour en créer une en 1 clic.
              </p>
            ) : (
              <div className="space-y-2">
                {profile.rules.map((rule) => {
                  const conditions = normalizeRuleConditions(rule);
                  const mode = rule.matchMode === 'any' ? 'any' : 'all';
                  const isExpanded = expandedRuleId === rule.id;
                  const condSummary = conditions
                    .slice(0, 2)
                    .map((c) => `${c.field} ${c.value ? `« ${c.value} »` : ''}`.trim())
                    .join(mode === 'all' ? ' et ' : ' ou ');

                  if (!isExpanded) {
                    return (
                      <div
                        key={rule.id}
                        className={cn(
                          'flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition',
                          rule.enabled ? 'border-mist-200 bg-mist-50/60' : 'border-mist-200/60 bg-mist-50/30 opacity-60'
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            aria-label={`Activer ${rule.name || 'la règle'}`}
                            onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                            className="h-4 w-4 shrink-0 accent-lagoon-600"
                          />
                          <button
                            type="button"
                            onClick={() => setExpandedRuleId(rule.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate text-xs font-semibold text-ink">{rule.name || 'Règle sans nom'}</p>
                            <p className="truncate text-2xs text-ink-500">
                              Si {condSummary || 'condition définie'} →{' '}
                              {rule.actionType === 'transfer_human'
                                ? 'Transférer à un conseiller'
                                : rule.actionType === 'reply_fixed'
                                  ? 'Envoyer une réponse fixe'
                                  : rule.actionType === 'trigger_media_test'
                                    ? 'Ouvrir le test micro & caméra'
                                    : rule.actionType === 'trigger_speed_test'
                                      ? 'Lancer le test de débit'
                                      : rule.actionType}
                            </p>
                          </button>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setExpandedRuleId(rule.id)}
                            className="rounded-lg border border-mist-300 bg-white px-2.5 py-1 text-2xs font-medium text-ink-700 hover:bg-mist-50"
                          >
                            Modifier
                          </button>
                          <button
                            type="button"
                            onClick={() => removeRule(rule.id)}
                            aria-label="Supprimer cette règle"
                            className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-coral-50 hover:text-coral-600"
                          >
                            <Icon name="trash" className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={rule.id}
                      className={cn(
                        'space-y-2.5 rounded-xl border p-3 transition',
                        rule.enabled ? 'border-lagoon-300/70 bg-mist-50/60' : 'border-mist-200/60 bg-mist-50/30 opacity-60'
                      )}
                    >
                      {/* En-tête de la règle */}
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                          className="h-4 w-4 accent-lagoon-600"
                        />
                        <input
                          type="text"
                          value={rule.name}
                          onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                          placeholder="Nom de la règle"
                          className="min-w-0 flex-1 rounded-md bg-transparent text-xs font-semibold text-ink outline-none focus:bg-white focus:px-2"
                        />
                        <button
                          type="button"
                          onClick={() => setExpandedRuleId(null)}
                          className="rounded-lg border border-mist-300 bg-white px-2 py-0.5 text-2xs font-medium text-ink-600 hover:text-ink"
                        >
                          Replier
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRule(rule.id)}
                          aria-label="Supprimer cette règle"
                          className="flex h-6 w-6 items-center justify-center rounded text-ink-400 hover:bg-coral-50 hover:text-coral-600"
                        >
                          <Icon name="trash" className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* Bloc SI (multi-conditions sur tout le contexte) */}
                      <div className="space-y-1.5 rounded-lg border border-mist-200/80 bg-white p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wide text-lagoon-700">
                            SI le contexte vérifie…
                          </span>
                          <div className="flex items-center gap-1.5">
                            {conditions.length > 1 && (
                              <div className="flex rounded-md bg-mist-100 p-0.5 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => updateRule(rule.id, { matchMode: 'all' })}
                                  className={cn(
                                    'rounded px-1.5 py-0.5 font-semibold',
                                    mode === 'all' ? 'bg-white text-ink shadow-card' : 'text-ink-500'
                                  )}
                                >
                                  Toutes (ET)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => updateRule(rule.id, { matchMode: 'any' })}
                                  className={cn(
                                    'rounded px-1.5 py-0.5 font-semibold',
                                    mode === 'any' ? 'bg-white text-ink shadow-card' : 'text-ink-500'
                                  )}
                                >
                                  Au moins une (OU)
                                </button>
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => addRuleCondition(rule.id)}
                              className="inline-flex items-center gap-0.5 rounded-md border border-mist-200 bg-mist-50 px-2 py-0.5 text-[10px] font-semibold text-ink-700 hover:border-lagoon-400 hover:text-lagoon-700"
                            >
                              + Condition
                            </button>
                          </div>
                        </div>

                        {conditions.length === 0 ? (
                          <p className="text-[11px] italic text-ink-400">
                            Aucune condition : s’applique à tout message de ce profil.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {conditions.map((cond, idx) => {
                              const needsValue = cond.operator !== 'exists' && cond.operator !== 'not_exists';
                              return (
                                <div key={idx} className="flex flex-wrap items-center gap-1.5">
                                  <select
                                    value={cond.field}
                                    onChange={(e) =>
                                      updateRuleCondition(rule.id, idx, {
                                        field: e.target.value as RuleConditionField
                                      })
                                    }
                                    className="h-7 rounded-md border border-mist-300 bg-mist-50 px-1.5 text-[11px] font-medium text-ink"
                                  >
                                    {RULE_FIELD_KEYS.map((fk) => (
                                      <option key={fk} value={fk}>
                                        {RULE_FIELD_META[fk].label}
                                      </option>
                                    ))}
                                  </select>

                                  {cond.field === 'custom' && (
                                    <input
                                      type="text"
                                      list="luminae-custom-keys"
                                      value={cond.customKey ?? ''}
                                      onChange={(e) =>
                                        updateRuleCondition(rule.id, idx, { customKey: e.target.value })
                                      }
                                      placeholder="clé (ex. statut_examen)"
                                      className="h-7 w-36 rounded-md border border-mist-300 bg-white px-2 font-mono text-[11px] text-ink"
                                    />
                                  )}

                                  <select
                                    value={cond.operator}
                                    onChange={(e) =>
                                      updateRuleCondition(rule.id, idx, {
                                        operator: e.target.value as RuleOperator
                                      })
                                    }
                                    className="h-7 rounded-md border border-mist-300 bg-white px-1.5 text-[11px] text-ink-700"
                                  >
                                    {RULE_OPERATORS.map((op) => (
                                      <option key={op} value={op}>
                                        {RULE_OPERATOR_LABELS[op]}
                                      </option>
                                    ))}
                                  </select>

                                  {needsValue && (
                                    <input
                                      type="text"
                                      value={cond.value ?? ''}
                                      onChange={(e) => updateRuleCondition(rule.id, idx, { value: e.target.value })}
                                      placeholder={RULE_FIELD_META[cond.field].placeholder}
                                      className="h-7 min-w-[130px] flex-1 rounded-md border border-mist-300 bg-white px-2 text-[11px] text-ink"
                                    />
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => removeRuleCondition(rule.id, idx)}
                                    title="Retirer cette condition"
                                    className="flex h-6 w-6 items-center justify-center rounded text-ink-400 hover:bg-coral-50 hover:text-coral-600"
                                  >
                                    <Icon name="close" className="h-3 w-3" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Bloc ALORS */}
                      <div className="grid gap-2 sm:grid-cols-[220px_1fr]">
                        <select
                          value={rule.actionType}
                          onChange={(e) =>
                            updateRule(rule.id, { actionType: e.target.value as ProfileRule['actionType'] })
                          }
                          className="h-8 rounded-lg border border-mist-300 bg-white px-2 text-xs font-medium text-ink"
                        >
                          <option value="transfer_human">Transférer à un conseiller</option>
                          <option value="trigger_media_test">Ouvrir le Test Micro &amp; Caméra</option>
                          <option value="trigger_speed_test">Lancer le Test de débit</option>
                          <option value="reply_fixed">Envoyer une réponse fixe</option>
                        </select>

                        <input
                          type="text"
                          value={rule.replyMessage ?? ''}
                          onChange={(e) => updateRule(rule.id, { replyMessage: e.target.value })}
                          placeholder="Message affiché (accepte {{nom}}, {{os}}, {{navigateur}}, {{examen_titre}}…)"
                          className="h-8 w-full rounded-lg border border-mist-300 bg-white px-2.5 text-xs text-ink"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* COLONNE DROITE : FENÊTRE DE TEST EN DIRECT (TOUJOURS VISIBLE) */}
        <aside className="flex h-[520px] flex-col overflow-hidden rounded-xl border border-mist-300/80 bg-white shadow-card xl:sticky xl:top-4 xl:h-[640px]">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-mist-200 bg-mist-50/90 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <BotOrb size={28} glow />
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-ink">
                  Test en direct · {meta.label}
                </p>
                <p className="truncate text-2xs text-ink-500">
                  {simName || 'Visiteur'} · {simOs} · {simBrowser}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSimCtxExpanded((v) => !v)}
                className="rounded-lg border border-mist-200 bg-white px-2 py-1 text-2xs font-medium text-ink-600 hover:text-ink"
              >
                {simCtxExpanded ? 'Masquer' : 'Scénario'}
              </button>
              <button
                type="button"
                onClick={() => setSimMessages([])}
                title="Réinitialiser le test"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 hover:bg-mist-200 hover:text-ink"
              >
                <Icon name="refresh" className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Contexte simulé complet : Auto (OS, Navigateur, Appareil, URL) + Données personnalisées */}
          {simCtxExpanded && (
            <div className="shrink-0 space-y-2 border-b border-mist-200 bg-white px-3 py-2 text-[10px]">
              <div className="grid grid-cols-3 gap-1.5">
                <select
                  value={simOs}
                  onChange={(e) => setSimOs(e.target.value)}
                  title="Système d'exploitation simulé (OS)"
                  className="h-6 rounded border border-mist-200 bg-mist-50 px-1 text-ink"
                >
                  <option value="Windows 11">Windows 11 (PC)</option>
                  <option value="macOS 15">macOS 15 (Mac)</option>
                  <option value="iOS 18">iOS 18 (iPhone)</option>
                  <option value="Android 14">Android 14</option>
                  <option value="Linux">Linux</option>
                </select>
                <select
                  value={simBrowser}
                  onChange={(e) => setSimBrowser(e.target.value)}
                  title="Navigateur simulé"
                  className="h-6 rounded border border-mist-200 bg-mist-50 px-1 text-ink"
                >
                  <option value="Chrome 131">Chrome 131</option>
                  <option value="Safari 18">Safari 18</option>
                  <option value="Firefox 132">Firefox 132</option>
                  <option value="Edge 131">Edge 131</option>
                </select>
                <select
                  value={simDevice}
                  onChange={(e) => setSimDevice(e.target.value)}
                  title="Type d'appareil simulé"
                  className="h-6 rounded border border-mist-200 bg-mist-50 px-1 text-ink"
                >
                  <option value="desktop">Ordinateur (PC/Mac)</option>
                  <option value="mobile">Téléphone</option>
                  <option value="tablet">Tablette</option>
                </select>
              </div>

              <div className="grid grid-cols-[100px_1fr] gap-1.5">
                <input
                  type="text"
                  value={simName}
                  onChange={(e) => setSimName(e.target.value)}
                  placeholder="Prénom"
                  title="Variable {{nom}}"
                  className="h-6 rounded border border-mist-200 bg-mist-50 px-1.5 text-ink"
                />
                <input
                  type="text"
                  value={simPageUrl}
                  onChange={(e) => setSimPageUrl(e.target.value)}
                  placeholder="/examen/droit"
                  title="Page consultée (URL)"
                  className="h-6 rounded border border-mist-200 bg-mist-50 px-1.5 font-mono text-ink"
                />
              </div>

              {/* Données personnalisées dynamiques */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ink-500">Données personnalisées simulées</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSimCustomPairs((prev) => [...prev, { id: `c_${Date.now()}`, key: '', value: '' }])
                    }
                    className="font-semibold text-lagoon-700 hover:underline"
                  >
                    + Champ
                  </button>
                </div>
                {simCustomPairs.map((pair) => (
                  <div key={pair.id} className="flex items-center gap-1">
                    <input
                      type="text"
                      value={pair.key}
                      onChange={(e) =>
                        setSimCustomPairs((prev) =>
                          prev.map((p) => (p.id === pair.id ? { ...p, key: e.target.value } : p))
                        )
                      }
                      placeholder="clé (ex. statut_examen)"
                      className="h-6 w-[44%] rounded border border-mist-200 bg-mist-50 px-1.5 font-mono text-ink"
                    />
                    <input
                      type="text"
                      value={pair.value}
                      onChange={(e) =>
                        setSimCustomPairs((prev) =>
                          prev.map((p) => (p.id === pair.id ? { ...p, value: e.target.value } : p))
                        )
                      }
                      placeholder="valeur"
                      className="h-6 min-w-0 flex-1 rounded border border-mist-200 bg-mist-50 px-1.5 text-ink"
                    />
                    <button
                      type="button"
                      onClick={() => setSimCustomPairs((prev) => prev.filter((p) => p.id !== pair.id))}
                      className="flex h-5 w-5 items-center justify-center rounded text-ink-400 hover:text-coral-600"
                      aria-label="Retirer ce champ"
                    >
                      <Icon name="close" className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Fil de simulation */}
          <div className="flex-1 space-y-2.5 overflow-y-auto bg-mist-50/40 p-3">
            {simMessages.length === 0 ? (
              <div className="space-y-2 pt-3 text-center">
                <p className="text-xs font-semibold text-ink">
                  Simulez : {meta.emoji} {meta.label} · {simBrowser} / {simOs}
                </p>
                <p className="text-[11px] text-ink-500">
                  Modifiez l’OS, le navigateur ou une donnée perso ci-dessus puis posez une question :
                </p>
                <div className="flex flex-wrap justify-center gap-1.5 pt-1">
                  {['Mon micro ne marche pas', 'Ma connexion coupe', 'J’ai besoin d’aide'].map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => sendSimMessage(ex)}
                      className="rounded-full border border-mist-300 bg-white px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:border-lagoon-400 hover:text-lagoon-700"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              simMessages.map((m) => (
                <div key={m.id} className={cn('flex flex-col', m.sender === 'visitor' ? 'items-end' : 'items-start')}>
                  <div
                    className={cn(
                      'max-w-[88%] rounded-2xl px-3 py-2 text-xs leading-relaxed',
                      m.sender === 'visitor'
                        ? 'rounded-br-sm bg-ink-900 text-white'
                        : 'rounded-bl-sm border border-mist-200 bg-white text-ink shadow-card'
                    )}
                  >
                    {m.content}
                  </div>
                  {m.trace && (
                    <div
                      className={cn(
                        'mt-1 max-w-[92%] rounded-lg px-2 py-1 text-[10px] font-medium',
                        m.trace.kind === 'rule'
                          ? 'bg-lagoon-50 text-lagoon-700'
                          : m.trace.kind === 'direct_human'
                            ? 'bg-sun-50 text-sun-700'
                            : m.trace.kind === 'escalate'
                              ? 'bg-coral-50 text-coral-600'
                              : 'bg-mist-100 text-ink-600'
                      )}
                    >
                      <p>{m.trace.badge}</p>
                      {m.trace.detail && <p className="opacity-80">{m.trace.detail}</p>}
                      {m.trace.sources && m.trace.sources.length > 0 && (
                        <p className="mt-0.5 truncate opacity-80">
                          Sources : {m.trace.sources.map((s) => s.title).join(', ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
            {simBusy && <p className="text-[11px] italic text-ink-400">Lumi analyse les règles et la base…</p>}
            <div ref={simEndRef} />
          </div>

          {/* Saisie du simulateur */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendSimMessage();
            }}
            className="flex shrink-0 items-center gap-1.5 border-t border-mist-200 bg-white p-2.5"
          >
            <input
              type="text"
              value={simInput}
              onChange={(e) => setSimInput(e.target.value)}
              placeholder={`Tester (${simBrowser} · ${simOs})…`}
              className="h-9 min-w-0 flex-1 rounded-xl border border-mist-300 bg-mist-50 px-3 text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
            <button
              type="submit"
              disabled={!simInput.trim() || simBusy}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lagoon-600 text-white hover:bg-lagoon-500 disabled:opacity-40"
              aria-label="Tester"
            >
              <Icon name="send" className="h-4 w-4" />
            </button>
          </form>
        </aside>
      </div>
      <datalist id="luminae-custom-keys">
        {SUGGESTED_CUSTOM_KEYS.map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
    </div>
  );
}
