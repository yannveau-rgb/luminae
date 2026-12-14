'use client';

/**
 * Banc de test de l'agent : exécute le vrai pipeline (RAG + Mistral) sans créer
 * de conversation. L'écran indique en permanence quelle configuration est
 * testée — enregistrée ou brouillon — et n'affiche jamais de réponse simulée.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, IconButton, Notice, Select, Spinner, Textarea, inputCls } from '@/components/ui';
import { formatEscalationReason } from '@/lib/decision-trace-pure';
import type { DecisionTrace } from '@/lib/types';
import { cn } from '@/lib/utils';

interface Source {
  id: string;
  title: string;
  category: string;
  score: number;
  similarity: number;
  excerpt: string;
}

interface TestResponse {
  ok?: boolean;
  used: 'saved' | 'draft';
  model: string;
  settingsUpdatedAt: string | null;
  decision: 'answered' | 'escalate' | 'smalltalk' | 'rule' | 'workflow';
  reason?: string;
  answer: string | null;
  visitorMessage?: string;
  decisionTrace?: DecisionTrace;
  sources: Source[];
  latencyMs: number;
  availability?: { open: boolean; availableAgents: number } | null;
  error?: string;
}

interface Turn {
  id: string;
  question: string;
  at: string;
  response: TestResponse;
}

interface HistoryTurn {
  sender: 'visitor' | 'bot';
  content: string;
}

const DECISION_LABEL: Record<TestResponse['decision'], { label: string; tone: 'success' | 'warning' | 'info' }> = {
  answered: { label: 'Réponse générée', tone: 'success' },
  escalate: { label: 'Transfert au conseiller', tone: 'warning' },
  smalltalk: { label: 'Réponse conversationnelle', tone: 'info' },
  rule: { label: 'Règle appliquée', tone: 'info' },
  workflow: { label: 'Parcours lancé', tone: 'info' }
};

const KNOWN_PROFILES = ['visiteur', 'candidat', 'intervenant', 'gestionnaire'] as const;

/**
 * `draft` : réglages non enregistrés du Studio, transmis en direct (null quand
 * l'écran correspond à la configuration enregistrée).
 */
