'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { InstallGuidePanel } from './install-guide';
import { PrechatPanel } from './prechat';
import { TriggersPanel } from './triggers';

type SubTab = 'install' | 'prechat' | 'triggers';

const SUB_TABS: Array<{ key: SubTab; label: string }> = [
  { key: 'install', label: '🧩 Script & Vérification' },
  { key: 'prechat', label: '🪪 Identification pré-chat' },
  { key: 'triggers', label: '📣 Messages proactifs' }
];

export function WidgetHub({ initialTab = 'install' }: { initialTab?: SubTab }) {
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

      {sub === 'install' && <InstallGuidePanel />}
      {sub === 'prechat' && <PrechatPanel />}
      {sub === 'triggers' && <TriggersPanel />}
    </div>
  );
}
