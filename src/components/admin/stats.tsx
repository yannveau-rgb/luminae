'use client';

/**
 * Statistiques avancées à 3 niveaux :
 * - Vue globale (toutes marques / tous bots)
 * - Vue par marque (consolidée sur les bots de la marque)
 * - Vue par bot (détaillée sur un assistant)
 */

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { cn } from '@/lib/utils';
import { Card, SectionHeader } from './parts';
import { Badge, Button, Notice } from '@/components/ui';
import { Icon } from '@/components/icons';
import { AnalyticsScopeBar, type AnalyticsBrandOption } from './analytics-scope-bar';
import type { WorkflowExecutionSummary } from '@/lib/support-metrics';

interface IntentStat {
  id: string;
  label: string;
  category: string;
  icon: string;
  colorClass: string;
  badgeClass: string;
  count: number;
  percentage: number;
  botOnlyCount: number;
  escalatedCount: number;
  botResolutionRate: number;
}

interface BreakdownRow {
  id: string;
  kind: 'brand' | 'bot' | 'site';
  name: string;
  subtitle?: string;
  color?: string;
  botsCount?: number;
  conversations: number;
  messages: number;
  resolved: number;
  unresolved: number;
  escalated: number;
  botOnly: number;
  resolutionRate: number | null;
  botAutonomyRate: number | null;
  workflowTriggers: number;
}

