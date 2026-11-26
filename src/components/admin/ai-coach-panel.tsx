'use client';

/**
 * Coach IA — Analyseur de conversations & Amélioration continue du Bot :
 * Scanne les conversations récentes (escalades, réponses humaines) et propose :
 * - Des articles prêts à publier en 1 clic dans la base de connaissances (RAG)
 * - Des améliorations concrètes de règles / consignes pour Studio Lumi
 */

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';

interface SuggestedArticle {
  title: string;
  category?: string;
  audiences?: string[];
  reason?: string;
  content: string;
}

interface BotImprovement {
  kind?: string;
  title: string;
  detail: string;
}

interface CoachReport {
  summary: string;
  analyzedCount: number;
  escalatedCount: number;
  suggestedArticles: SuggestedArticle[];
  botImprovements: BotImprovement[];
}

export function AiCoachPanel() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CoachReport | null>(null);
  const [publishingIdx, setPublishingIdx] = useState<number | null>(null);
  const [publishedIdx, setPublishedIdx] = useState<Set<number>>(new Set());

  async function runAnalysis() {
    setLoading(true);
    setError(null);
    setPublishedIdx(new Set());
    try {
      const res = await fetch('/api/admin/ai-coach', { method: 'POST' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error || 'Impossible d’analyser les conversations.');
      } else {
        setReport(j as CoachReport);
      }
    } catch {
      setError('Erreur réseau lors de l’analyse.');
    } finally {
      setLoading(false);
    }
  }

  async function publishArticle(art: SuggestedArticle, idx: number) {
    setPublishingIdx(idx);
    try {
      const res = await fetch('/api/admin/articles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: art.title,
          category: art.category || 'Support',
          tags: ['coach-ia'],
          audiences: Array.isArray(art.audiences) && art.audiences.length > 0 ? art.audiences : ['all'],
          content: art.content
        })
      });
      if (res.ok) {
        setPublishedIdx((prev) => new Set(prev).add(idx));
      } else {
        const j = await res.json().catch(() => ({}));
        setError(j.error || 'Impossible de publier cet article.');
      }
    } catch {
      setError('Erreur réseau lors de la publication.');
    } finally {
      setPublishingIdx(null);
    }
  }

  return (
    <div className="space-y-4">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-aurora-300/60 bg-white p-5 shadow-card">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
            <Icon name="sparkles" className="h-4 w-4 text-aurora-600" />
            <span>Coach IA · Analyse des conversations &amp; Enrichissement du bot</span>
          </h3>
          <p className="mt-1 text-xs text-ink-500">
            Analyse vos 30 derniers jours de conversations (escalades et réponses de vos conseillers) pour détecter ce
            qui manque à Lumi et rédiger automatiquement les nouveaux articles de base de connaissances à publier en 1 clic.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={runAnalysis}
          className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl bg-lagoon-600 px-4 text-xs font-semibold text-white shadow-card transition hover:bg-lagoon-500 disabled:opacity-50"
        >
          <Icon name="sparkles" className="h-4 w-4" />
          <span>{loading ? 'Analyse en cours…' : report ? 'Relancer l’analyse' : 'Analyser mes conversations'}</span>
        </button>
      </section>

      {error && (
        <div role="alert" className="rounded-xl border border-coral-300 bg-coral-50 px-4 py-3 text-xs font-medium text-coral-600">
          {error}
        </div>
      )}

      {report && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-mist-200 bg-white p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-ink">Synthèse de l’analyse</p>
              <span className="rounded-full bg-mist-100 px-2.5 py-0.5 text-2xs font-semibold text-ink-600">
                {report.analyzedCount} conversations analysées · {report.escalatedCount} escaladées
              </span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-700">{report.summary}</p>
          </section>

          {/* Articles suggérés prêts à publier en 1 clic */}
          <section className="space-y-3 rounded-2xl border border-mist-200 bg-white p-5 shadow-card">
            <div>
              <h4 className="text-sm font-bold text-ink">📚 Articles recommandés pour la base de connaissances</h4>
              <p className="text-xs text-ink-500">
                Rédigés à partir des vraies questions posées et des réponses de vos conseillers. Cliquez pour publier et indexer.
              </p>
            </div>
            {report.suggestedArticles.length === 0 ? (
              <p className="rounded-xl bg-mist-50 p-4 text-xs text-ink-500">
                Aucun nouvel article manquant détecté sur cette période.
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {report.suggestedArticles.map((art, idx) => {
                  const isPublished = publishedIdx.has(idx);
                  return (
                    <div key={idx} className="flex flex-col justify-between rounded-xl border border-mist-200 bg-mist-50/50 p-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-lagoon-50 px-2 py-0.5 text-[10px] font-semibold text-lagoon-700">
                            {art.category || 'Support'}
                          </span>
                          {(art.audiences ?? ['all']).map((a) => (
                            <span key={a} className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-ink-500 border border-mist-200">
                              {a === 'all' ? 'Tous' : a}
                            </span>
                          ))}
                        </div>
                        <p className="text-xs font-bold text-ink">{art.title}</p>
                        {art.reason && <p className="text-[11px] italic text-ink-500">{art.reason}</p>}
                        <p className="mt-1 whitespace-pre-wrap rounded-lg border border-mist-200 bg-white p-2.5 text-[11px] leading-relaxed text-ink-700">
                          {art.content}
                        </p>
                      </div>
                      <div className="mt-3 flex justify-end">
                        <button
                          type="button"
                          disabled={isPublished || publishingIdx === idx}
                          onClick={() => publishArticle(art, idx)}
                          className={cn(
                            'inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition',
                            isPublished
                              ? 'bg-lagoon-50 text-lagoon-700'
                              : 'bg-ink-900 text-white hover:bg-ink-800 disabled:opacity-50'
                          )}
                        >
                          <Icon name={isPublished ? 'check' : 'plus'} className="h-3.5 w-3.5" />
                          <span>
                            {isPublished
                              ? 'Publié dans la base ✓'
                              : publishingIdx === idx
                                ? 'Publication…'
                                : 'Publier dans la base'}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Améliorations de règles et consignes */}
          {report.botImprovements.length > 0 && (
            <section className="space-y-2.5 rounded-2xl border border-mist-200 bg-white p-5 shadow-card">
              <h4 className="text-sm font-bold text-ink">⚡ Améliorations recommandées pour Studio Lumi</h4>
              <div className="space-y-2">
                {report.botImprovements.map((imp, i) => (
                  <div key={i} className="rounded-xl border border-mist-200 bg-mist-50/70 px-3.5 py-2.5 text-xs">
                    <p className="font-bold text-ink">{imp.title}</p>
                    <p className="mt-0.5 text-ink-600">{imp.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
