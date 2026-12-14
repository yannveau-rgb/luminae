'use client';

/**
 * Bandeau de lecture hiérarchique à 3 niveaux (Vue globale / Par marque / Par bot)
 * partagé entre la Vue d'ensemble et les Statistiques détaillées.
 */

import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';

export type AnalyticsLevel = 'global' | 'brand' | 'bot';

export interface AnalyticsBrandOption {
  id: string;
  name: string;
  primary_color: string;
  bots: Array<{
    id: string;
    name: string;
    display_name: string;
  }>;
}

export function resolveLevel(brandId: string | null, botId: string | null): AnalyticsLevel {
  if (botId) return 'bot';
  if (brandId) return 'brand';
  return 'global';
}

export function AnalyticsScopeBar({
  brands,
  brandId,
  botId,
  onChange
}: {
  brands: AnalyticsBrandOption[];
  brandId: string | null;
  botId: string | null;
  onChange: (next: { brandId: string | null; botId: string | null }) => void;
}) {
  const level = resolveLevel(brandId, botId);
  const selectedBrand = brands.find((b) => b.id === brandId) ?? null;
  const availableBots = selectedBrand
    ? selectedBrand.bots.map((bt) => ({ ...bt, brandId: selectedBrand.id, brandName: selectedBrand.name }))
    : brands.flatMap((b) => b.bots.map((bt) => ({ ...bt, brandId: b.id, brandName: b.name })));

  function selectLevel(next: AnalyticsLevel) {
    if (next === 'global') {
      onChange({ brandId: null, botId: null });
      return;
    }
    if (next === 'brand') {
      const targetBrand = brandId ?? brands[0]?.id ?? null;
      onChange({ brandId: targetBrand, botId: null });
      return;
    }
    const targetBrand = brandId ?? brands[0]?.id ?? null;
    const brandObj = brands.find((b) => b.id === targetBrand) ?? brands[0];
    const targetBot = botId ?? brandObj?.bots[0]?.id ?? null;
    onChange({ brandId: brandObj?.id ?? targetBrand, botId: targetBot });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-mist-200 bg-white px-3.5 py-2.5 shadow-card">
      <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
        <span className="text-2xs font-semibold uppercase tracking-wider text-ink-400">Lecture :</span>
        <div className="grid w-full grid-cols-3 rounded-lg border border-mist-200 bg-mist-50 p-0.5 sm:inline-flex sm:w-auto">
          {(
            [
              { key: 'global', label: 'Vue globale' },
              { key: 'brand', label: 'Par marque' },
              { key: 'bot', label: 'Par bot' }
            ] as const
          ).map((item) => {
            const active = level === item.key;
            const disabled =
              (item.key === 'brand' && brands.length === 0) ||
              (item.key === 'bot' && availableBots.length === 0);
            return (
              <button
                key={item.key}
                type="button"
                disabled={disabled}
                onClick={() => selectLevel(item.key)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40',
                  active ? 'bg-lagoon-600 text-white shadow-card' : 'text-ink-600 hover:bg-white hover:text-ink'
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        {(level === 'brand' || level === 'bot') && brands.length > 0 && (
          <div className="flex w-full items-center gap-1.5 sm:w-auto">
            {selectedBrand && (
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: selectedBrand.primary_color || '#0B7A6E' }}
                aria-hidden
              />
            )}
            <select
              aria-label="Sélectionner une marque"
              value={brandId ?? ''}
              onChange={(e) => {
                const nextBrand = e.target.value || null;
                if (level === 'bot') {
                  const firstBot = brands.find((b) => b.id === nextBrand)?.bots[0]?.id ?? null;
                  onChange({ brandId: nextBrand, botId: firstBot });
                } else {
                  onChange({ brandId: nextBrand, botId: null });
                }
              }}
              className="h-8 w-full max-w-full min-w-0 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500 sm:w-auto"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {level === 'bot' && availableBots.length > 0 && (
          <select
            aria-label="Sélectionner un assistant"
            value={botId ?? ''}
            onChange={(e) => {
              const nextBot = e.target.value || null;
              const owner = brands.find((b) => b.bots.some((bt) => bt.id === nextBot));
              onChange({ brandId: owner?.id ?? brandId, botId: nextBot });
            }}
            className="h-8 w-full max-w-full min-w-0 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500 sm:w-auto"
          >
            {availableBots.map((bt) => (
              <option key={bt.id} value={bt.id}>
                {bt.display_name || bt.name}
              </option>
            ))}
          </select>
        )}

        {(brandId || botId) && (
          <button
            type="button"
            onClick={() => onChange({ brandId: null, botId: null })}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-2xs font-medium text-ink-500 hover:bg-mist-100 hover:text-ink"
          >
            <Icon name="close" className="h-3 w-3" />
            Vue globale
          </button>
        )}
      </div>
    </div>
  );
}
