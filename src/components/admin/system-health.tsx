'use client';

/**
 * Panneau de Santé du Système & Diagnostics en temps réel.
 * Permet à l'administrateur de surveiller l'état des composants critiques :
 * Supabase DB, Mistral AI, Stockage de pièces jointes, Sécurité et Réseau.
 */

import { useEffect, useState } from 'react';
import { Card, SectionHeader, SkeletonCard } from './parts';
import { cn } from '@/lib/utils';
import type { DiagnosticCheck, SystemHealthReport } from '@/app/api/admin/diagnostics/route';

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
      <div className="space-y-4 animate-fade-in max-w-4xl mx-auto">
        <SectionHeader
          title="Santé du Système & Diagnostics"
          description="Contrôle en direct de l'état opérationnel des sous-systèmes Luminae."
        />
        <SkeletonCard rows={3} />
        <SkeletonCard rows={3} />
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fade-in max-w-4xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-mist-200 pb-3">
        <div>
          <h2 className="font-display text-base font-bold text-ink">Santé du Système & Diagnostics</h2>
          <p className="text-xs text-ink-500">
            Supervision en temps réel des bases de données, modèles d&apos;IA, stockage et règles de sécurité.
          </p>
        </div>

        <button
          type="button"
          onClick={checkHealth}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-xl border border-mist-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-ink shadow-sm transition hover:bg-mist active:scale-95 disabled:opacity-50"
        >
          <span className={cn('transition-transform', refreshing && 'animate-spin')}>🔄</span>
          <span>{refreshing ? 'Diagnostic en cours…' : 'Tester maintenant'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-coral-300 bg-coral-50 p-3 text-xs text-coral-600 flex items-center justify-between">
          <span>⚠️ {error}</span>
          <button onClick={checkHealth} className="underline font-semibold ml-2">
            Réessayer
          </button>
        </div>
      )}

      {report && (
        <>
          {/* Bannière d'état global */}
          <div
            className={cn(
              'rounded-2xl border p-4 sm:p-5 flex items-center justify-between gap-4 transition shadow-sm',
              report.overallStatus === 'healthy'
                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                : report.overallStatus === 'degraded'
                ? 'border-sun-300 bg-sun-50/70 text-sun-700'
                : 'border-coral-300 bg-coral-50/70 text-coral-600'
            )}
          >
            <div className="flex items-center gap-3.5">
              <span className="text-2xl sm:text-3xl">
                {report.overallStatus === 'healthy' && '✅'}
                {report.overallStatus === 'degraded' && '⚠️'}
                {report.overallStatus === 'down' && '❌'}
              </span>
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold">
                  {report.overallStatus === 'healthy' && 'Tous les systèmes sont opérationnels'}
                  {report.overallStatus === 'degraded' && 'Fonctionnement dégradé ou avertissement détecté'}
                  {report.overallStatus === 'down' && 'Un ou plusieurs sous-systèmes critiques sont indisponibles'}
                </h3>
                <p className="text-xs opacity-80 mt-0.5">
                  Dernier contrôle : {new Date(report.timestamp).toLocaleTimeString('fr-FR')} (rafraîchissement automatique toutes les 30s)
                </p>
              </div>
            </div>

            <span
              className={cn(
                'rounded-full px-3 py-1 text-xs font-bold shrink-0',
                report.overallStatus === 'healthy'
                  ? 'bg-emerald-200 text-emerald-800'
                  : report.overallStatus === 'degraded'
                  ? 'bg-sun-100 text-sun-700'
                  : 'bg-coral-100 text-coral-600'
              )}
            >
              {report.overallStatus === 'healthy' ? '100% Fonctionnel' : report.overallStatus === 'degraded' ? 'Attention requise' : 'Critique'}
            </span>
          </div>

          {/* Grille des vérifications détaillées */}
          <div className="grid gap-3 sm:grid-cols-2">
            {report.checks.map((c) => (
              <Card key={c.id} className="p-4 space-y-2 bg-white/90">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'h-2.5 w-2.5 rounded-full shrink-0',
                        c.status === 'healthy'
                          ? 'bg-emerald-500 ring-2 ring-emerald-200'
                          : c.status === 'degraded'
                          ? 'bg-sun-500 ring-2 ring-sun-100'
                          : c.status === 'warning'
                          ? 'bg-amber-500 ring-2 ring-sun-100'
                          : 'bg-coral-500 ring-2 ring-coral-100'
                      )}
                    />
                    <h4 className="font-display text-xs font-bold text-ink truncate">{c.name}</h4>
                  </div>

                  <span className="font-mono text-[10px] text-ink-400">
                    {c.latencyMs > 0 ? `${c.latencyMs} ms` : '—'}
                  </span>
                </div>

                <p className="text-xs text-ink-600 leading-relaxed">{c.message}</p>

                <div className="pt-1 flex items-center justify-between text-[10px] text-ink-400 border-t border-mist-100">
                  <span className="uppercase tracking-wider font-semibold">
                    Catégorie : {c.category}
                  </span>
                  <span
                    className={cn(
                      'font-semibold capitalize',
                      c.status === 'healthy' && 'text-emerald-600',
                      c.status === 'degraded' && 'text-sun-700',
                      c.status === 'warning' && 'text-sun-600',
                      c.status === 'down' && 'text-coral-600'
                    )}
                  >
                    {c.status === 'healthy' ? 'Opérationnel' : c.status === 'degraded' ? 'Dégradé' : c.status === 'warning' ? 'À vérifier' : 'Hors service'}
                  </span>
                </div>
              </Card>
            ))}
          </div>

          {/* Consignes pour l'administrateur */}
          <div className="rounded-2xl border border-lagoon-200 bg-lagoon-50/40 p-4 text-xs text-ink-600 flex items-start gap-3">
            <span className="text-xl">🛡️</span>
            <div>
              <p className="font-bold text-ink-900">Résilience & Haute Disponibilité</p>
              <p className="mt-0.5 text-lagoon-700 leading-relaxed">
                Même si l&apos;API Mistral rencontre une dégradation passagère, le serveur bascule automatiquement sur les conseillers humains et la messagerie instantanée reste 100% active sans perte de données.
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
