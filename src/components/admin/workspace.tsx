'use client';

/**
 * Rendu unique des écrans d'administration (hubs unifiés, zéro doublon).
 */

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageChromeContext } from './page-chrome';
import { PageHeader } from '@/components/ui';
import { PanelBoundary } from '@/components/panel-boundary';
import { OverviewPanel } from './overview';
import { BrandsPanel } from './brands';
import { AgentStudio } from './agent-studio';
import { ArticlesPanel } from './articles';
import { ParcoursHub } from './parcours-hub';
import { TeamHub } from './team-hub';
import { WidgetHub } from './widget-hub';
import { IntegrationsPanel } from './integrations';
import { SecurityPanel } from './security';
import { StatsPanel } from './stats';
import { ContactsPanel } from './contacts';
import { CannedPanel } from '@/components/inbox/canned-panel';
import { groupOf, tabMeta, WIDE_TABS, type AdminTabKey } from '@/lib/navigation';
import type { Agent } from '@/lib/types';

export function AdminWorkspace({
  tab,
  rawTab,
  agent,
  onNavigate
}: {
  tab: AdminTabKey;
  /**
   * Clé brute de l'URL. Les alias (`agent-test`) sont résolus vers
   * `bot` pour la navigation ; on la garde pour ouvrir le bon sous-onglet.
   */
  rawTab?: string | null;
  agent: Agent;
  onNavigate: (tab: AdminTabKey) => void;
}) {
  const meta = tabMeta(tab);
  const group = groupOf(tab);
  const wide = WIDE_TABS.has(tab);

  return (
    <PageChromeContext.Provider value={true}>
      <div className="w-full px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5 sm:px-6 sm:py-6">
        <div className={wide ? 'mx-auto w-full max-w-6xl' : 'mx-auto w-full max-w-3xl'}>
          <PageHeader eyebrow={group?.label ?? 'Pilotage'} title={meta.label} description={meta.description} />
          <div className="mt-5">
            <PanelBoundary key={rawTab ?? tab} onReset={() => onNavigate('overview')}>
              <Panel tab={rawTab === 'agent-test' ? 'agent-test' : tab} agent={agent} onNavigate={onNavigate} />
            </PanelBoundary>
          </div>
        </div>
      </div>
    </PageChromeContext.Provider>
  );
}

function Panel({
  tab,
  agent,
  onNavigate
}: {
  tab: AdminTabKey;
  agent: Agent;
  onNavigate: (tab: AdminTabKey) => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlBotId = searchParams?.get('botId') ?? undefined;
  switch (tab as AdminTabKey | 'guide') {
    case 'overview':
    case 'health':
      return <OverviewPanel onNavigate={(t) => onNavigate(t as AdminTabKey)} />;
    case 'brands':
      return (
        <BrandsPanel
          onOpenBot={(botId) => router.push(`/admin?tab=bot&botId=${encodeURIComponent(botId)}`)}
          onOpenStats={(brandId) => router.push(`/admin?tab=stats&brandId=${encodeURIComponent(brandId)}`)}
        />
      );
    case 'bot':
      return <AgentStudio onNavigate={(t) => onNavigate(t as AdminTabKey)} />;
    case 'agent-test':
      return <AgentStudio onNavigate={(t) => onNavigate(t as AdminTabKey)} initialMode="test" />;
    case 'workflows':
      return <ParcoursHub initialBotId={urlBotId} />;
    case 'kb':
      return <ArticlesPanel initialBotId={urlBotId} />;
    case 'canned':
      return <CannedPanel agent={agent} variant="inline" />;
    case 'contacts':
      return <ContactsPanel />;
    case 'install':
      return <WidgetHub initialTab="install" />;
    case 'prechat':
      return <WidgetHub initialTab="prechat" />;
    case 'triggers':
      return <WidgetHub initialTab="triggers" />;
    case 'integrations':
      return <IntegrationsPanel />;
    case 'webhooks':
      return <IntegrationsPanel initialTab="webhooks" />;
    case 'team':
      return <TeamHub selfId={agent.id} initialTab="members" />;
    case 'hours':
      return <TeamHub selfId={agent.id} initialTab="hours" />;
    case 'absences':
      return <TeamHub selfId={agent.id} initialTab="absences" />;
    case 'routing':
      return <TeamHub selfId={agent.id} initialTab="routing" />;
    case 'stats':
      return <StatsPanel />;
    case 'security':
      return <SecurityPanel />;
    case 'guide':
      return <GuideRedirect />;
    default:
      return null;
  }
}

function GuideRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/guide');
  }, [router]);
  return (
    <div className="rounded-xl border border-mist-200 bg-white p-6 text-sm text-ink-600 shadow-card">
      <p className="mb-3">Redirection vers le guide et les nouveautés…</p>
      <Link href="/guide" className="font-semibold text-lagoon-700 hover:underline">
        Ouvrir le guide et les nouveautés →
      </Link>
    </div>
  );
}
