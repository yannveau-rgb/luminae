'use client';

/**
 * Vue d'ensemble : centre de pilotage du support.
 *
 * Chaque indicateur provient d'une route existante. Aucune valeur n'est
 * simulée : quand une donnée n'a pas pu être chargée, on l'affiche comme
 * indisponible plutôt que de laisser croire à un état sain.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Badge, Button, Card, EmptyState, Notice, Skeleton, type BadgeTone } from '@/components/ui';
import { Icon, type IconName } from '@/components/icons';
import { cn } from '@/lib/utils';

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

interface OverviewData {
  waiting: number | null;
  open: number | null;
  unresolved: number | null;
  stats: {
    conversations: number;
    bot_only: number;
    escalated: number;
    resolved: number;
    feedback_up: number;
    feedback_down: number;
  } | null;
  statsError: string | null;
  articles: { total: number; unindexed: number } | null;
  articlesError: string | null;
  team: { id: string; full_name: string | null; email: string; role: string }[] | null;
  teamError: string | null;
  settings: { company_name: string | null; welcome_message: string } | null;
  settingsError: string | null;
  health: { overallStatus: 'healthy' | 'degraded' | 'down'; checks: HealthCheck[] } | null;
  healthError: string | null;
  healthCheckedAt: string | null;
}

const EMPTY: OverviewData = {
  waiting: null,
  open: null,
  unresolved: null,
  stats: null,
  statsError: null,
  articles: null,
  articlesError: null,
  team: null,
  teamError: null,
  settings: null,
  settingsError: null,
  health: null,
  healthError: null,
  healthCheckedAt: null
};

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

function severityTone(s: Severity): BadgeTone {
  return s === 'critical' ? 'danger' : s === 'warning' ? 'warning' : 'info';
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

export function OverviewPanel({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const router = useRouter();
  const [data, setData] = useState<OverviewData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [refreshingHealth, setRefreshingHealth] = useState(false);

  const loadHealth = useCallback(async () => {
    setRefreshingHealth(true);
    try {
      const health = await getJson<OverviewData['health']>('/api/admin/diagnostics');
      setData((d) => ({ ...d, health, healthError: null, healthCheckedAt: new Date().toISOString() }));
    } catch {
      setData((d) => ({ ...d, health: null, healthError: 'Le diagnostic n’a pas pu être exécuté.' }));
    } finally {
      setRefreshingHealth(false);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const [inbox, stats, articles, team, settings] = await Promise.allSettled([
      getJson<{ conversations: Array<{ status: string; escalated_at: string | null }> }>('/api/agent/inbox'),
      getJson<{ totals: NonNullable<OverviewData['stats']> }>('/api/admin/stats?days=7'),
      getJson<{ articles: Array<{ indexed: boolean }> }>('/api/admin/articles'),
      getJson<{ agents: NonNullable<OverviewData['team']> }>('/api/admin/agents'),
      getJson<{ settings: { company_name?: string | null; welcome_message?: string } }>('/api/admin/bot-settings')
    ]);

    setData((prev) => ({
      ...prev,
      waiting:
        inbox.status === 'fulfilled'
          ? inbox.value.conversations.filter((c) => c.status === 'waiting').length
          : null,
      open: inbox.status === 'fulfilled' ? inbox.value.conversations.length : null,
      unresolved:
        inbox.status === 'fulfilled'
          ? inbox.value.conversations.filter((c) => c.status !== 'resolved').length
          : null,
      stats: stats.status === 'fulfilled' ? stats.value.totals : null,
      statsError: stats.status === 'rejected' ? 'Statistiques indisponibles.' : null,
      articles:
        articles.status === 'fulfilled'
          ? {
              total: articles.value.articles.length,
              unindexed: articles.value.articles.filter((a) => !a.indexed).length
            }
          : null,
      articlesError: articles.status === 'rejected' ? 'Base de connaissances indisponible.' : null,
      team: team.status === 'fulfilled' ? team.value.agents : null,
      teamError: team.status === 'rejected' ? 'Équipe indisponible.' : null,
      settings:
        settings.status === 'fulfilled'
          ? {
              company_name: settings.value.settings?.company_name ?? '',
              welcome_message: settings.value.settings?.welcome_message ?? ''
            }
          : null,
      settingsError: settings.status === 'rejected' ? 'Réglages de l’agent indisponibles.' : null
    }));
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    loadHealth();
  }, [load, loadHealth]);

  /** Actions réellement justifiées par les données chargées. */
  const actions = useMemo(() => {
    const list: ActionItem[] = [];

    if (data.waiting && data.waiting > 0) {
      list.push({
        id: 'waiting',
        severity: 'critical',
        title: `${data.waiting} conversation${data.waiting > 1 ? 's' : ''} en attente d’un conseiller`,
        detail: 'Ces visiteurs ont demandé un humain et n’ont pas encore reçu de réponse.',
        cta: 'Ouvrir la boîte de réception',
        tab: 'inbox'
      });
    }

    if (data.health && data.health.overallStatus !== 'healthy') {
      const broken = data.health.checks.filter((c) => c.status === 'down' || c.status === 'degraded');
      if (broken.length > 0) {
        list.push({
          id: 'health',
          severity: broken.some((c) => c.status === 'down') ? 'critical' : 'warning',
          title: `${broken.length} composant${broken.length > 1 ? 's' : ''} à vérifier`,
          detail: broken.map((c) => c.name).join(' · '),
          cta: 'Voir le diagnostic',
          tab: 'health'
        });
      }
    }

    if (!data.health && data.healthError) {
      list.push({
        id: 'health-error',
        severity: 'warning',
        title: 'Diagnostic système indisponible',
        detail: data.healthError,
        cta: 'Relancer le diagnostic',
        tab: 'health'
      });
    }

    if (data.articles && data.articles.unindexed > 0) {
      list.push({
        id: 'unindexed',
        severity: 'warning',
        title: `${data.articles.unindexed} article${data.articles.unindexed > 1 ? 's' : ''} non indexé${data.articles.unindexed > 1 ? 's' : ''}`,
        detail: 'L’agent ne peut pas s’appuyer sur ces articles tant que l’indexation n’a pas réussi.',
        cta: 'Ouvrir la base de connaissances',
        tab: 'kb'
      });
    }

    if (data.articles && data.articles.total === 0) {
      list.push({
        id: 'no-kb',
        severity: 'critical',
        title: 'Aucune connaissance disponible',
        detail: 'Sans article, l’agent ne répond à aucune question et transfère toutes les demandes.',
        cta: 'Ajouter un article',
        tab: 'kb'
      });
    }

    if (data.settings && !data.settings.company_name) {
      list.push({
        id: 'identity',
        severity: 'info',
        title: 'Identité de l’entreprise non renseignée',
        detail: 'Le nom et l’activité aident l’agent à adopter le bon ton et les bonnes références.',
        cta: 'Configurer l’agent',
        tab: 'bot'
      });
    }

    if (data.team && data.team.length <= 1) {
      list.push({
        id: 'team',
        severity: 'info',
        title: 'Aucun autre conseiller enregistré',
        detail: 'Sans second conseiller, les demandes d’humain restent en file d’attente.',
        cta: 'Gérer l’équipe',
        tab: 'team'
      });
    }

    return list;
  }, [data]);

  const botResolution =
    data.stats && data.stats.conversations > 0
      ? Math.round((data.stats.bot_only / data.stats.conversations) * 100)
      : null;

  return (
    <div className="space-y-5">
      {/* Indicateurs — uniquement des mesures issues des conversations réelles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="En attente d’un humain"
          value={data.waiting}
          hint="Conversations escaladées sans réponse"
          tone={data.waiting && data.waiting > 0 ? 'warning' : 'neutral'}
        />
        <Kpi label="Conversations ouvertes" value={data.open} hint="En cours de traitement" />
        <Kpi
          label="Résolues (7 jours)"
          value={data.stats?.resolved ?? null}
          hint={data.stats ? `${data.stats.conversations} conversations créées sur la période` : data.statsError ?? undefined}
        />
        <Kpi
          label="Résolues par l’agent IA (7 j)"
          value={botResolution}
          suffix={botResolution !== null ? ' %' : undefined}
          hint="Conversations sans escalade humaine"
          tone="ai"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* À faire maintenant */}
        <Card className="p-0">
          <div className="flex items-center justify-between border-b border-mist-200 px-4 py-3">
            <div>
              <h2 className="text-[13px] font-semibold text-ink">À faire maintenant</h2>
              <p className="text-[11px] text-ink-500">Actions justifiées par l’état actuel de votre espace.</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => { load(); loadHealth(); }} loading={refreshingHealth}>
              <Icon name="refresh" className="h-3.5 w-3.5" />
              Actualiser
            </Button>
          </div>

          {loading ? (
            <div className="space-y-2 p-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : actions.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={<Icon name="check" className="h-6 w-6 text-lagoon-600" />}
                title="Rien ne bloque le support"
                description="Aucune conversation en attente, aucune erreur détectée sur les composants surveillés."
                action={
                  <Button size="sm" variant="secondary" onClick={() => onNavigate('stats')}>
                    Voir les statistiques
                  </Button>
                }
                className="border-0"
              />
            </div>
          ) : (
            <ul className="divide-y divide-mist-200/80">
              {actions.map((a) => (
                <li key={a.id}>
                  <button
                    onClick={() => (a.tab === 'inbox' ? router.push('/inbox') : onNavigate(a.tab))}
                    className="group flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-mist-50"
                  >
                    <span className="mt-0.5">
                      <Badge tone={severityTone(a.severity)} dot>
                        {a.severity === 'critical' ? 'Urgent' : a.severity === 'warning' ? 'À traiter' : 'Conseil'}
                      </Badge>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold text-ink">{a.title}</span>
                      <span className="mt-0.5 block text-[11.5px] leading-relaxed text-ink-500">{a.detail}</span>
                    </span>
                    <span className="mt-0.5 hidden shrink-0 items-center gap-1 text-[11.5px] font-semibold text-lagoon-600 group-hover:underline sm:flex">
                      {a.cta}
                      <Icon name="chevron-right" className="h-3.5 w-3.5" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* État des composants */}
        <Card className="p-0">
          <div className="flex items-center justify-between border-b border-mist-200 px-4 py-3">
            <div>
              <h2 className="text-[13px] font-semibold text-ink">État des composants</h2>
              <p className="text-[11px] text-ink-500">
                {data.healthCheckedAt
                  ? `Vérifié à ${new Date(data.healthCheckedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                  : 'Sondes réelles, exécutées à la demande'}
              </p>
            </div>
            {data.health && (
              <Badge
                tone={
                  data.health.overallStatus === 'healthy'
                    ? 'success'
                    : data.health.overallStatus === 'degraded'
                      ? 'warning'
                      : 'danger'
                }
                dot
              >
                {data.health.overallStatus === 'healthy'
                  ? 'Sain'
                  : data.health.overallStatus === 'degraded'
                    ? 'Dégradé'
                    : 'Incident'}
              </Badge>
            )}
          </div>

          {refreshingHealth && !data.health ? (
            <div className="space-y-2 p-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : data.healthError ? (
            <div className="p-4">
              <Notice kind="error" title="Diagnostic impossible">
                {data.healthError}
              </Notice>
            </div>
          ) : data.health ? (
            <ul className="divide-y divide-mist-200/80">
              {data.health.checks.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Icon name={CHECK_ICON[c.id] ?? 'health'} className="h-4 w-4 shrink-0 text-ink-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink">{c.name}</p>
                    <p className="truncate text-[10.5px] text-ink-400">
                      {c.latencyMs > 0 ? `${c.latencyMs} ms · ` : ''}
                      {c.message}
                    </p>
                  </div>
                  <Badge tone={HEALTH_LABEL[c.status].tone}>{HEALTH_LABEL[c.status].label}</Badge>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>

      {/* Raccourcis */}
      <Card className="p-0">
        <div className="border-b border-mist-200 px-4 py-3">
          <h2 className="text-[13px] font-semibold text-ink">Accès rapides</h2>
        </div>
        <div className="grid grid-cols-2 gap-px bg-mist-200/70 sm:grid-cols-4">
          {[
            { tab: 'bot', icon: 'agent' as IconName, label: 'Configurer l’agent', sub: 'Identité, ton, règles' },
            { tab: 'agent-test', icon: 'test' as IconName, label: 'Tester une question', sub: 'Avec le vrai moteur IA' },
            { tab: 'kb', icon: 'knowledge' as IconName, label: 'Ajouter une connaissance', sub: 'Article, import, URL' },
            { tab: 'install', icon: 'code' as IconName, label: 'Installer le widget', sub: 'Script et vérification' }
          ].map((s) => (
            <button
              key={s.tab}
              onClick={() => onNavigate(s.tab)}
              className="group flex flex-col items-start gap-1 bg-white px-4 py-3.5 text-left transition-colors hover:bg-mist-50"
            >
              <Icon name={s.icon} className="h-4 w-4 text-lagoon-600" />
              <span className="text-xs font-semibold text-ink group-hover:text-lagoon-700">{s.label}</span>
              <span className="text-[10.5px] text-ink-400">{s.sub}</span>
            </button>
          ))}
        </div>
      </Card>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-[11px] text-ink-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-lagoon-500" />
          Données chargées depuis votre espace de production
        </span>
        <Link href="/inbox" className="font-medium text-lagoon-600 hover:underline">
          Aller aux conversations
        </Link>
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  suffix,
  hint,
  tone = 'neutral'
}: {
  label: string;
  value: number | null;
  suffix?: string;
  hint?: string;
  tone?: 'neutral' | 'warning' | 'ai';
}) {
  return (
    <Card className="p-3.5">
      <p className="text-[11px] font-medium text-ink-500">{label}</p>
      <div className="mt-1 flex items-baseline gap-1">
        <span
          className={cn(
            'font-display text-[26px] font-bold leading-none tracking-tight',
            value === null ? 'text-mist-500' : tone === 'warning' ? 'text-sun-600' : tone === 'ai' ? 'text-aurora-600' : 'text-ink'
          )}
        >
          {value === null ? '—' : value.toLocaleString('fr-FR')}
        </span>
        {value !== null && suffix && <span className="text-sm font-semibold text-ink-400">{suffix}</span>}
      </div>
      {hint && <p className="mt-1.5 line-clamp-2 text-[10.5px] leading-snug text-ink-400">{hint}</p>}
    </Card>
  );
}