export function AgentTestPanel({
  draft,
  botId,
  onEdit
}: {
  draft: Record<string, unknown> | null;
  botId?: string | null;
  onEdit: () => void;
}) {
  const [useDraft, setUseDraft] = useState(true);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ sources: Source[] } | null>(null);
  const [openSources, setOpenSources] = useState<string | null>(null);
  const [simOpen, setSimOpen] = useState(true);
  const [simProfile, setSimProfile] = useState('visiteur');
  const [simName, setSimName] = useState('');
  const [simHours, setSimHours] = useState<'auto' | 'open' | 'offline'>('auto');
  const [simBrowser, setSimBrowser] = useState('Chrome 131');
  const [simOs, setSimOs] = useState('Windows 11');
  const [simUrl, setSimUrl] = useState('/examen');
  const [simMeta, setSimMeta] = useState<Array<{ key: string; value: string }>>([]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [turns.length, busy]);

  const history: HistoryTurn[] = useMemo(
    () =>
      turns.flatMap((t) => [
        { sender: 'visitor' as const, content: t.question },
        { sender: 'bot' as const, content: t.response.answer ?? t.response.visitorMessage ?? '' }
      ]),
    [turns]
  );

  async function ask(e?: React.FormEvent) {
    e?.preventDefault();
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    setFailure(null);
    const customContextObj: Record<string, string> = {};
    for (const pair of simMeta) {
      const k = pair.key.trim();
      const v = pair.value.trim();
      if (k && v) customContextObj[k] = v;
    }

    try {
      const res = await fetch('/api/admin/agent-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(botId ? { botId } : {}),
          question: q,
          history,
          profileKey: simProfile.trim() || 'visiteur',
          ...(simName.trim() ? { visitorName: simName.trim() } : {}),
          ...(simHours !== 'auto' ? { isOffline: simHours === 'offline' } : {}),
          customContext: customContextObj,
          deviceContext: {
            browser: simBrowser.trim() || 'Chrome 131',
            os: simOs.trim() || 'Windows 11',
            pageUrl: simUrl.trim() || '/examen'
          },
          ...(useDraft && draft ? { draft } : {})
        })
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error ?? `Le test a échoué (HTTP ${res.status}).`);
        // Le moteur a pu interroger la base avant d'échouer (quota, panne du
        // modèle) : afficher les articles retrouvés évite de conclure à tort
        // que la recherche ne fonctionne pas.
        const found: Source[] = Array.isArray(json?.sources) ? json.sources : [];
        setFailure(found.length > 0 ? { sources: found } : null);
        return;
      }
      setTurns((prev) => [
        ...prev,
        { id: `${Date.now()}`, question: q, at: new Date().toISOString(), response: json as TestResponse }
      ]);
      setQuestion('');
    } catch {
      setError('Erreur réseau : le serveur n’a pas répondu. Vérifiez votre connexion puis réessayez.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Configuration effectivement utilisée */}
      <div className="flex flex-col gap-2 rounded-xl border border-mist-300/70 bg-white px-4 py-3 shadow-card sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <Icon name="test" className="mt-0.5 h-4 w-4 shrink-0 text-lagoon-600" />
          <div>
            <p className="text-ui font-semibold text-ink">
              Configuration testée :{' '}
              {useDraft && draft ? (
                <span className="text-sun-700">brouillon non enregistré</span>
              ) : (
                <span className="text-lagoon-700">configuration enregistrée</span>
              )}
            </p>
            <p className="text-2xs text-ink-500">
              {useDraft && draft
                ? 'Les réponses ci-dessous reflètent vos modifications en attente. Elles ne sont pas encore appliquées aux visiteurs.'
                : 'Les réponses ci-dessous reflètent exactement ce que reçoivent vos visiteurs aujourd’hui.'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {draft && (
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-ink-600">
              <input
                type="checkbox"
                checked={useDraft}
                onChange={(e) => setUseDraft(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-lagoon-600"
              />
              Utiliser le brouillon
            </label>
          )}
          <Button size="sm" variant="ghost" onClick={onEdit}>
            <Icon name="edit" className="h-3.5 w-3.5" />
            Modifier la configuration
          </Button>
        </div>
      </div>

      {/* Simulateur de contexte visiteur (profil, données, navigateur, horaires, nouvelle session) */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <button
            type="button"
            onClick={() => setSimOpen((v) => !v)}
            aria-expanded={simOpen}
            className="inline-flex items-center gap-2 text-xs font-semibold text-ink hover:text-lagoon-700"
          >
            <Icon name="chevron-right" className={cn('h-3.5 w-3.5 transition-transform', simOpen && 'rotate-90')} />
            <span>Simulation du visiteur</span>
            <Badge tone="neutral">{simProfile || 'visiteur'}</Badge>
            {simMeta.some((m) => m.key && m.value) && (
              <Badge tone="info">
                {simMeta.filter((m) => m.key && m.value).map((m) => `${m.key}=${m.value}`).join(', ')}
              </Badge>
            )}
          </button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setTurns([]);
              setError(null);
              setFailure(null);
            }}
          >
            <Icon name="refresh" className="h-3.5 w-3.5" />
            Nouvelle session
          </Button>
        </div>

        {simOpen && (
          <div className="space-y-3 border-t border-mist-200 bg-mist-50/70 px-4 py-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-2xs font-semibold text-ink-700">Profil</label>
                <div className="mb-1.5 flex flex-wrap gap-1">
                  {KNOWN_PROFILES.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setSimProfile(p)}
                      className={cn(
                        'rounded-full border px-2 py-0.5 text-[10.5px] font-semibold capitalize transition',
                        simProfile.toLowerCase() === p
                          ? 'border-lagoon-600 bg-lagoon-600 text-white'
                          : 'border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                      )}
                    >
                      {p}
                    </button>
                  ))}
                </div>
                <input
                  className={cn(inputCls, 'h-8 text-xs')}
                  value={simProfile}
                  onChange={(e) => setSimProfile(e.target.value)}
                  placeholder="Profil libre (ex. gestionnaire)"
                />
              </div>

              <div>
                <label className="mb-1 block text-2xs font-semibold text-ink-700">Prénom</label>
                <input
                  className={cn(inputCls, 'h-8 text-xs')}
                  value={simName}
                  onChange={(e) => setSimName(e.target.value)}
                  placeholder="ex. Camille"
                />
                <label className="mb-1 mt-2 block text-2xs font-semibold text-ink-700">Horaires simulés</label>
                <Select
                  value={simHours}
                  onChange={(e) => setSimHours(e.target.value as 'auto' | 'open' | 'offline')}
                  className="h-8 py-1 text-xs"
                >
                  <option value="auto">Réels (selon équipe)</option>
                  <option value="open">Équipe ouverte</option>
                  <option value="offline">Hors horaires</option>
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-2xs font-semibold text-ink-700">Navigateur</label>
                <input
                  className={cn(inputCls, 'h-8 text-xs')}
                  value={simBrowser}
                  onChange={(e) => setSimBrowser(e.target.value)}
                  placeholder="Chrome 131, Safari…"
                />
                <label className="mb-1 mt-2 block text-2xs font-semibold text-ink-700">Système (OS)</label>
                <input
                  className={cn(inputCls, 'h-8 text-xs')}
                  value={simOs}
                  onChange={(e) => setSimOs(e.target.value)}
                  placeholder="Windows 11, macOS…"
                />
              </div>

              <div>
                <label className="mb-1 block text-2xs font-semibold text-ink-700">URL de page</label>
                <input
                  className={cn(inputCls, 'h-8 text-xs')}
                  value={simUrl}
                  onChange={(e) => setSimUrl(e.target.value)}
                  placeholder="/examen"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-2xs font-semibold text-ink-700">Données personnalisées (ex. plateforme = Lille)</span>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setSimMeta((prev) => [...prev, { key: 'plateforme', value: 'Lille' }])}
                >
                  <Icon name="plus" className="h-3 w-3" />
                  Ajouter une donnée
                </Button>
              </div>
              {simMeta.map((pair, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <input
                    className={cn(inputCls, 'h-8 text-xs')}
                    value={pair.key}
                    onChange={(e) => {
                      const next = [...simMeta];
                      next[i] = { ...pair, key: e.target.value };
                      setSimMeta(next);
                    }}
                    placeholder="Clé (ex. plateforme)"
                  />
                  <input
                    className={cn(inputCls, 'h-8 text-xs')}
                    value={pair.value}
                    onChange={(e) => {
                      const next = [...simMeta];
                      next[i] = { ...pair, value: e.target.value };
                      setSimMeta(next);
                    }}
                    placeholder="Valeur (ex. Lille)"
                  />
                  <IconButton
                    label="Retirer"
                    onClick={() => setSimMeta((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    <Icon name="trash" className="h-3.5 w-3.5" />
                  </IconButton>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {error && (
        <Notice kind="error" title="Le test n’a pas abouti">
          {error}
        </Notice>
      )}

      {failure && (
        <Card className="px-4 py-3">
          <p className="text-xs font-semibold text-ink">
            La recherche a bien interrogé la base de connaissances : {failure.sources.length} article
            {failure.sources.length > 1 ? 's' : ''} trouvé{failure.sources.length > 1 ? 's' : ''}.
          </p>
          <p className="mt-0.5 text-2xs text-ink-500">
            Seule la génération de la réponse a échoué. Voici ce que le moteur aurait utilisé :
          </p>
          <ul className="mt-2 space-y-1.5">
            {failure.sources.map((s, i) => (
              <li key={s.id} className="rounded-lg border border-mist-200 bg-mist-50 px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-xs font-semibold text-ink">
                    [{i + 1}] {s.title}
                  </p>
                  <span className="shrink-0 font-mono text-2xs text-ink-500">score {s.score}</span>
                </div>
                <p className="mt-0.5 text-2xs text-ink-500">
                  {s.category || 'Sans catégorie'} · similarité {s.similarity}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Fil de test */}
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-mist-200 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Conversation de test</h2>
            <p className="text-2xs text-ink-500">
              Aucune conversation n’est créée : ce banc de test ne modifie ni la boîte de réception ni les statistiques.
            </p>
          </div>
          {turns.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setTurns([])} disabled={busy}>
              <Icon name="trash" className="h-3.5 w-3.5" />
              Effacer
            </Button>
          )}
        </div>

        <div className="max-h-[52vh] min-h-[220px] space-y-4 overflow-y-auto bg-mist-50 px-4 py-4">
          {turns.length === 0 && !busy && (
            <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center">
              <Icon name="sparkles" className="h-6 w-6 text-mist-500" />
              <p className="mt-2 text-ui font-semibold text-ink">Posez une question comme le ferait un visiteur</p>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-ink-500">
                Exemple : « Quels sont les délais de livraison ? » — vous verrez la réponse, la décision du moteur et
                les articles sur lesquels elle s’appuie.
              </p>
            </div>
          )}

          {turns.map((turn, index) => {
            const r = turn.response;
            const label = DECISION_LABEL[r.decision];
            return (
              <div key={turn.id} className="space-y-2.5">
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-ink-800 px-3.5 py-2 text-ui leading-relaxed text-white">
                    {turn.question}
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-mist-300">
                    <Icon name="agent" className="h-3.5 w-3.5 text-aurora-600" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="rounded-2xl rounded-tl-sm border border-mist-200 bg-white px-3.5 py-2.5">
                      <p className="whitespace-pre-wrap text-ui leading-relaxed text-ink">
                        {r.answer ?? r.visitorMessage ?? '—'}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-mist-100 pt-2 text-2xs text-ink-500">
                        <Badge tone={label.tone}>{label.label}</Badge>
                        {r.used === 'draft' && <Badge tone="warning">brouillon</Badge>}
                        <span>{r.latencyMs} ms</span>
                        <span>{r.model}</span>
                        <span>
                          {r.sources.length} source{r.sources.length > 1 ? 's' : ''}
                        </span>
                        <span>{new Date(turn.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                    </div>

                    {r.decisionTrace && (
                      <div className="mt-1.5 rounded-xl border border-mist-200 bg-white px-3 py-2 text-2xs text-ink-600">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                          <Icon name="info" className="h-3 w-3 text-lagoon-600" />
                          <span>Pourquoi cette réponse ?</span>
                          {r.decisionTrace.rule_name && (
                            <Badge tone="success">
                              {r.decisionTrace.rule_position
                                ? `#${Math.max(1, Math.round(r.decisionTrace.rule_position / 10))} · `
                                : ''}
                              {r.decisionTrace.rule_name}
                            </Badge>
                          )}
                          {r.decisionTrace.workflow_name && (
                            <Badge tone="info">Parcours : {r.decisionTrace.workflow_name}</Badge>
                          )}
                          {!r.decisionTrace.rule_name && !r.decisionTrace.workflow_name && (
                            <Badge tone="neutral">
                              {r.decisionTrace.kind === 'smalltalk'
                                ? 'Conversationnel'
                                : r.decisionTrace.kind === 'escalate'
                                  ? 'Transfert'
                                  : 'Règle par défaut (collections du bot)'}
                            </Badge>
                          )}
                        </div>
                        {r.decisionTrace.matched_conditions && r.decisionTrace.matched_conditions.length > 0 && (
                          <p className="mt-1 text-ink-500">
                            Conditions : {r.decisionTrace.matched_conditions.join(' · ')}
                          </p>
                        )}
                        {r.decisionTrace.escalation_reason && (
                          <p className="mt-1 text-sun-700">
                            Motif d’escalade : {formatEscalationReason(r.decisionTrace.escalation_reason)}
                          </p>
                        )}
                      </div>
                    )}

                    {r.decision === 'escalate' && r.reason && (
                      <p className="mt-1.5 text-2xs leading-relaxed text-ink-500">
                        {formatEscalationReason(r.reason)}
                        {r.availability && (
                          <>
                            {' '}
                            Équipe {r.availability.open ? 'ouverte' : 'fermée'} ·{' '}
                            {r.availability.availableAgents} conseiller
                            {r.availability.availableAgents > 1 ? 's' : ''} disponible
                            {r.availability.availableAgents > 1 ? 's' : ''}.
                          </>
                        )}
                      </p>
                    )}

                    {r.sources.length > 0 && (
                      <div className="mt-1.5">
                        <button
                          onClick={() => setOpenSources(openSources === turn.id ? null : turn.id)}
                          aria-expanded={openSources === turn.id}
                          className="inline-flex items-center gap-1 rounded-lg text-xs font-semibold text-lagoon-700 transition-colors hover:underline"
                        >
                          <Icon
                            name="chevron-right"
                            className={cn('h-3.5 w-3.5 transition-transform', openSources === turn.id && 'rotate-90')}
                          />
                          Voir les sources utilisées
                        </button>

                        {openSources === turn.id && (
                          <ul className="mt-1.5 space-y-1.5">
                            {r.sources.map((s, i) => (
                              <li key={s.id} className="rounded-lg border border-mist-200 bg-white px-2.5 py-2">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="truncate text-xs font-semibold text-ink">
                                    [{i + 1}] {s.title}
                                  </p>
                                  <span className="shrink-0 font-mono text-2xs text-ink-500">score {s.score}</span>
                                </div>
                                <p className="mt-0.5 text-2xs text-ink-500">
                                  {s.category || 'Sans catégorie'} · similarité {s.similarity}
                                </p>
                                <p className="mt-1 line-clamp-2 text-2xs leading-relaxed text-ink-500">{s.excerpt}…</p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {index === turns.length - 1 && r.error && (
                      <p className="mt-1.5 text-2xs text-coral-600">{r.error}</p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {busy && (
            <div className="flex items-center gap-2.5 text-xs text-ink-500">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white ring-1 ring-mist-300">
                <Spinner className="h-3 w-3 text-aurora-600" />
              </span>
              Recherche dans la base de connaissances puis génération de la réponse…
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form onSubmit={ask} className="border-t border-mist-200 bg-white px-4 py-3">
          <div className="flex items-end gap-2">
            <Textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  ask();
                }
              }}
              rows={2}
              maxLength={500}
              placeholder="Posez votre question… (Entrée pour envoyer, Maj+Entrée pour un retour à la ligne)"
              className="min-h-[52px] resize-none"
              disabled={busy}
              aria-label="Question de test"
            />
            <Button type="submit" variant="primary" disabled={!question.trim() || busy} loading={busy} className="h-[52px] px-4">
              Tester
            </Button>
          </div>
          <p className="mt-1.5 text-2xs text-ink-500">
            {question.length}/500 · Le test consomme deux appels IA (recherche + génération).
          </p>
        </form>
      </Card>
    </div>
  );
}
