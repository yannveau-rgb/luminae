'use client';

/**
 * Vue d'ensemble : cockpit de pilotage du support.
 *
 * Chaque chiffre vient de `/api/admin/stats/cockpit`, dont les formules sont
 * dans `@/lib/support-metrics` (testées). Aucune valeur n'est simulée : sans
 * donnée, on affiche « — » et on dit pourquoi, plutôt que de laisser croire à
 * un état sain. Chaque moyenne est accompagnée de son effectif.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Badge, Button, Card, InfoHint, Notice, Skeleton, Tabs, type BadgeTone } from '@/components/ui';
import { Icon, type IconName } from '@/components/icons';
import { ActivityChart, RingGauge, SERIES, Sparkline } from '@/components/charts';
import { AnalyticsScopeBar, type AnalyticsBrandOption } from './analytics-scope-bar';
import { cn } from '@/lib/utils';
import type {
  AgentPerformance,
  AverageWithN,
  BotVotes,
  Comparison,
  CsatSummary,
  DayPoint,
  WorkflowExecutionSummary
} from '@/lib/support-metrics';

/* ── Données ───────────────────────────────────────────────────────────────── */

interface Cockpit {
  level?: 'global' | 'brand' | 'bot';
  scope?: { brandId: string | null; botId: string | null };
  range: { days: number; from: string; to: string };
  now: { waiting: number; assigned: number; botActive: number; botActiveHours: number };
  volumes: { incoming: Comparison; resolved: Comparison; escalated: Comparison; workflows?: Comparison };
  delays: {
    firstResponse: { current: AverageWithN; previous: AverageWithN; unanswered: number };
    resolution: { current: AverageWithN; previous: AverageWithN };
  };
  bot: {
    withoutHuman: { count: number; total: number; rate: number | null };
    withoutHumanPrevious: { count: number; total: number; rate: number | null };
    votes: BotVotes;
  };
  csat: { current: CsatSummary; previous: CsatSummary };
  workflows?: WorkflowExecutionSummary;
  agents: AgentPerformance[];
  daily: DayPoint[];
  breakdown?: Array<{
    id: string;
    kind: 'brand' | 'bot';
    name: string;
    color?: string;
    conversations: number;
    resolved: number;
    escalated: number;
    resolutionRate: number | null;
    workflowTriggers: number;
  }>;
}

type Severity = 'critical' | 'warning' | 'info';

interface ActionItem {
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  cta: string;
  tab: string;
}

interface HealthCheck {
  id: string;
  name: string;
  category: string;
  status: 'healthy' | 'degraded' | 'down' | 'warning';
  latencyMs: number;
  message: string;
}

interface Side {
  articles: { total: number; unindexed: number } | null;
  team: { id: string }[] | null;
  companyName: string | null | undefined;
}

const PERIODS = [
  { key: '7', label: '7 jours' },
  { key: '30', label: '30 jours' },
  { key: '90', label: '90 jours' }
] as const;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/* ── Mise en forme ─────────────────────────────────────────────────────────── */

