'use client';

/**
 * Rendu unique des écrans d'administration.
 *
 * Les deux coquilles historiques (`admin/shell.tsx` et `inbox/shell.tsx`)
 * dupliquaient ce rendu : un panneau ajouté dans l'une était oublié dans
 * l'autre. Il n'existe plus qu'un seul point d'entrée.
 */

import { PageChromeContext } from './page-chrome';
import { PageHeader } from '@/components/ui';
import { PanelBoundary } from '@/components/panel-boundary';
import { OverviewPanel } from './overview';
import { AgentStudio } from './agent-studio';
import { AgentTestPanel } from './agent-test';
import { ArticlesPanel } from './articles';
import { WorkflowsPanel } from './workflows';
import { RoutingPanel } from './routing';
import { TeamPanel } from './team';
import { AbsencesPanel } from './absences';
import { BusinessHoursForm } from './business-hours';
import { PrechatPanel } from './prechat';
import { TriggersPanel } from './triggers';
import { InstallGuidePanel } from './install-guide';
import { IntegrationsPanel } from './integrations';
import { WebhooksPanel } from './webhooks';
import { SecurityPanel } from './security';
import { SystemHealthPanel } from './system-health';
import { StatsPanel } from './stats';
import { CannedPanel } from '@/components/inbox/canned-panel';
import { groupOf, tabMeta, WIDE_TABS, type AdminTabKey } from '@/lib/navigation';
import type { Agent } from '@/lib/types';

export function AdminWorkspace({
  tab,
  agent,
  onNavigate
}: {
  tab: AdminTabKey;
  agent: Agent;
  onNavigate: (tab: AdminTabKey) => void;
}) {
  const meta = tabMeta(tab);
  const group = groupOf(tab);
  const wide = WIDE_TABS.has(tab);

  return (
    <PageChromeContext.Provider value={true}>
      <div
        className="w-full px-4 py-5 sm:px-6 sm:py-6"
        // Les formulaires restent sur une largeur de lecture confortable ;
        // les listes et graphiques occupent l'espace disponible.
      >
        <div className={wide ? 'mx-auto w-full max-w-6xl' : 'mx-auto w-full max-w-3xl'}>
          <PageHeader eyebrow={group?.label ?? 'Pilotage'} title={meta.label} description={meta.description} />
          <div className="mt-5">
            <PanelBoundary key={tab} onReset={() => onNavigate('overview')}>
              <Panel tab={tab} agent={agent} onNavigate={onNavigate} />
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
  switch (tab) {
    case 'overview':
      return <OverviewPanel onNavigate={(t) => onNavigate(t as AdminTabKey)} />;
    case 'bot':
      return <AgentStudio onNavigate={(t) => onNavigate(t as AdminTabKey)} />;
    case 'agent-test':
      return <AgentTestPanel onNavigate={onNavigate} />;
    case 'kb':
      return <ArticlesPanel />;
    case 'canned':
      return <CannedPanel agent={agent} variant="inline" />;
    case 'workflows':
      return <WorkflowsPanel />;
    case 'install':
      return <InstallGuidePanel />;
    case 'prechat':
      return <PrechatPanel />;
    case 'triggers':
      return <TriggersPanel />;
    case 'integrations':
      return <IntegrationsPanel />;
    case 'webhooks':
      return <WebhooksPanel />;
    case 'routing':
      return <RoutingPanel />;
    case 'hours':
      return <BusinessHoursForm />;
    case 'absences':
      return <AbsencesPanel />;
    case 'team':
      return <TeamPanel selfId={agent.id} />;
    case 'stats':
      return <StatsPanel />;
    case 'security':
      return <SecurityPanel />;
    case 'health':
      return <SystemHealthPanel />;
    default:
      return null;
  }
}
