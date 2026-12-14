'use client';

import { useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { cn } from '@/lib/utils';
import { TeamPanel } from './team';
import { BusinessHoursForm } from './business-hours';
import { AbsencesPanel } from './absences';
import { RoutingPanel } from './routing';

type SubTab = 'members' | 'hours' | 'absences' | 'routing';

const SUB_TABS: Array<{ key: SubTab; icon: IconName; label: string }> = [
  { key: 'members', icon: 'team', label: 'Conseillers & Rôles' },
  { key: 'hours', icon: 'clock', label: 'Horaires d’ouverture' },
  { key: 'absences', icon: 'calendar', label: 'Absences' },
  { key: 'routing', icon: 'routing', label: 'Routage & Escalade' }
];

export function TeamHub({ selfId, initialTab = 'members' }: { selfId: string; initialTab?: SubTab }) {
  const [sub, setSub] = useState<SubTab>(initialTab);

  return (
    <div className="space-y-4">
      <div className="grid w-full grid-cols-2 gap-1 rounded-xl border border-mist-200 bg-white p-1 shadow-card sm:inline-flex sm:w-auto sm:flex-wrap">
        {SUB_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSub(t.key)}
            className={cn(
              'inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition sm:min-h-0',
              sub === t.key ? 'bg-ink-900 text-white shadow-card' : 'text-ink-600 hover:text-ink'
            )}
          >
            <Icon name={t.icon} className="h-3.5 w-3.5" />
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {sub === 'members' && <TeamPanel selfId={selfId} />}
      {sub === 'hours' && <BusinessHoursForm />}
      {sub === 'absences' && <AbsencesPanel />}
      {sub === 'routing' && <RoutingPanel />}
    </div>
  );
}