interface StatsPayload {
  level?: 'global' | 'brand' | 'bot';
  scope?: { brandId: string | null; botId: string | null };
  range: { days: number; from: string; to: string };
  totals: {
    conversations: number;
    bot_only: number;
    escalated: number;
    resolved: number;
    unresolved?: number;
    resolution_rate?: number | null;
    bot_autonomy_rate?: number | null;
    messages_total?: number;
    messages_visitor?: number;
    messages_bot?: number;
    messages_agent?: number;
    workflow_triggers?: number;
    feedback_up: number;
    feedback_down: number;
  };
  previous: { conversations: number; escalated: number };
  daily: {
    date: string;
    count: number;
    resolved?: number;
    escalated?: number;
    messages?: number;
    workflow_triggers?: number;
  }[];
  intents?: IntentStat[];
  topTags?: Array<{ tag: string; count: number; percentage: number }>;
  workflows?: WorkflowExecutionSummary;
  breakdown?: BreakdownRow[];
  calls?: {
    total: number;
    answered: number;
    missed: number;
    answerRate: number;
    avgDurationSec: number;
    avgWaitSec: number;
    byAgent: Array<{ agentName: string; count: number; totalDurationSec: number; avgDurationSec: number }>;
    recent: Array<{
      id: string;
      provider: string;
      direction: string;
      status: string;
      caller: string;
      agentName: string;
      durationSec: number;
      waitSec: number;
      startedAt: string;
    }>;
  };
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m} min ${rem} s` : `${m} min`;
}

const RANGES = [
  { days: 7, label: '7 jours' },
  { days: 30, label: '30 jours' },
  { days: 90, label: '90 jours' },
  { days: 365, label: '1 an' }
] as const;

function pct(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

function delta(current: number, previous: number): { direction: 'up' | 'down' | 'flat'; text: string } {
  if (previous === 0) return { direction: current > 0 ? 'up' : 'flat', text: current > 0 ? 'nouveau' : '—' };
  const diff = Math.round(((current - previous) / previous) * 100);
  if (diff === 0) return { direction: 'flat', text: '±0 %' };
  return { direction: diff > 0 ? 'up' : 'down', text: `${diff > 0 ? '+' : ''}${diff} %` };
}

function StatTile({
  label,
  value,
  trend,
  subtext
}: {
  label: string;
  value: string;
  trend?: { direction: 'up' | 'down' | 'flat'; text: string; goodDirection: 'up' | 'down' };
  subtext?: string;
}) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-ink-500">{label}</p>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="font-display text-metric font-semibold tabular-nums text-ink">{value}</span>
        {trend && trend.direction !== 'flat' && (
          <span
            className={cn(
              'text-xs font-medium',
              trend.direction === trend.goodDirection ? 'text-lagoon-700' : 'text-coral-600'
            )}
          >
            <span className="inline-flex items-center gap-0.5">
              <Icon name={trend.direction === 'up' ? 'trend-up' : 'trend-down'} className="h-3.5 w-3.5" />
              {trend.text}
            </span>
          </span>
        )}
        {trend && trend.direction === 'flat' && <span className="text-xs font-medium text-ink-500">{trend.text}</span>}
      </div>
      {subtext && <p className="mt-1 text-2xs text-ink-500">{subtext}</p>}
    </Card>
  );
}

function SplitBar({
  title,
  segments
}: {
  title: string;
  segments: { label: string; value: number; colorClass: string; textClass: string }[];
}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-ink-500">{title}</p>
      <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-mist-200" role="img" aria-label={title}>
        {segments.map((s, i) => {
          const width = pct(s.value, total);
          if (width <= 0) return null;
          return (
            <div
              key={s.label}
              className={cn(s.colorClass, i > 0 && 'ml-0.5')}
              style={{ width: `${width}%` }}
              title={`${s.label} : ${s.value} (${width} %)`}
            />
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
        {segments.map((s) => (
          <div key={s.label} className="flex items-center gap-1.5 text-xs">
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', s.colorClass)} />
            <span className="text-ink-500">{s.label}</span>
            <span className={cn('font-semibold', s.textClass)}>
              {s.value} ({pct(s.value, total)} %)
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function DailyBarChart({
  title,
  daily,
  accessor,
  unitLabel,
  barColor = 'bg-lagoon-500',
  hoverColor = 'bg-lagoon-600'
}: {
  title: string;
  daily: StatsPayload['daily'];
  accessor: (d: StatsPayload['daily'][number]) => number;
  unitLabel: string;
  barColor?: string;
  hoverColor?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map(accessor));

  return (
    <Card className="p-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-ink-500">{title}</p>
        {hover !== null && daily[hover] && (
          <p className="text-xs font-semibold text-ink">
            {new Date(daily[hover].date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} ·{' '}
            {accessor(daily[hover])} {unitLabel}
          </p>
        )}
      </div>
      <div className="mt-4 flex h-32 gap-[2px]">
        {daily.map((d, i) => (
          <div
            key={d.date}
            className="group relative flex h-full flex-1 items-end"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover((h) => (h === i ? null : h))}
          >
            <div
              className={cn(
                'w-full rounded-t transition-colors',
                hover === i ? hoverColor : barColor
              )}
              style={{ height: `${Math.max(4, (accessor(d) / max) * 100)}%` }}
            />
          </div>
        ))}
      </div>
    </Card>
  );
}

export function StatsPanel() {
  const searchParams = useSearchParams();
  const [days, setDays] = useState<(typeof RANGES)[number]['days']>(30);
  const [brands, setBrands] = useState<AnalyticsBrandOption[]>([]);
  const [brandId, setBrandId] = useState<string | null>(() => searchParams?.get('brandId') || null);
  const [botId, setBotId] = useState<string | null>(() => searchParams?.get('botId') || null);
  const [stats, setStats] = useState<StatsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [briefing, setBriefing] = useState<any>(null);
  const [briefingBusy, setBriefingBusy] = useState(false);
  const [briefingNote, setBriefingNote] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/admin/brands', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { brands: [] }))
      .then((j) => {
        setBrands(
          (j.brands ?? []).map((b: any) => ({
            id: b.id,
            name: b.name,
            primary_color: b.primary_color || '#0B7A6E',
            bots: b.bots ?? []
          }))
        );
      })
      .catch(() => {});
  }, []);

  const buildScopeQuery = useCallback((bId: string | null, btId: string | null) => {
    const p = new URLSearchParams();
    if (btId) p.set('botId', btId);
    else if (bId) p.set('brandId', bId);
    return p.toString();
  }, []);

  const loadBriefing = useCallback(async (bId: string | null, btId: string | null) => {
    setBriefingBusy(true);
    try {
      const sq = buildScopeQuery(bId, btId);
      const res = await fetch(`/api/admin/stats/ai-briefing${sq ? `?${sq}` : ''}`, { cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBriefing(null);
        setBriefingNote(j.error ?? 'La synthèse IA n’a pas pu être générée.');
      } else if (!j.briefing) {
        setBriefing(null);
        setBriefingNote(
          j.reason === 'insufficient_data'
            ? `Pas encore assez de conversations dans ce périmètre pour une synthèse utile (${j.total} sur ${j.minimum} minimum, 30 derniers jours).`
            : 'Aucune synthèse disponible.'
        );
      } else {
        setBriefing(j.briefing);
        setBriefingNote(null);
      }
    } catch {
      setBriefing(null);
      setBriefingNote('La synthèse IA n’a pas pu être générée (réseau).');
    } finally {
      setBriefingBusy(false);
    }
  }, [buildScopeQuery]);

  const load = useCallback(async (d: number, bId: string | null, btId: string | null) => {
    setLoading(true);
    const p = new URLSearchParams({ days: String(d) });
    if (btId) p.set('botId', btId);
    else if (bId) p.set('brandId', bId);
    const res = await fetch(`/api/admin/stats?${p.toString()}`, { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      setStats(j);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load(days, brandId, botId);
    loadBriefing(brandId, botId);
  }, [days, brandId, botId, load, loadBriefing]);

  function triggerExport(format: 'csv' | 'json') {
    const p = new URLSearchParams({ days: String(days), format });
    if (botId) p.set('botId', botId);
    else if (brandId) p.set('brandId', brandId);
    const url = `/api/admin/stats/export?${p.toString()}`;
    const link = document.createElement('a');
    link.href = url;
    link.download = `luminae-stats-${days}j.${format}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  if (loading && !stats) {
    return <p className="text-sm text-ink-500">Calcul des statistiques…</p>;
  }

  if (!stats) {
    return <Notice kind="error">Impossible de charger les statistiques.</Notice>;
  }

  const { totals, previous, daily, intents = [], breakdown = [], workflows } = stats;
  const totalFeedback = totals.feedback_up + totals.feedback_down;
  const unresolvedCount = totals.unresolved ?? Math.max(0, totals.conversations - totals.resolved);
  const resolutionRate = totals.resolution_rate ?? pct(totals.resolved, totals.conversations);
  const botAutonomyRate = totals.bot_autonomy_rate ?? pct(totals.bot_only, totals.conversations);
  const level = stats.level ?? 'global';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <SectionHeader
          title="Tableau de Bord & Statistiques"
          description="Analysez les performances au niveau global, consolidées par marque ou détaillées par assistant."
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-lg border border-mist-300 bg-white p-0.5 shadow-card">
            {RANGES.map((r) => {
              const active = days === r.days;
              return (
                <button
                  key={r.days}
                  type="button"
                  onClick={() => setDays(r.days)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    active ? 'bg-lagoon-600 text-white' : 'text-ink-600 hover:bg-mist-100 hover:text-ink'
                  )}
                >
                  {r.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              onClick={() => triggerExport('csv')}
              title="Exporter les données au format CSV (Excel / Sheets)"
            >
              <Icon name="arrow-right" className="h-3.5 w-3.5 rotate-90" />
              <span>Export CSV</span>
            </Button>

            <Button
              type="button"
              size="sm"
              onClick={() => triggerExport('json')}
              title="Exporter les données brutes au format JSON"
            >
              <span>JSON</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Sélecteur 3 niveaux */}
      <AnalyticsScopeBar
        brands={brands}
        brandId={brandId}
        botId={botId}
        onChange={({ brandId: nextB, botId: nextBt }) => {
          setBrandId(nextB);
          setBotId(nextBt);
        }}
      />

      {/* Synthèse IA */}
      <Card className="animate-fade-in space-y-3.5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist-200 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-aurora-100/70 text-aurora-600">
              <Icon name="sparkles" className="h-4 w-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">Synthèse stratégique et briefing exécutif (IA Mistral)</h3>
                <Badge tone="success">{briefing?.period || '30 derniers jours'}</Badge>
              </div>
              <p className="text-xs text-ink-500">
                {briefing?.headline || 'Synthèse rédigée par l’IA à partir des seuls indicateurs mesurés dans le périmètre actif.'}
              </p>
            </div>
          </div>

          <Button type="button" size="sm" onClick={() => loadBriefing(brandId, botId)} loading={briefingBusy}>
            {!briefingBusy && <Icon name="refresh" className="h-3.5 w-3.5" />}
            <span>{briefingBusy ? 'Analyse…' : 'Régénérer la synthèse'}</span>
          </Button>
        </div>

        {briefing ? (
          <div className="grid gap-4 pt-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2 rounded-lg border border-mist-200 bg-mist-50 p-3.5">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-lagoon-700">
                <Icon name="star" className="h-3.5 w-3.5" />
                <span>Faits marquants</span>
              </span>
              <ul className="list-inside list-disc space-y-1.5 text-xs leading-relaxed text-ink-700">
                {(briefing.highlights || []).map((h: string, idx: number) => (
                  <li key={idx} className="line-clamp-2">{h}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-2 rounded-lg border border-mist-200 bg-mist-50 p-3.5">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-sun-700">
                <Icon name="search" className="h-3.5 w-3.5" />
                <span>Motifs de contact principaux</span>
              </span>
              <ul className="list-inside list-disc space-y-1.5 text-xs leading-relaxed text-ink-700">
                {(briefing.topMotives || []).map((m: string, idx: number) => (
                  <li key={idx} className="line-clamp-2">{m}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-2 rounded-lg border border-lagoon-200/80 bg-lagoon-50 p-3.5 sm:col-span-2 lg:col-span-1">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-lagoon-700">
                <Icon name="arrow-right" className="h-3.5 w-3.5" />
                <span>3 actions recommandées</span>
              </span>
              <ul className="list-inside list-disc space-y-1.5 text-xs font-medium leading-relaxed text-ink-700">
                {(briefing.recommendedActions || []).map((a: string, idx: number) => (
                  <li key={idx} className="line-clamp-2">{a}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <p className="py-2 text-xs text-ink-500">
            {briefingBusy ? 'Génération de la synthèse…' : briefingNote ?? 'Aucune synthèse disponible.'}
          </p>
        )}
      </Card>

      {/* KPI Principales (conversations, messages, résolution, workflows) */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Total conversations"
          value={totals.conversations.toLocaleString('fr-FR')}
          trend={{
            ...delta(totals.conversations, previous.conversations),
            goodDirection: 'up'
          }}
          subtext={`vs période précédente (${previous.conversations})`}
        />
        <StatTile
          label="Messages échangés"
          value={(totals.messages_total ?? 0).toLocaleString('fr-FR')}
          subtext={`${totals.messages_visitor ?? 0} visiteur · ${totals.messages_bot ?? 0} bot · ${totals.messages_agent ?? 0} conseiller`}
        />
        <StatTile
          label="Taux de résolution"
          value={totals.conversations > 0 ? `${resolutionRate} %` : '—'}
          subtext={`${totals.resolved} résolues · ${unresolvedCount} non résolues`}
        />
        <StatTile
          label="Workflows déclenchés"
          value={(totals.workflow_triggers ?? workflows?.total ?? 0).toLocaleString('fr-FR')}
          subtext={
            workflows && workflows.total > 0
              ? `${workflows.succeeded} réussis · ${workflows.failed} erreur${workflows.failed > 1 ? 's' : ''}`
              : `${botAutonomyRate} % sans escalade · ${totalFeedback > 0 ? `${pct(totals.feedback_up, totalFeedback)} % avis +` : 'aucun vote'}`
          }
        />
      </div>

      {/* Ventilation hiérarchique cliquable */}
      {breakdown.length > 0 && (
        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-mist-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">
                {level === 'global'
                  ? 'Comparatif consolidé par marque'
                  : level === 'brand'
                    ? 'Performance détaillée par assistant'
                    : 'Points d’entrée / Sites du bot'}
              </h2>
              <p className="text-2xs text-ink-500">
                {level !== 'bot'
                  ? 'Cliquez sur une ligne pour descendre au niveau détaillé.'
                  : 'Origines des conversations pour cet assistant.'}
              </p>
            </div>
            <Badge tone="neutral">{breakdown.length} élément{breakdown.length > 1 ? 's' : ''}</Badge>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-mist-200 bg-mist-50 font-semibold text-ink-500">
                <tr>
                  <th className="px-4 py-2.5">
                    {level === 'global' ? 'Marque' : level === 'brand' ? 'Assistant' : 'Site / Point d’entrée'}
                  </th>
                  <th className="px-3 py-2.5 text-right">Conversations</th>
                  <th className="px-3 py-2.5 text-right">Messages</th>
                  <th className="px-3 py-2.5 text-right">Résolues / Non rés.</th>
                  <th className="px-3 py-2.5 text-right">Autonomie bot</th>
                  <th className="px-4 py-2.5 text-right">Workflows</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist-200">
                {breakdown.map((row) => {
                  const clickable = row.kind === 'brand' || row.kind === 'bot';
                  return (
                    <tr
                      key={row.id}
                      onClick={() => {
                        if (row.kind === 'brand') {
                          setBrandId(row.id);
                          setBotId(null);
                        } else if (row.kind === 'bot') {
                          setBotId(row.id);
                        }
                      }}
                      className={cn('transition-colors', clickable && 'cursor-pointer hover:bg-mist-50')}
                    >
                      <td className="px-4 py-2.5 font-medium text-ink">
                        <div className="flex items-center gap-2">
                          {row.color && (
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: row.color }}
                            />
                          )}
                          <span>{row.name}</span>
                          {row.botsCount !== undefined && (
                            <Badge tone="neutral">{row.botsCount} bot{row.botsCount > 1 ? 's' : ''}</Badge>
                          )}
                          {row.subtitle && <span className="text-2xs text-ink-400">{row.subtitle}</span>}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{row.conversations}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-ink-600">{row.messages}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <span className="font-semibold text-lagoon-700">{row.resolved}</span>
                        <span className="text-ink-400"> / {row.unresolved}</span>
                        {row.resolutionRate !== null && (
                          <span className="ml-1 text-2xs text-ink-500">({row.resolutionRate} %)</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">
                        {row.botAutonomyRate !== null ? `${row.botAutonomyRate} %` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-ink-700">{row.workflowTriggers}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Répartitions Résolues & Bot vs Conseiller */}
      <div className="grid gap-4 md:grid-cols-2">
        <SplitBar
          title="Conversations résolues vs non résolues"
          segments={[
            {
              label: 'Résolues',
              value: totals.resolved,
              colorClass: 'bg-lagoon-600',
              textClass: 'text-lagoon-700'
            },
            {
              label: 'Non résolues',
              value: unresolvedCount,
              colorClass: 'bg-sun-500',
              textClass: 'text-sun-700'
            }
          ]}
        />
        <SplitBar
          title="Répartition Traitement Bot vs Conseiller Humain"
          segments={[
            {
              label: 'Sans escalade (Bot seul)',
              value: totals.bot_only,
              colorClass: 'bg-aurora-500',
              textClass: 'text-aurora-600'
            },
            {
              label: 'Relayé par Conseiller',
              value: totals.escalated,
              colorClass: 'bg-lagoon-600',
              textClass: 'text-lagoon-700'
            }
          ]}
        />
      </div>

      {/* Graphiques d'évolution dans le temps */}
      <div className="grid gap-4 lg:grid-cols-2">
        <DailyBarChart
          title="Évolution quotidienne des conversations"
          daily={daily}
          accessor={(d) => d.count}
          unitLabel="conversation(s)"
        />
        <DailyBarChart
          title="Évolution des déclenchements de workflows"
          daily={daily}
          accessor={(d) => d.workflow_triggers ?? 0}
          unitLabel="déclenchement(s)"
          barColor="bg-aurora-500"
          hoverColor="bg-aurora-600"
        />
      </div>

      {/* Performance des Workflows */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Performance des workflows</h3>
            <p className="text-xs text-ink-500">
              Volume de déclenchements, taux de succès d’exécution et dernière activation dans le périmètre sélectionné.
            </p>
          </div>
          <Badge tone={workflows && workflows.total > 0 ? 'success' : 'neutral'}>
            {workflows?.total ?? 0} exécution{(workflows?.total ?? 0) > 1 ? 's' : ''}
          </Badge>
        </div>

        {!workflows || workflows.byWorkflow.length === 0 ? (
          <p className="rounded-lg border border-dashed border-mist-300 bg-mist-50 px-4 py-3 text-xs text-ink-500">
            Aucun workflow déclenché sur cette période dans ce périmètre.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-mist-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-mist-200 bg-mist-50 text-2xs uppercase text-ink-500">
                <tr>
                  <th className="px-3 py-2">Workflow</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2 text-right">Déclenchements</th>
                  <th className="px-3 py-2 text-right">Succès</th>
                  <th className="px-3 py-2 text-right">Résolues / Escal.</th>
                  <th className="px-3 py-2 text-right">Dernière exécution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist-100">
                {workflows.byWorkflow.map((w, i) => (
                  <tr key={w.workflowId ?? `${w.name}-${i}`} className="hover:bg-mist-50">
                    <td className="px-3 py-2 font-semibold text-ink">{w.name}</td>
                    <td className="px-3 py-2 text-ink-500">{w.kind === 'visual' ? 'Visuel' : 'Règle'}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{w.count}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      <span className={cn('font-semibold', (w.successRate ?? 100) >= 90 ? 'text-lagoon-700' : 'text-coral-600')}>
                        {w.successRate !== null ? `${w.successRate} %` : '—'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-ink-600">
                      {w.resolvedCount} / {w.escalatedCount}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-ink-500">
                      {w.lastExecutedAt
                        ? new Date(w.lastExecutedAt).toLocaleString('fr-FR', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit'
                          })
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Intentions de contact */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Icon name="filter" className="h-4 w-4 text-ink-400" />
              <span>Intentions et causes de contact (classement par mots-clés)</span>
            </h2>
            <p className="text-xs text-ink-500">
              Répartition des motifs de sollicitation sur {totals.conversations} conversations.
            </p>
          </div>
        </div>

        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-mist-200 bg-mist-50 font-semibold text-ink-500">
                <tr>
                  <th className="px-4 py-3">Motif de Contact</th>
                  <th className="px-4 py-3">Volume & Part</th>
                  <th className="px-4 py-3">Autonomie Bot</th>
                  <th className="px-4 py-3">Escalade Conseiller</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-mist-200 text-ink">
                {intents.map((it) => (
                  <tr key={it.id} className="transition-colors hover:bg-mist-50">
                    <td className="px-4 py-3 font-medium">
                      <div className="flex items-center gap-2">
                        <span>{it.icon}</span>
                        <div>
                          <span className="font-semibold text-ink">{it.label}</span>
                          <span className={cn('ml-2 inline-block rounded-md border px-1.5 py-0.5 text-2xs', it.badgeClass)}>
                            {it.category}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="w-10 font-semibold text-ink">{it.percentage} %</span>
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-mist-200">
                          <div className={cn('h-full', it.colorClass)} style={{ width: `${it.percentage}%` }} />
                        </div>
                        <span className="text-2xs text-ink-500">({it.count})</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-lagoon-700">{it.botResolutionRate} %</span>
                      <span className="ml-1 text-2xs text-ink-500">({it.botOnlyCount} conv.)</span>
                    </td>
                    <td className="px-4 py-3 text-ink-600">
                      <span>{it.escalatedCount} conv.</span>
                      <span className="ml-1 text-2xs text-ink-500">({pct(it.escalatedCount, it.count || 1)} %)</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* Top tags */}
      {stats.topTags && stats.topTags.length > 0 && (
        <Card className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Top causes support (Tags)</h3>
            <p className="text-xs text-ink-500">Classement des motifs sur la période sélectionnée</p>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {stats.topTags.map((t) => (
              <div key={t.tag} className="rounded-xl border border-mist-200 bg-mist-50/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-ink">#{t.tag}</span>
                  <span className="text-2xs font-semibold tabular-nums text-lagoon-700">{t.percentage} %</span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-mist-200">
                  <div className="h-full rounded-full bg-lagoon-600" style={{ width: `${Math.max(4, t.percentage)}%` }} />
                </div>
                <p className="mt-1 text-2xs text-ink-500">{t.count} ticket{t.count > 1 ? 's' : ''}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Hotline & Appels */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Hotline &amp; Appels téléphoniques</h3>
            <p className="text-xs text-ink-500">
              Volume d’appels, taux de décroché, durée moyenne et répartition par conseiller.
            </p>
          </div>
          <Badge tone={stats.calls && stats.calls.total > 0 ? 'success' : 'neutral'}>
            {stats.calls?.total ?? 0} appel{(stats.calls?.total ?? 0) > 1 ? 's' : ''} sur la période
          </Badge>
        </div>

        {!stats.calls || stats.calls.total === 0 ? (
          <div className="rounded-xl border border-dashed border-mist-300 bg-mist-50/60 p-4 text-xs text-ink-500">
            Aucun appel téléphonique enregistré sur cette période dans ce périmètre.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-xl border border-mist-200 bg-mist-50/70 p-3">
                <p className="text-2xs font-medium text-ink-500">Appels reçus</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-ink">{stats.calls.total}</p>
                <p className="text-2xs text-ink-500">
                  {stats.calls.answered} répondus · {stats.calls.missed} manqués
                </p>
              </div>
              <div className="rounded-xl border border-mist-200 bg-mist-50/70 p-3">
                <p className="text-2xs font-medium text-ink-500">Taux de décroché</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-lagoon-700">
                  {stats.calls.answerRate} %
                </p>
                <p className="text-2xs text-ink-500">Appels pris par un conseiller</p>
              </div>
              <div className="rounded-xl border border-mist-200 bg-mist-50/70 p-3">
                <p className="text-2xs font-medium text-ink-500">Durée moyenne</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-ink">
                  {formatDuration(stats.calls.avgDurationSec)}
                </p>
                <p className="text-2xs text-ink-500">Par appel répondu</p>
              </div>
              <div className="rounded-xl border border-mist-200 bg-mist-50/70 p-3">
                <p className="text-2xs font-medium text-ink-500">Temps d’attente moyen</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-ink">
                  {formatDuration(stats.calls.avgWaitSec)}
                </p>
                <p className="text-2xs text-ink-500">Avant décroché</p>
              </div>
            </div>

            {stats.calls.recent.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-mist-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-mist-200 bg-mist-50 text-2xs uppercase text-ink-500">
                    <tr>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Appelant</th>
                      <th className="px-3 py-2">Conseiller</th>
                      <th className="px-3 py-2">Statut</th>
                      <th className="px-3 py-2 text-right">Durée</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-mist-100">
                    {stats.calls.recent.map((c) => (
                      <tr key={c.id} className="hover:bg-mist-50/50">
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums text-ink-500">
                          {new Date(c.startedAt).toLocaleString('fr-FR', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </td>
                        <td className="px-3 py-2 font-medium text-ink">{c.caller}</td>
                        <td className="px-3 py-2 text-ink-700">{c.agentName}</td>
                        <td className="px-3 py-2">
                          <span
                            className={cn(
                              'inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold',
                              c.status === 'answered'
                                ? 'bg-lagoon-50 text-lagoon-700'
                                : 'bg-coral-50 text-coral-600'
                            )}
                          >
                            {c.status === 'answered' ? 'Répondu' : c.status === 'voicemail' ? 'Messagerie' : 'Manqué'}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-ink-700">
                          {formatDuration(c.durationSec)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
