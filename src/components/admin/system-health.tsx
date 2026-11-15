'use client';

/**
 * Panneau de Santé du Système & Diagnostics en temps réel.
 * Permet à l'administrateur de surveiller l'état des composants critiques :
 * Supabase DB, Mistral AI, Stockage de pièces jointes, Sécurité et Réseau.
 *
 * ÉCRAN DE RÉFÉRENCE du lot 6 de la refonte : il montre l'application des
 * règles du design system (tailwind.config.ts) aux panneaux d'administration —
 * Card / Badge / Notice / Button des primitives, échelle `text-2xs/xs/ui/sm`,
 * statut porté par un libellé ET une couleur Lumen, icônes du jeu commun.
 */

import { useEffect, useState } from 'react';
import { Card, SectionHeader, SkeletonCard } from './parts';
import { Badge, Button, Notice, type BadgeTone } from '@/components/ui';
import { Icon, type IconName } from '@/components/icons';
import { humanizeProbe } from './overview';
import { cn } from '@/lib/utils';
import type { DiagnosticCheck, SystemHealthReport } from '@/app/api/admin/diagnostics/route';

const STATUS: Record<DiagnosticCheck['status'], { label: string; tone: BadgeTone; dot: string }> = {
  healthy: { label: 'Opérationnel', tone: 'success', dot: 'bg-lagoon-500' },
  degraded: { label: 'Dégradé', tone: 'warning', dot: 'bg-sun-500' },
  warning: { label: 'À vérifier', tone: 'warning', dot: 'bg-sun-500' },
  down: { label: 'Hors service', tone: 'danger', dot: 'bg-coral-500' }
};

const OVERALL: Record<SystemHealthReport['overallStatus'], { title: string; badge: string; tone: BadgeTone; icon: IconName; box: string }> = {
  healthy: {
    title: 'Tous les systèmes sont opérationnels',
    badge: 'Opérationnel',
    tone: 'success',
    icon: 'check',
    box: 'border-lagoon-200/80 bg-lagoon-50 text-lagoon-700'
  },
  degraded: {
    title: 'Fonctionnement dégradé : un composant demande votre attention',
    badge: 'Attention requise',
    tone: 'warning',
    icon: 'alert',
    box: 'border-sun-300/60 bg-sun-50 text-sun-700'
  },
  down: {
    title: 'Un ou plusieurs composants critiques sont indisponibles',
    badge: 'Critique',
    tone: 'danger',
    icon: 'alert',
    box: 'border-coral-300/70 bg-coral-50 text-coral-600'
  }
};

const CATEGORY_ICON: Record<string, IconName> = {
  database: 'overview',
  ai: 'agent',
  storage: 'knowledge',
  security: 'shield'
};

export function SystemHealthPanel() {
  const [report, setReport] = useState<SystemHealthReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function checkHealth() {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/diagnostics', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data: SystemHealthReport = await res.json();
      setReport(data);
    } catch (err: any) {
      setError(err.message || 'Impossible de charger l’état du système.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    checkHealth();
    // Auto-rafraîchissement toutes les 30 secondes
    const interval = setInterval(checkHealth, 30000);
    return () => clearInterval(interval);
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl animate-fade-in space-y-4">
        <SectionHeader
          title="Santé du Système & Diagnostics"
          description="Contrôle en direct de l'état opérationnel des sous-systèmes Luminae."
        />
        <SkeletonCard rows={3} />
        <SkeletonCard rows={3} />
      </div>
    );
  }

  // Valeur inattendue côté serveur : on retombe sur l'état le plus prudent
  // plutôt que de masquer le rapport ou de planter.
  const overall = report ? (OVERALL[report.overallStatus] ?? OVERALL.down) : null;

  return (
    <div className="mx-auto max-w-4xl animate-fade-in space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-ui text-ink-500">
          Bases de données, modèles d’IA, stockage et règles de sécurité, testés en direct.
        </p>
        <Button size="sm" onClick={checkHealth} loading={refreshing} className="self-start sm:self-auto">
          {!refreshing && <Icon name="refresh" className="h-3.5 w-3.5" />}
          {refreshing ? 'Diagnostic en cours…' : 'Tester maintenant'}
        </Button>
      </div>

      {error && (
        <Notice
          kind="error"
          title="Diagnostic impossible"
          action={
            <Button size="sm" variant="ghost" onClick={checkHealth}>
              Réessayer
            </Button>
          }
        >
          {error}
        </Notice>
      )}

      {report && overall && (
        <>
          {/* État global : icône + titre + badge, jamais la couleur seule */}
          <div className={cn('flex items-center justify-between gap-4 rounded-xl border p-4', overall.box)}>
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/80 shadow-card">
                <Icon name={overall.icon} className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{overall.title}</h3>
                <p className="mt-0.5 text-xs text-ink-600">
                  Dernier contrôle à {new Date(report.timestamp).toLocaleTimeString('fr-FR')} · actualisé toutes les 30 s
                </p>
              </div>
            </div>
            <Badge tone={overall.tone} dot className="shrink-0">
              {overall.badge}
            </Badge>
          </div>

          {/* Détail par composant */}
          <div className="grid gap-3 sm:grid-cols-2">
            {report.checks.map((c) => {
              const st = STATUS[c.status] ?? STATUS.down;
              return (
                <Card key={c.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <Icon name={CATEGORY_ICON[c.category] ?? 'health'} className="h-4 w-4 shrink-0 text-ink-400" />
                      <h4 className="truncate text-ui font-semibold text-ink">{c.name}</h4>
                    </div>
                    <Badge tone={st.tone} dot className="shrink-0">
                      {st.label}
                    </Badge>
                  </div>
                  {/* Message lisible ; le message brut (parfois du JSON d'API) reste en infobulle. */}
                  <p className="text-xs text-ink-600" title={c.message}>
                    {humanizeProbe(c.message)}
                  </p>
                  <div className="flex items-center justify-between border-t border-mist-200 pt-2 text-2xs text-ink-500">
                    <span>Catégorie : {c.category}</span>
                    <span className="tabular-nums">{c.latencyMs > 0 ? `${c.latencyMs} ms` : '—'}</span>
                  </div>
                </Card>
              );
            })}
          </div>

          <Card className="flex items-start gap-3 p-4">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lagoon-50 text-lagoon-600">
              <Icon name="shield" />
            </span>
            <div>
              <p className="text-ui font-semibold text-ink">Si l’IA est indisponible</p>
              <p className="mt-0.5 text-xs text-ink-600">
                Les demandes sont orientées vers les conseillers humains : la messagerie et la boîte de réception
                continuent de fonctionner, sans perte de messages.
              </p>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
