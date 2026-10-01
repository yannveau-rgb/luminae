'use client';

/**
 * Checklist de Configuration & Onboarding Client (Luminae Launchpad).
 * Guide pas-à-pas le nouveau client pour finaliser son déploiement en 7 étapes clés.
 */

import { useEffect, useState } from 'react';
import { Card } from './parts';
import { cn } from '@/lib/utils';

export interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  tabKey: string;
  isComplete: boolean;
}

export function OnboardingChecklist({ onNavigateTab }: { onNavigateTab: (tab: string) => void }) {
  const [completedSteps, setCompletedSteps] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Vérification de l'état réel des paramètres du workspace
    Promise.all([
      fetch('/api/admin/bot-settings', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null),
      fetch('/api/admin/articles', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null),
      fetch('/api/admin/agents', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null)
    ])
      .then(([botData, articlesData, agentsData]) => {
        const completed: string[] = [];

        // 1. Identité entreprise
        if (botData?.settings?.company_name || botData?.settings?.bot_name) {
          completed.push('identity');
        }

        // 2. Base de connaissances
        if (Array.isArray(articlesData?.articles) && articlesData.articles.length > 0) {
          completed.push('kb');
        }

        // 3. IA & Messages
        if (botData?.settings?.welcome_message && botData?.settings?.brand_vibe) {
          completed.push('ai');
        }

        // 4. Équipe
        if (Array.isArray(agentsData?.agents) && agentsData.agents.length >= 1) {
          completed.push('team');
        }

        // 5. Installation widget
        if (localStorage.getItem('luminae_install_verified') === 'true') {
          completed.push('install');
        }

        // 6. Test conversationnel
        if (localStorage.getItem('luminae_test_completed') === 'true') {
          completed.push('test');
        }

        setCompletedSteps(completed);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const STEPS: OnboardingStep[] = [
    {
      id: 'identity',
      title: '1. Configurer votre identité & marque',
      description: 'Nom de l’entreprise, logo et couleur d’accent de votre widget.',
      tabKey: 'bot',
      isComplete: completedSteps.includes('identity')
    },
    {
      id: 'kb',
      title: '2. Alimenter vos connaissances',
      description: 'Ajoutez votre FAQ, vos articles de support ou importez votre documentation.',
      tabKey: 'kb',
      isComplete: completedSteps.includes('kb')
    },
    {
      id: 'ai',
      title: '3. Configurer votre assistant IA',
      description: 'Ton de langage, ambiance de marque et comportement en cas d’incertitude.',
      tabKey: 'bot',
      isComplete: completedSteps.includes('ai')
    },
    {
      id: 'team',
      title: '4. Configurer votre équipe & horaires',
      description: 'Définissez vos horaires d’ouverture hebdomadaires et vos conseillers.',
      tabKey: 'hours',
      isComplete: completedSteps.includes('team')
    },
    {
      id: 'install',
      title: '5. Installer le widget sur votre site',
      description: 'Copiez le script et validez sa présence avec le vérificateur en direct.',
      tabKey: 'install',
      isComplete: completedSteps.includes('install')
    },
    {
      id: 'test',
      title: '6. Tester une première conversation',
      description: 'Envoyez un message pour éprouver la précision de réponse de l’IA.',
      tabKey: 'workflows',
      isComplete: completedSteps.includes('test')
    },
    {
      id: 'prod',
      title: '7. Passer en production',
      description: 'Activez vos déclencheurs proactifs et recevez vos vrais clients.',
      tabKey: 'triggers',
      isComplete: completedSteps.length >= 4
    }
  ];

  const totalSteps = STEPS.length;
  const completedCount = STEPS.filter((s) => s.isComplete).length;
  const progressPercent = Math.round((completedCount / totalSteps) * 100);

  if (loading) return null;

  // Si tout est terminé, afficher un bandeau discret de succès
  if (completedCount === totalSteps) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900 flex items-center justify-between mb-5 shadow-sm">
        <div className="flex items-center gap-2.5">
          <span className="text-xl">🎉</span>
          <div>
            <p className="font-bold">Espace Luminae 100% configuré et actif !</p>
            <p className="text-[11px] opacity-80">Votre assistant IA et vos conseillers sont prêts pour vos clients.</p>
          </div>
        </div>
        <button
          onClick={() => onNavigateTab('install')}
          className="rounded-xl bg-white px-3 py-1.5 font-semibold text-emerald-800 shadow-sm border border-emerald-200 hover:bg-emerald-50"
        >
          Voir le script
        </button>
      </div>
    );
  }

  return (
    <Card className="p-5 mb-5 space-y-4 border-lagoon-200 bg-gradient-to-br from-white via-white to-lagoon-50/20 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-mist-200 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg">🚀</span>
            <h3 className="font-display text-sm font-bold text-ink">
              Mise en service de votre espace Luminae
            </h3>
          </div>
          <p className="text-xs text-ink-500 mt-0.5">
            Suivez cette checklist pour être opérationnel en moins de 10 minutes.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-center">
          <span className="font-display text-xs font-bold text-lagoon-700">
            {completedCount} / {totalSteps} étapes
          </span>
          <div className="h-2 w-24 rounded-full bg-mist-200 overflow-hidden">
            <div
              className="h-full bg-lagoon-600 rounded-full transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {STEPS.map((step) => (
          <div
            key={step.id}
            onClick={() => onNavigateTab(step.tabKey)}
            className={cn(
              'flex items-start justify-between p-2.5 rounded-xl border transition cursor-pointer group',
              step.isComplete
                ? 'border-emerald-200 bg-emerald-50/40 hover:bg-emerald-50/70'
                : 'border-mist-200 bg-white hover:border-lagoon-300 hover:bg-mist-50'
            )}
          >
            <div className="space-y-0.5 pr-2">
              <p
                className={cn(
                  'text-xs font-bold transition',
                  step.isComplete ? 'text-emerald-900 line-through opacity-70' : 'text-ink group-hover:text-lagoon-700'
                )}
              >
                {step.title}
              </p>
              <p className="text-[11px] text-ink-500 line-clamp-1">{step.description}</p>
            </div>

            <span
              className={cn(
                'shrink-0 h-5 w-5 rounded-full flex items-center justify-center text-[10px] font-bold',
                step.isComplete
                  ? 'bg-emerald-500 text-white'
                  : 'border border-mist-300 text-mist-400 group-hover:border-lagoon-500 group-hover:text-lagoon-600'
              )}
            >
              {step.isComplete ? '✓' : '○'}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}