export function formatDuration(ms: number | null) {
  if (ms === null) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} h ${String(min % 60).padStart(2, '0')}` : `${h} h`;
  return `${Math.round(h / 24)} j`;
}

/** Message de sonde lisible : on coupe le JSON brut renvoyé par certaines API
 *  (l'erreur Mistral entière s'affichait, et faisait déborder la page). */
export function humanizeProbe(message: string) {
  if (/429|rate.?limit/i.test(message)) return 'Limite de requêtes atteinte — réessayez plus tard.';
  const cut = message.indexOf('{');
  return (cut > 0 ? message.slice(0, cut) : message).replace(/[\s:·-]+$/, '').trim() || message;
}

const HEALTH_LABEL: Record<HealthCheck['status'], { label: string; tone: BadgeTone }> = {
  healthy: { label: 'Opérationnel', tone: 'success' },
  degraded: { label: 'Dégradé', tone: 'warning' },
  warning: { label: 'À vérifier', tone: 'warning' },
  down: { label: 'Indisponible', tone: 'danger' }
};

const CHECK_ICON: Record<string, IconName> = {
  supabase_db: 'overview',
  mistral_ai: 'agent',
  supabase_storage: 'knowledge',
  security_origins: 'shield'
};

/* ── Panneau ───────────────────────────────────────────────────────────────── */

interface IncidentConfig {
  enabled: boolean;
  title: string;
  message: string;
  severity: 'warning' | 'critical';
  pause_new_messages: boolean;
}

const DEFAULT_INCIDENT: IncidentConfig = {
  enabled: false,
  title: 'Incident technique en cours',
  message: 'Nous rencontrons actuellement une perturbation. Nos équipes travaillent au rétablissement du service. Merci de votre patience.',
  severity: 'warning',
  pause_new_messages: false
};

export function OverviewPanel({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [days, setDays] = useState<'7' | '30' | '90'>('30');
  const [brands, setBrands] = useState<AnalyticsBrandOption[]>([]);
  const [brandId, setBrandId] = useState<string | null>(() => searchParams?.get('brandId') || null);
  const [botId, setBotId] = useState<string | null>(() => searchParams?.get('botId') || null);
  const [cockpit, setCockpit] = useState<Cockpit | null>(null);
  const [cockpitError, setCockpitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [side, setSide] = useState<Side>({ articles: null, team: null, companyName: undefined });
  const [health, setHealth] = useState<{ overallStatus: 'healthy' | 'degraded' | 'down'; checks: HealthCheck[] } | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [incident, setIncident] = useState<IncidentConfig>(DEFAULT_INCIDENT);
  const [incidentOpen, setIncidentOpen] = useState(false);
  const [incidentBusy, setIncidentBusy] = useState(false);
  const [incidentStatus, setIncidentStatus] = useState<string | null>(null);

  const loadCockpit = useCallback(async (d: string, bId: string | null, btId: string | null) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ days: d });
      if (btId) qs.set('botId', btId);
      else if (bId) qs.set('brandId', bId);
      setCockpit(await getJson<Cockpit>(`/api/admin/stats/cockpit?${qs.toString()}`));
      setCockpitError(null);
    } catch {
      setCockpitError('Les indicateurs n’ont pas pu être calculés.');
    } finally {
      setLoading(false);
      setCheckedAt(new Date());
    }
  }, []);

  const loadSide = useCallback(async () => {
    const [articles, team, settings, brRes] = await Promise.allSettled([
      getJson<{ articles: Array<{ indexed: boolean }> }>('/api/admin/articles'),
      getJson<{ agents: { id: string }[] }>('/api/admin/agents'),
      getJson<{ settings: { company_name?: string | null } }>('/api/admin/bot-settings'),
      getJson<{ brands: AnalyticsBrandOption[] }>('/api/admin/brands')
    ]);
    if (brRes.status === 'fulfilled') {
      setBrands(
        (brRes.value.brands ?? []).map((b) => ({
          id: b.id,
          name: b.name,
          primary_color: b.primary_color || '#0B7A6E',
          bots: b.bots ?? []
        }))
      );
    }
    setSide({
      articles:
        articles.status === 'fulfilled'
          ? {
              total: articles.value.articles.length,
              unindexed: articles.value.articles.filter((a) => !a.indexed).length
            }
          : null,
      team: team.status === 'fulfilled' ? team.value.agents : null,
      companyName: settings.status === 'fulfilled' ? (settings.value.settings?.company_name ?? '') : undefined
    });
  }, []);

  const loadHealth = useCallback(async () => {
    setHealthBusy(true);
    try {
      setHealth(await getJson<NonNullable<typeof health>>('/api/admin/diagnostics'));
      setHealthError(null);
    } catch {
      setHealth(null);
      setHealthError('Le diagnostic n’a pas pu être exécuté.');
    } finally {
      setHealthBusy(false);
    }
  }, []);

  useEffect(() => {
    loadCockpit(days, brandId, botId);
  }, [days, brandId, botId, loadCockpit]);

  const activeIncidentBotId = botId ?? (brandId ? brands.find((b) => b.id === brandId)?.bots[0]?.id : undefined);

  const loadIncident = useCallback(async () => {
    try {
      const qs = activeIncidentBotId ? `&botId=${encodeURIComponent(activeIncidentBotId)}` : '';
      const data = await getJson<{ incident?: IncidentConfig | null }>(`/api/admin/advanced-settings?section=incident${qs}`);
      if (data.incident) {
        setIncident({ ...DEFAULT_INCIDENT, ...data.incident });
      } else {
        setIncident(DEFAULT_INCIDENT);
      }
    } catch {}
  }, [activeIncidentBotId]);

  async function saveIncident(next: IncidentConfig) {
    setIncidentBusy(true);
    setIncidentStatus(null);
    try {
      const res = await fetch('/api/admin/advanced-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          section: 'incident',
          ...(activeIncidentBotId ? { botId: activeIncidentBotId } : {}),
          data: next
        })
      });
      if (res.ok) {
        setIncident(next);
        setIncidentStatus(next.enabled ? 'Bandeau incident activé sur le widget.' : 'Mode incident désactivé.');
      } else {
        setIncidentStatus('Impossible d’enregistrer le mode incident.');
      }
    } catch {
      setIncidentStatus('Erreur réseau lors de la mise à jour.');
    } finally {
      setIncidentBusy(false);
    }
  }

  useEffect(() => {
    loadSide();
    loadHealth();
    loadIncident();
  }, [loadSide, loadHealth, loadIncident]);

  function refresh() {
    loadCockpit(days, brandId, botId);
    loadSide();
    loadHealth();
  }

  /** Actions réellement justifiées par les données chargées. */
  const actions = useMemo(() => {
    const list: ActionItem[] = [];
    const waiting = cockpit?.now.waiting ?? 0;
    if (waiting > 0) {
      list.push({
        id: 'waiting',
        severity: 'critical',
        title: `${waiting} conversation${waiting > 1 ? 's' : ''} en attente d’un conseiller`,
        detail: 'Ces visiteurs ont demandé un humain et n’ont pas encore reçu de réponse.',
        cta: 'Répondre',
        tab: 'inbox'
      });
    }
    if (health && health.overallStatus !== 'healthy') {
      const broken = health.checks.filter((c) => c.status === 'down' || c.status === 'degraded');
      if (broken.length > 0) {
        list.push({
          id: 'health',
          severity: broken.some((c) => c.status === 'down') ? 'critical' : 'warning',
          title: `${broken.length} composant${broken.length > 1 ? 's' : ''} à vérifier`,
          detail: broken.map((c) => c.name).join(' · '),
          cta: 'Diagnostic',
          tab: 'health'
        });
      }
    }
    if (side.articles && side.articles.total === 0) {
      list.push({
        id: 'no-kb',
        severity: 'critical',
        title: 'Aucune connaissance disponible',
        detail: 'Sans article, l’agent ne répond à aucune question et transfère toutes les demandes.',
        cta: 'Ajouter',
        tab: 'kb'
      });
    } else if (side.articles && side.articles.unindexed > 0) {
      const n = side.articles.unindexed;
      list.push({
        id: 'unindexed',
        severity: 'warning',
        title: `${n} article${n > 1 ? 's' : ''} non indexé${n > 1 ? 's' : ''}`,
        detail: 'L’agent ne peut pas s’appuyer sur ces articles tant que l’indexation n’a pas réussi.',
        cta: 'Ouvrir',
        tab: 'kb'
      });
    }
    if (side.companyName === '') {
      list.push({
        id: 'identity',
        severity: 'info',
        title: 'Identité de l’entreprise non renseignée',
        detail: 'Le nom et l’activité aident l’agent à adopter le bon ton.',
        cta: 'Configurer',
        tab: 'bot'
      });
    }
    if (side.team && side.team.length <= 1) {
      list.push({
        id: 'team',
        severity: 'info',
        title: 'Aucun autre conseiller enregistré',
        detail: 'Sans second conseiller, les demandes d’humain restent en file d’attente.',
        cta: 'Équipe',
        tab: 'team'
      });
    }
    return list;
  }, [cockpit, health, side]);

  const c = cockpit;
  const periodLabel = `${days} derniers jours, aujourd’hui compris`;

  return (
    <div className="space-y-5">
      {/* Barre de pilotage : lecture 3 niveaux + période + actualisation */}
      <AnalyticsScopeBar
        brands={brands}
        brandId={brandId}
        botId={botId}
        onChange={({ brandId: nextB, botId: nextBt }) => {
          setBrandId(nextB);
          setBotId(nextBt);
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          tabs={PERIODS.map((p) => ({ key: p.key, label: p.label }))}
          value={days}
          onChange={(k) => setDays(k)}
        />
        <div className="flex items-center gap-2">
          {checkedAt && (
            <span className="hidden text-2xs text-ink-500 sm:inline">
              Mis à jour à {checkedAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          <Button size="sm" variant="secondary" onClick={refresh} loading={loading || healthBusy}>
            {!(loading || healthBusy) && <Icon name="refresh" className="h-3.5 w-3.5" />}
            Actualiser
          </Button>
        </div>
      </div>

      {cockpitError && (
        <Notice kind="error" title="Indicateurs indisponibles" action={<Button size="sm" onClick={() => loadCockpit(days, brandId, botId)}>Réessayer</Button>}>
          {cockpitError}
        </Notice>
      )}

      {/* Mode Incident — bandeau d'urgence 1 clic sur le widget public */}
      <Card className={cn('p-4', incident.enabled && 'border-coral-300 bg-coral-50')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                incident.enabled ? 'bg-coral-100 text-coral-600' : 'bg-mist-100 text-ink-600'
              )}
            >
              <Icon name="alert" className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-ink">Mode Incident (bandeau widget)</p>
                <Badge tone={incident.enabled ? 'danger' : 'neutral'}>
                  {incident.enabled ? 'Actif' : 'Inactif'}
                </Badge>
              </div>
              <p className="text-xs text-ink-500">
                Affiche une annonce en haut du chat pour désamorcer les afflux massifs lors d’une panne.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setIncidentOpen((v) => !v)}
            >
              {incidentOpen ? 'Masquer' : 'Configurer'}
            </Button>
            <Button
              size="sm"
              variant={incident.enabled ? 'secondary' : 'primary'}
              loading={incidentBusy}
              onClick={() => saveIncident({ ...incident, enabled: !incident.enabled })}
            >
              {incident.enabled ? 'Désactiver' : 'Activer le bandeau'}
            </Button>
          </div>
        </div>

        {incidentStatus && (
          <p className="mt-2 text-xs font-medium text-ink-600">{incidentStatus}</p>
        )}

        {incidentOpen && (
          <div className="mt-4 space-y-3 border-t border-mist-200 pt-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-2xs font-semibold uppercase tracking-wide text-ink-500">Titre du bandeau</span>
                <input
                  type="text"
                  maxLength={120}
                  value={incident.title}
                  onChange={(e) => setIncident({ ...incident, title: e.target.value })}
                  className="w-full rounded-lg border border-mist-300 bg-white px-3 py-1.5 text-xs text-ink outline-none focus:border-lagoon-500"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-2xs font-semibold uppercase tracking-wide text-ink-500">Gravité</span>
                <select
                  value={incident.severity}
                  onChange={(e) => setIncident({ ...incident, severity: e.target.value === 'critical' ? 'critical' : 'warning' })}
                  className="w-full rounded-lg border border-mist-300 bg-white px-3 py-1.5 text-xs text-ink outline-none focus:border-lagoon-500"
                >
                  <option value="warning">Avertissement (jaune)</option>
                  <option value="critical">Critique (rouge)</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-2xs font-semibold uppercase tracking-wide text-ink-500">Message affiché aux visiteurs</span>
              <textarea
                rows={2}
                maxLength={400}
                value={incident.message}
                onChange={(e) => setIncident({ ...incident, message: e.target.value })}
                className="w-full rounded-lg border border-mist-300 bg-white px-3 py-1.5 text-xs text-ink outline-none focus:border-lagoon-500"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-700">
                <input
                  type="checkbox"
                  checked={incident.pause_new_messages}
                  onChange={(e) => setIncident({ ...incident, pause_new_messages: e.target.checked })}
                  className="rounded border-mist-300 text-lagoon-600"
                />
                <span>Mettre en pause l’envoi de nouveaux messages (évite de saturer l’IA et l’Inbox)</span>
              </label>
              <Button size="sm" loading={incidentBusy} onClick={() => saveIncident(incident)}>
                Enregistrer
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* 1. Maintenant — l'état en direct, indépendant de la période */}
      <section aria-labelledby="now-title">
        <h2 id="now-title" className="mb-2 flex items-center gap-2 text-2xs font-semibold uppercase tracking-[0.1em] text-ink-500">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lagoon-400 opacity-60 motion-reduce:hidden" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-lagoon-500" />
          </span>
          En ce moment
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <NowTile
            icon="alert"
            label="En attente d’un conseiller"
            value={c?.now.waiting}
            loading={loading && !c}
            urgent={(c?.now.waiting ?? 0) > 0}
            onClick={() => router.push('/inbox')}
          />
          <NowTile
            icon="team"
            label="En cours avec un conseiller"
            value={c?.now.assigned}
            loading={loading && !c}
            onClick={() => router.push('/inbox')}
          />
          <NowTile
            icon="agent"
            label={`Avec le bot (actives < ${c?.now.botActiveHours ?? 24} h)`}
            value={c?.now.botActive}
            loading={loading && !c}
            onClick={() => router.push('/inbox')}
          />
        </div>
      </section>

      {/* 2. Indicateurs de la période */}
      <section aria-label={`Indicateurs — ${periodLabel}`} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Conversations entrantes"
          value={c ? c.volumes.incoming.current.toLocaleString('fr-FR') : null}
          loading={loading && !c}
          delta={c ? <CountDelta cmp={c.volumes.incoming} direction="neutral" /> : null}
          spark={c?.daily.map((d) => d.incoming)}
        />
        <KpiCard
          label="Résolues"
          value={c ? c.volumes.resolved.current.toLocaleString('fr-FR') : null}
          loading={loading && !c}
          delta={c ? <CountDelta cmp={c.volumes.resolved} direction="up" /> : null}
          spark={c?.daily.map((d) => d.resolved)}
        />
        <KpiCard
          label="1re réponse humaine"
          hint="Moyenne, de la demande de conseiller à sa première réponse"
          value={c ? formatDuration(c.delays.firstResponse.current.averageMs) : null}
          loading={loading && !c}
          delta={c ? <DurationDelta cur={c.delays.firstResponse.current} prev={c.delays.firstResponse.previous} /> : null}
          footer={
            c ? (
              <FirstResponseFooter answered={c.delays.firstResponse.current.n} unanswered={c.delays.firstResponse.unanswered} />
            ) : null
          }
        />
        <KpiCard
          label="Délai de résolution"
          hint="Moyenne, de l’ouverture de la conversation à sa résolution"
          value={c ? formatDuration(c.delays.resolution.current.averageMs) : null}
          loading={loading && !c}
          delta={c ? <DurationDelta cur={c.delays.resolution.current} prev={c.delays.resolution.previous} /> : null}
          footer={
            c ? (
              <span className="text-ink-500">
                {c.delays.resolution.current.n === 0
                  ? 'Aucune résolution sur la période'
                  : `Sur ${c.delays.resolution.current.n} résolution${c.delays.resolution.current.n > 1 ? 's' : ''}`}
              </span>
            ) : null
          }
        />
      </section>

      {/* 3. Activité + bot */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="p-4 sm:p-5">
          <CardTitle title="Activité" subtitle={`Par jour, ${periodLabel}`} />
          <div className="mt-4">
            {c ? (
              <ActivityChart
                caption={`Conversations entrantes et résolues par jour, ${periodLabel}`}
                data={c.daily.map((d) => ({ date: d.date, incoming: d.incoming, resolved: d.resolved }))}
                series={[
                  { key: 'incoming', label: 'Entrantes', color: SERIES.primary, area: true },
                  { key: 'resolved', label: 'Résolues', color: SERIES.secondary }
                ]}
              />
            ) : (
              <Skeleton className="h-[260px] w-full" />
            )}
          </div>
        </Card>

        <Card className="flex flex-col p-4 sm:p-5">
          <CardTitle title="Agent IA" subtitle={periodLabel} />
          {c ? (
            <>
              <div className="mt-4 flex items-center gap-4">
                <RingGauge value={c.bot.withoutHuman.rate} label="Conversations menées par le bot seul" />
                <div className="min-w-0 text-xs text-ink-600">
                  <p className="text-ui font-medium text-ink">Menées par le bot seul</p>
                  <p className="text-2xs text-ink-500">Ni escalade, ni conseiller</p>
                  <p className="mt-1">
                    {c.bot.withoutHuman.total > 0
                      ? `${c.bot.withoutHuman.count} sur ${c.bot.withoutHuman.total} conversations`
                      : 'Aucune conversation sur la période'}
                  </p>
                </div>
              </div>
              <p className="mt-3 rounded-lg bg-mist-50 px-3 py-2 text-2xs text-ink-500">
                Abandons compris : ce n’est pas un taux de résolution.
              </p>
              <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-mist-200 pt-4 text-xs">
                <div>
                  <dt className="text-ink-500">Escalades</dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                    {c.volumes.escalated.current}
                    <CountDelta cmp={c.volumes.escalated} direction="down" compact />
                  </dd>
                </div>
                <div>
                  <dt className="text-ink-500">Votes sur ses réponses</dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                    {c.bot.votes.up + c.bot.votes.down > 0 ? (
                      <span>
                        {c.bot.votes.positiveRate} %{' '}
                        <span className="text-2xs font-normal text-ink-500">
                          positifs ({c.bot.votes.up}/{c.bot.votes.up + c.bot.votes.down})
                        </span>
                      </span>
                    ) : (
                      <span className="text-2xs font-normal text-ink-500">Aucun vote</span>
                    )}
                  </dd>
                </div>
                {c.workflows && (
                  <div className="col-span-2 flex items-center justify-between border-t border-mist-200 pt-2.5">
                    <dt className="text-ink-500">Workflows déclenchés</dt>
                    <dd className="font-semibold tabular-nums text-ink">
                      {c.workflows.total}
                      {c.volumes.workflows && <CountDelta cmp={c.volumes.workflows} direction="neutral" compact />}
                    </dd>
                  </div>
                )}
              </dl>
            </>
          ) : (
            <Skeleton className="mt-4 h-40 w-full" />
          )}
        </Card>
      </div>

      {/* 3bis. Ventilation cliquable par marque ou par assistant */}
      {c && c.breakdown && c.breakdown.length > 0 && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-mist-200 px-4 py-3 sm:px-5">
            <CardTitle
              title={c.level === 'brand' ? 'Détail par assistant' : 'Activité consolidée par marque'}
              subtitle="Cliquez sur une ligne pour isoler les indicateurs à ce niveau"
            />
            <button
              type="button"
              onClick={() => onNavigate('stats')}
              className="text-xs font-semibold text-lagoon-700 hover:underline"
            >
              Statistiques détaillées →
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="bg-mist-50/70 text-2xs uppercase tracking-[0.06em] text-ink-500">
                  <th className="px-4 py-2 font-medium sm:px-5">{c.level === 'brand' ? 'Assistant' : 'Marque'}</th>
                  <th className="px-3 py-2 text-right font-medium">Conversations</th>
                  <th className="px-3 py-2 text-right font-medium">Résolues</th>
                  <th className="px-3 py-2 text-right font-medium">Escaladées</th>
                  <th className="px-4 py-2 text-right font-medium sm:px-5">Workflows</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist-200/70">
                {c.breakdown.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => {
                      if (row.kind === 'brand') {
                        setBrandId(row.id);
                        setBotId(null);
                      } else {
                        setBotId(row.id);
                      }
                    }}
                    className="cursor-pointer transition-colors hover:bg-mist-50"
                  >
                    <td className="px-4 py-2.5 sm:px-5">
                      <span className="flex items-center gap-2 font-medium text-ink">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: row.color || '#0B7A6E' }}
                        />
                        <span>{row.name}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-ink">{row.conversations}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-lagoon-700">
                      {row.resolved}
                      {row.resolutionRate !== null && (
                        <span className="ml-1 text-2xs text-ink-500">({row.resolutionRate} %)</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">{row.escalated}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-ink-700 sm:px-5">{row.workflowTriggers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 4. Conseillers + satisfaction */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="px-4 pt-4 sm:px-5 sm:pt-5">
            <CardTitle title="Conseillers" subtitle={periodLabel} />
          </div>
          {c ? (
            c.agents.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-ink-500">Aucun conseiller enregistré.</p>
            ) : (
              <AgentsTable agents={c.agents} />
            )
          ) : (
            <div className="p-5">
              <Skeleton className="h-24 w-full" />
            </div>
          )}
        </Card>

        <Card className="flex flex-col p-4 sm:p-5">
          <CardTitle title="Satisfaction" subtitle="Notes données par les visiteurs (CSAT)" />
          {c ? (
            c.csat.current.count > 0 ? (
              <div className="mt-4 flex items-center gap-4">
                <RingGauge value={c.csat.current.satisfiedRate} label="Visiteurs satisfaits" color={SERIES.primary} />
                <div className="text-xs text-ink-600">
                  <p className="font-display text-metric font-semibold tabular-nums text-ink">
                    {c.csat.current.average?.toLocaleString('fr-FR')}
                    <span className="text-sm font-medium text-ink-500"> / 5</span>
                  </p>
                  <p className="mt-1">
                    {c.csat.current.count} note{c.csat.current.count > 1 ? 's' : ''} · notes 4 et 5 au centre
                  </p>
                  {c.csat.previous.average !== null && (
                    <p className="mt-0.5 text-ink-500">
                      Période précédente : {c.csat.previous.average.toLocaleString('fr-FR')} / 5
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl bg-mist-50 px-4 py-6 text-center">
                <Icon name="star" className="h-5 w-5 text-ink-400" />
                <p className="mt-2 text-ui font-medium text-ink">Aucune note sur la période</p>
                <p className="mt-1 text-2xs text-ink-500">
                  Les visiteurs notent l’échange à la fin d’une conversation avec un conseiller.
                </p>
              </div>
            )
          ) : (
            <Skeleton className="mt-4 h-32 w-full" />
          )}
        </Card>
      </div>

      {/* 5. À faire + état des composants */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="border-b border-mist-200 px-4 py-3 sm:px-5">
            <CardTitle title="À faire maintenant" subtitle="Actions justifiées par l’état actuel de votre espace" />
          </div>
          {actions.length === 0 ? (
            <div className="flex items-center gap-3 px-5 py-6">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-lagoon-50 text-lagoon-600">
                <Icon name="check" />
              </span>
              <div>
                <p className="text-ui font-medium text-ink">Rien ne bloque le support</p>
                <p className="text-2xs text-ink-500">Aucune attente ni erreur détectée sur les composants surveillés.</p>
              </div>
            </div>
          ) : (
            <ul className="divide-y divide-mist-200/80">
              {actions.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => (a.tab === 'inbox' ? router.push('/inbox') : onNavigate(a.tab))}
                    className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-mist-50 sm:px-5"
                  >
                    <SeverityDot severity={a.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-ui font-medium text-ink">{a.title}</span>
                      <span className="mt-0.5 block text-2xs text-ink-500">{a.detail}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-0.5 text-xs font-medium text-lagoon-600">
                      <span className="hidden sm:inline">{a.cta}</span>
                      <Icon name="chevron-right" className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-mist-200 px-4 py-3 sm:px-5">
            <CardTitle title="État des composants" subtitle="Sondes réelles, exécutées à la demande" />
            {health && (
              <Badge
                tone={health.overallStatus === 'healthy' ? 'success' : health.overallStatus === 'degraded' ? 'warning' : 'danger'}
                dot
              >
                {health.overallStatus === 'healthy' ? 'Sain' : health.overallStatus === 'degraded' ? 'Dégradé' : 'Incident'}
              </Badge>
            )}
          </div>
          {healthBusy && !health ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : healthError ? (
            <div className="p-4">
              <Notice kind="error" title="Diagnostic impossible">
                {healthError}
              </Notice>
            </div>
          ) : health ? (
            <ul className="divide-y divide-mist-200/80">
              {health.checks.map((check) => (
                <li key={check.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                  <Icon name={CHECK_ICON[check.id] ?? 'health'} className="h-4 w-4 shrink-0 text-ink-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink">{check.name}</p>
                    <p className="truncate text-2xs text-ink-500" title={check.message}>
                      {check.latencyMs > 0 ? `${check.latencyMs} ms · ` : ''}
                      {humanizeProbe(check.message)}
                    </p>
                  </div>
                  <Badge tone={HEALTH_LABEL[check.status].tone}>{HEALTH_LABEL[check.status].label}</Badge>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>

      {/* 6. Raccourcis */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { tab: 'bot', icon: 'agent' as IconName, label: 'Configurer l’agent', sub: 'Identité, ton, règles' },
          { tab: 'agent-test', icon: 'test' as IconName, label: 'Tester une question', sub: 'Avec le vrai moteur IA' },
          { tab: 'kb', icon: 'knowledge' as IconName, label: 'Ajouter une connaissance', sub: 'Article, import, URL' },
          { tab: 'install', icon: 'code' as IconName, label: 'Installer le widget', sub: 'Script et vérification' }
        ].map((s) => (
          <button
            key={s.tab}
            type="button"
            onClick={() => onNavigate(s.tab)}
            className="group flex flex-col items-start gap-2 rounded-xl border border-mist-300/70 bg-white p-4 text-left shadow-card transition duration-200 ease-out-soft hover:-translate-y-0.5 hover:border-lagoon-200 hover:shadow-card-hover"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-600 transition-colors group-hover:bg-lagoon-100">
              <Icon name={s.icon} />
            </span>
            <span>
              <span className="block text-xs font-semibold text-ink">{s.label}</span>
              <span className="block text-2xs text-ink-500">{s.sub}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ── Sous-composants ───────────────────────────────────────────────────────── */

function CardTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="min-w-0">
      <h2 className="text-sm font-semibold tracking-tight text-ink">{title}</h2>
      {subtitle && <p className="mt-0.5 text-2xs text-ink-500">{subtitle}</p>}
    </div>
  );
}

function NowTile({
  icon,
  label,
  value,
  loading,
  urgent,
  onClick
}: {
  icon: IconName;
  label: string;
  value: number | undefined;
  loading: boolean;
  urgent?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group flex items-center gap-3 rounded-xl border bg-white px-4 py-3 text-left shadow-card transition duration-200 ease-out-soft hover:-translate-y-0.5 hover:shadow-card-hover',
        urgent ? 'border-sun-300/80' : 'border-mist-300/70'
      )}
    >
      <span
        className={cn(
          'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
          urgent ? 'bg-sun-50 text-sun-600' : 'bg-mist-100 text-ink-500'
        )}
      >
        <Icon name={icon} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs text-ink-500">{label}</span>
        {loading ? (
          <Skeleton className="mt-1 h-6 w-10" />
        ) : (
          <span className={cn('block font-display text-title font-semibold tabular-nums', urgent ? 'text-sun-600' : 'text-ink')}>
            {value ?? '—'}
          </span>
        )}
      </span>
      <Icon name="chevron-right" className="h-4 w-4 shrink-0 text-ink-400 transition-transform group-hover:translate-x-0.5" />
    </button>
  );
}

function KpiCard({
  label,
  hint,
  value,
  loading,
  delta,
  spark,
  footer
}: {
  label: string;
  hint?: string;
  value: string | null;
  loading: boolean;
  delta: React.ReactNode;
  spark?: number[];
  footer?: React.ReactNode;
}) {
  return (
    <Card className="flex flex-col p-4">
      {/* InfoHint et non `title` : la définition doit rester lisible au toucher et au clavier. */}
      <p className="flex items-center gap-1 text-xs font-medium text-ink-500">
        {label}
        {hint && <InfoHint text={hint} label={`Définition : ${label}`} />}
      </p>
      {loading ? (
        <Skeleton className="mt-2 h-8 w-20" />
      ) : (
        <p className="mt-1.5 font-display text-metric font-semibold tabular-nums text-ink">{value ?? '—'}</p>
      )}
      <div className="mt-1 min-h-[16px] text-2xs">{!loading && delta}</div>
      {spark && spark.length > 1 ? (
        <Sparkline values={spark} className="mt-auto pt-3" />
      ) : footer ? (
        <p className="mt-auto pt-3 text-2xs">{footer}</p>
      ) : null}
    </Card>
  );
}

/** Effectif du délai de 1re réponse ET escalades jamais répondues : le délai
 *  moyen ne porte que sur les escalades répondues et pourrait sinon s'améliorer
 *  en laissant les cas difficiles sans réponse. */
function FirstResponseFooter({ answered, unanswered }: { answered: number; unanswered: number }) {
  return (
    <span className="text-ink-500">
      {answered === 0 ? 'Aucune escalade répondue' : `Sur ${answered} escalade${answered > 1 ? 's' : ''} répondue${answered > 1 ? 's' : ''}`}
      {unanswered > 0 && (
        <span className="font-medium text-coral-600">
          {' · '}
          {unanswered} sans réponse
        </span>
      )}
    </span>
  );
}

/** Écart de volume. `direction` dit quel sens est favorable (couleur + texte). */
function CountDelta({
  cmp,
  direction,
  compact
}: {
  cmp: Comparison;
  direction: 'up' | 'down' | 'neutral';
  compact?: boolean;
}) {
  if (!cmp.comparable) {
    // La période précédente existe mais valait 0 : pas de pourcentage possible.
    return compact ? null : <span className="text-ink-500">0 sur la période précédente</span>;
  }
  if (cmp.diff === 0) {
    return <span className={cn('text-ink-500', compact && 'ml-1.5 text-2xs font-normal')}>stable</span>;
  }
  const good = direction === 'neutral' ? null : direction === 'up' ? cmp.diff > 0 : cmp.diff < 0;
  const text =
    cmp.percent !== null
      ? `${cmp.percent > 0 ? '+' : ''}${cmp.percent} %`
      : `${cmp.diff > 0 ? '+' : ''}${cmp.diff}`;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 font-medium',
        compact && 'ml-1.5 text-2xs',
        good === null ? 'text-ink-600' : good ? 'text-lagoon-700' : 'text-coral-600'
      )}
    >
      <Icon name={cmp.diff > 0 ? 'trend-up' : 'trend-down'} className="h-3.5 w-3.5" />
      {text}
      {!compact && <span className="font-normal text-ink-500"> vs {cmp.previous}</span>}
    </span>
  );
}

/** Écart de délai : plus court = mieux. */
function DurationDelta({ cur, prev }: { cur: AverageWithN; prev: AverageWithN }) {
  if (cur.averageMs === null) return <span className="text-ink-500">Pas de mesure sur la période</span>;
  if (prev.averageMs === null) return <span className="text-ink-500">Pas de période précédente comparable</span>;
  const diff = cur.averageMs - prev.averageMs;
  if (Math.abs(diff) < 1000) return <span className="text-ink-500">stable</span>;
  const better = diff < 0;
  return (
    <span className={cn('inline-flex items-center gap-0.5 font-medium', better ? 'text-lagoon-700' : 'text-coral-600')}>
      <Icon name={better ? 'trend-down' : 'trend-up'} className="h-3.5 w-3.5" />
      {better ? '−' : '+'}
      {formatDuration(Math.abs(diff))}
      <span className="font-normal text-ink-500"> vs {formatDuration(prev.averageMs)}</span>
    </span>
  );
}

function SeverityDot({ severity }: { severity: Severity }) {
  const label = severity === 'critical' ? 'Urgent' : severity === 'warning' ? 'À traiter' : 'Conseil';
  return (
    <span className="flex w-16 shrink-0 items-center gap-1.5 text-2xs font-medium text-ink-600">
      <span
        aria-hidden
        className={cn(
          'h-2 w-2 rounded-full',
          severity === 'critical' ? 'bg-coral-500' : severity === 'warning' ? 'bg-sun-500' : 'bg-aurora-500'
        )}
      />
      {label}
    </span>
  );
}

function AgentsTable({ agents }: { agents: AgentPerformance[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-[480px] text-left text-xs">
        <thead>
          <tr className="border-y border-mist-200 bg-mist-50/60 text-2xs uppercase tracking-[0.06em] text-ink-500">
            <th scope="col" className="px-4 py-2 font-medium sm:px-5">Conseiller</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Réponses</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Conversations</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Résolues</th>
            <th scope="col" className="px-4 py-2 text-right font-medium sm:px-5">1re réponse</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-mist-200/70">
          {agents.map((a) => (
            <tr key={a.agentId} className="transition-colors hover:bg-mist-50/60">
              <td className="px-4 py-2.5 sm:px-5">
                <span className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink-800 text-2xs font-semibold text-white">
                    {a.name
                      .split(/\s+/)
                      .map((p) => p[0])
                      .slice(0, 2)
                      .join('')
                      .toUpperCase()}
                  </span>
                  <span className="truncate font-medium text-ink">{a.name}</span>
                </span>
              </td>
              <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">{a.replies}</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">{a.conversations}</td>
              <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">{a.resolved}</td>
              <td className="px-4 py-2.5 text-right tabular-nums text-ink-700 sm:px-5">
                {formatDuration(a.firstResponse.averageMs)}
                {a.firstResponse.n > 0 && <span className="ml-1 text-2xs text-ink-500">(n={a.firstResponse.n})</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
