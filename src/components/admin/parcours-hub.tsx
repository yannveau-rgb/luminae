'use client';

/**
 * Écran unifié « Parcours » :
 * Regroupe au même endroit la liste unique de règles « Quand -> Alors »,
 * les scénarios visuels (FlowCanvas), les messages proactifs et les réactions aux horaires.
 */

import { useState } from 'react';
import { Tabs } from '@/components/ui';
import { RulesList } from './rules-list';
import { WorkflowsPanel } from './workflows';
import { TriggersPanel } from './triggers';
import { BusinessHoursForm } from './business-hours';

type ParcoursTab = 'rules' | 'scenarios' | 'proactive' | 'hours';

export function ParcoursHub({
  initialBotId,
  initialTab = 'rules'
}: {
  initialBotId?: string;
  initialTab?: ParcoursTab;
}) {
  const [tab, setTab] = useState<ParcoursTab>(initialTab);

  return (
    <div className="space-y-4">
      <Tabs<ParcoursTab>
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'rules', label: 'Règles « Quand → Alors »' },
          { key: 'scenarios', label: 'Scénarios visuels' },
          { key: 'proactive', label: 'Messages proactifs' },
          { key: 'hours', label: 'Horaires & Repli' }
        ]}
      />

      {tab === 'rules' && <RulesList initialBotId={initialBotId} />}
      {tab === 'scenarios' && <WorkflowsPanel initialBotId={initialBotId} />}
      {tab === 'proactive' && <TriggersPanel botId={initialBotId} />}
      {tab === 'hours' && <BusinessHoursForm />}
    </div>
  );
}
