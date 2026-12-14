'use client';

/**
 * Coach IA — Analyseur de conversations & Enrichissement du bot (design Lumen) :
 * Scanne les conversations récentes (jusqu'à 15 échanges) et propose des articles
 * prêts à publier (aperçu compact + lecture complète en modale) et des pistes d'amélioration.
 */

import { useState } from 'react';
import { Icon } from '@/components/icons';
import { Badge, Button, Card, Modal, Notice } from '@/components/ui';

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

export function AiCoachPanel({ botId, brandId }: { botId?: string | null; brandId?: string | null } = {}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<CoachReport | null>(null);
  const [publishingIdx, setPublishingIdx] = useState<number | null>(null);
  const [publishedIdx, setPublishedIdx] = useState<Set<number>>(new Set());
  const [previewArticle, setPreviewArticle] = useState<{ art: SuggestedArticle; idx: number } | null>(null);

  async function runAnalysis() {
    setLoading(true);
    setError(null);
    setPublishedIdx(new Set());
    try {
      const res = await fetch('/api/admin/ai-coach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(botId ? { botId } : {}),
          ...(brandId ? { brandId } : {})
        })
      });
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
          scope: 'scoped',
          ...(botId ? { bot_ids: [botId] } : {}),
          content: art.content
        })
      });
      if (res.ok) {
        setPublishedIdx((prev) => new Set(prev).add(idx));
        setPreviewArticle(null);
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
      <Card className="flex flex-col gap-4 border-aurora-300/60 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Icon name="sparkles" className="h-4 w-4 text-aurora-600" />
            <span>Coach IA · Amélioration continue</span>
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-500">
            Analyse vos conversations récentes (jusqu’à 15 échanges escaladés ou traités) pour suggérer de nouveaux
            articles à publier dans votre base de connaissances.
          </p>
        </div>
        <Button type="button" variant="primary" loading={loading} disabled={loading} onClick={runAnalysis} className="shrink-0">
          <Icon name="sparkles" className="h-3.5 w-3.5" />
          <span>{loading ? 'Analyse en cours…' : report ? 'Relancer l’analyse' : 'Analyser les conversations'}</span>
        </Button>
      </Card>

      {error && <Notice kind="error">{error}</Notice>}

      {report && (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-ink">Synthèse</p>
              <Badge tone="neutral">
                {report.analyzedCount} analysées · {report.escalatedCount} escaladées
              </Badge>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-700">{report.summary}</p>
          </Card>

          <Card className="space-y-3 p-5">
            <div className="flex items-center gap-2">
              <Icon name="knowledge" className="h-4 w-4 text-lagoon-600" />
              <h4 className="text-sm font-semibold text-ink">Articles recommandés</h4>
            </div>
            {report.suggestedArticles.length === 0 ? (
              <p className="rounded-lg bg-mist-50 p-4 text-xs text-ink-500">
                Aucun nouvel article manquant détecté sur cet échantillon.
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {report.suggestedArticles.map((art, idx) => {
                  const isPublished = publishedIdx.has(idx);
                  return (
                    <div key={idx} className="flex flex-col justify-between rounded-xl border border-mist-200 bg-mist-50/60 p-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="success">{art.category || 'Support'}</Badge>
                          {(art.audiences ?? ['all']).map((a) => (
                            <Badge key={a} tone="neutral">
                              {a === 'all' ? 'Tous' : a}
                            </Badge>
                          ))}
                        </div>
                        <p className="text-ui font-semibold text-ink">{art.title}</p>
                        {art.reason && <p className="text-2xs text-ink-500">{art.reason}</p>}
                        <p className="line-clamp-3 whitespace-pre-wrap rounded-lg border border-mist-200 bg-white p-2.5 text-xs leading-relaxed text-ink-700">
                          {art.content}
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-end gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setPreviewArticle({ art, idx })}
                        >
                          Lire
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={isPublished ? 'secondary' : 'primary'}
                          disabled={isPublished || publishingIdx === idx}
                          loading={publishingIdx === idx}
                          onClick={() => publishArticle(art, idx)}
                        >
                          <Icon name={isPublished ? 'check' : 'plus'} className="h-3.5 w-3.5" />
                          <span>{isPublished ? 'Publié' : 'Publier'}</span>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {report.botImprovements.length > 0 && (
            <Card className="space-y-2.5 p-5">
              <div className="flex items-center gap-2">
                <Icon name="workflow" className="h-4 w-4 text-aurora-600" />
                <h4 className="text-sm font-semibold text-ink">Pistes d’amélioration</h4>
              </div>
              <div className="space-y-2">
                {report.botImprovements.map((imp, i) => (
                  <div key={i} className="rounded-lg border border-mist-200 bg-mist-50/70 px-3.5 py-2.5 text-xs">
                    <p className="font-semibold text-ink">{imp.title}</p>
                    <p className="mt-0.5 text-ink-600">{imp.detail}</p>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      <Modal
        open={Boolean(previewArticle)}
        onClose={() => setPreviewArticle(null)}
        title={previewArticle?.art.title ?? ''}
        description={previewArticle?.art.reason}
        footer={
          previewArticle ? (
            <>
              <Button size="sm" onClick={() => setPreviewArticle(null)}>
                Fermer
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={publishedIdx.has(previewArticle.idx) || publishingIdx === previewArticle.idx}
                loading={publishingIdx === previewArticle.idx}
                onClick={() => publishArticle(previewArticle.art, previewArticle.idx)}
              >
                <Icon name="plus" className="h-3.5 w-3.5" />
                {publishedIdx.has(previewArticle.idx) ? 'Déjà publié' : 'Publier dans la base'}
              </Button>
            </>
          ) : null
        }
      >
        <div className="whitespace-pre-wrap text-xs leading-relaxed text-ink-700">
          {previewArticle?.art.content}
        </div>
      </Modal>
    </div>
  );
}
