'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { TeamPanel } from './team';
import { BusinessHoursForm } from './business-hours';
import { AbsencesPanel } from './absences';
import { RoutingPanel } from './routing';

type SubTab = 'members' | 'hours' | 'absences' | 'routing';

const SUB_TABS: Array<{ key: SubTab; label: string }> = [
  { key: 'members', label: '👥 Conseillers & Rôles' },
  { key: 'hours', label: '🕒 Horaires d’ouverture' },
  { key: 'absences', label: '📅 Absences' },
  { key: 'routing', label: '🔀 Routage & Escalade' }
];

export function TeamHub({ selfId, initialTab = 'members' }: { selfId: string; initialTab?: SubTab }) {
  const [sub, setSub] = useState<SubTab>(initialTab);

  return (
    <div className="space-y-4">
      <div className="inline-flex flex-wrap rounded-xl border border-mist-200 bg-white p-1 shadow-card">
        {SUB_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSub(t.key)}
            className={cn(
              'rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
              sub === t.key ? 'bg-ink-900 text-white shadow-card' : 'text-ink-600 hover:text-ink'
            )}
          >
            {t.label}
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
