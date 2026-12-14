'use client';

/**
 * Sélecteur de portée multi-bots réutilisable pour la Base de connaissances et les Workflows.
 * Respecte le système de design Lumen et la mutualisation dynamique (zéro duplication).
 */

import { Badge } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';

export interface ScopeBrandOption {
  id: string;
  name: string;
  primary_color: string;
  status?: string;
  bots: Array<{
    id: string;
    name: string;
    display_name: string;
    status?: string;
  }>;
}

export interface LinkedBotSummary {
  id: string;
  name: string;
  display_name: string;
  brand_id: string;
  brand_name: string;
  brand_color: string;
}

export function ResourceScopeBadges({
  scope,
  bots,
  compact = false
}: {
  scope?: 'global' | 'scoped' | string;
  bots?: LinkedBotSummary[];
  compact?: boolean;
}) {
  if (scope === 'global') {
    return (
      <Badge tone="info" dot>
        Tous les bots
      </Badge>
    );
  }

  const list = bots ?? [];
  if (list.length === 0) {
    return (
      <Badge tone="danger">
        Aucun bot associé
      </Badge>
    );
  }

  const maxShow = compact ? 2 : 3;
  const visible = list.slice(0, maxShow);
  const rest = list.length - visible.length;

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {visible.map((b) => (
        <Badge key={b.id} tone="neutral">
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: b.brand_color || '#0B7A6E' }}
            aria-hidden
          />
          <span className="max-w-[140px] truncate">
            {b.display_name || b.name}
          </span>
        </Badge>
      ))}
      {rest > 0 && (
        <Badge tone="neutral">+{rest}</Badge>
      )}
    </span>
  );
}

export function BotScopeSelector({
  scope,
  botIds,
  brands,
  onChange,
  disabled = false,
  resourceLabel = 'cette ressource'
}: {
  scope: 'global' | 'scoped';
  botIds: string[];
  brands: ScopeBrandOption[];
  onChange: (next: { scope: 'global' | 'scoped'; botIds: string[] }) => void;
  disabled?: boolean;
  resourceLabel?: string;
}) {
  const selectedSet = new Set(botIds);
  const totalBotsCount = brands.reduce((acc, br) => acc + br.bots.length, 0);

  function setMode(nextScope: 'global' | 'scoped') {
    if (nextScope === 'global') {
      onChange({ scope: 'global', botIds });
    } else {
      // Si aucun bot n'était sélectionné et qu'un seul bot existe, on le pré-sélectionne par confort.
      const allBots = brands.flatMap((b) => b.bots);
      const nextIds = botIds.length > 0 ? botIds : allBots.length === 1 ? [allBots[0].id] : [];
      onChange({ scope: 'scoped', botIds: nextIds });
    }
  }

  function toggleBot(botId: string) {
    const next = new Set(selectedSet);
    if (next.has(botId)) next.delete(botId);
    else next.add(botId);
    onChange({ scope: 'scoped', botIds: Array.from(next) });
  }

  function toggleBrandAll(brand: ScopeBrandOption) {
    const brandBotIds = brand.bots.map((b) => b.id);
    if (brandBotIds.length === 0) return;
    const allSelected = brandBotIds.every((id) => selectedSet.has(id));
    const next = new Set(selectedSet);
    for (const id of brandBotIds) {
      if (allSelected) next.delete(id);
      else next.add(id);
    }
    onChange({ scope: 'scoped', botIds: Array.from(next) });
  }

  return (
    <div className="space-y-3 rounded-xl border border-mist-200 bg-mist-50/70 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-ink">Portée & partage multi-bots</p>
          <p className="text-2xs text-ink-500">
            Mutualisation dynamique : toute modification sur {resourceLabel} s’applique automatiquement aux bots associés sans duplication.
          </p>
        </div>
        {scope === 'scoped' && (
          <Badge tone={selectedSet.size > 0 ? 'success' : 'warning'}>
            {selectedSet.size} / {totalBotsCount} bot{totalBotsCount > 1 ? 's' : ''}
          </Badge>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setMode('scoped')}
          className={cn(
            'flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition',
            scope === 'scoped'
              ? 'border-lagoon-500 bg-white shadow-card ring-2 ring-lagoon-500/15'
              : 'border-mist-200 bg-white/60 hover:border-mist-300'
          )}
        >
          <span
            className={cn(
              'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
              scope === 'scoped' ? 'border-lagoon-600 bg-lagoon-600 text-white' : 'border-mist-400 bg-white'
            )}
          >
            {scope === 'scoped' && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-ink">Bots sélectionnés</span>
            <span className="block text-2xs text-ink-500">
              Restreindre à un ou plusieurs bots précis (cloisonnement strict).
            </span>
          </span>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => setMode('global')}
          className={cn(
            'flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition',
            scope === 'global'
              ? 'border-aurora-500 bg-white shadow-card ring-2 ring-aurora-500/15'
              : 'border-mist-200 bg-white/60 hover:border-mist-300'
          )}
        >
          <span
            className={cn(
              'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
              scope === 'global' ? 'border-aurora-600 bg-aurora-600 text-white' : 'border-mist-400 bg-white'
            )}
          >
            {scope === 'global' && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-ink">Tous les bots (partage global)</span>
            <span className="block text-2xs text-ink-500">
              Disponible pour tous les bots actuels et futurs de toutes les marques.
            </span>
          </span>
        </button>
      </div>

      {scope === 'scoped' && (
        <div className="space-y-2 pt-1">
          {brands.length === 0 ? (
            <p className="text-xs text-ink-500">Aucune marque configurée.</p>
          ) : (
            brands.map((brand) => {
              const allChecked = brand.bots.length > 0 && brand.bots.every((b) => selectedSet.has(b.id));
              return (
                <div
                  key={brand.id}
                  className="rounded-lg border border-mist-200 bg-white px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2 pb-1.5">
                    <span className="flex items-center gap-2 text-xs font-semibold text-ink">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: brand.primary_color || '#0B7A6E' }}
                      />
                      <span>{brand.name}</span>
                    </span>
                    {brand.bots.length > 1 && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleBrandAll(brand)}
                        className="text-2xs font-medium text-lagoon-700 hover:underline disabled:opacity-50"
                      >
                        {allChecked ? 'Tout désélectionner' : 'Toute la marque'}
                      </button>
                    )}
                  </div>

                  {brand.bots.length === 0 ? (
                    <p className="text-2xs text-ink-400">Aucun assistant rattaché à cette marque.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {brand.bots.map((bot) => {
                        const checked = selectedSet.has(bot.id);
                        return (
                          <button
                            key={bot.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => toggleBot(bot.id)}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition',
                              checked
                                ? 'border-lagoon-500 bg-lagoon-50 text-lagoon-700'
                                : 'border-mist-200 bg-mist-50 text-ink-600 hover:border-mist-300'
                            )}
                          >
                            <Icon
                              name={checked ? 'check' : 'plus'}
                              className={cn('h-3 w-3', checked ? 'text-lagoon-600' : 'text-ink-400')}
                            />
                            <span>{bot.display_name || bot.name}</span>
                            {bot.status === 'inactive' && (
                              <span className="text-[10px] text-ink-400">(inactif)</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
          {selectedSet.size === 0 && (
            <p className="text-2xs text-coral-600">
              Sélectionnez au moins un bot, sans quoi {resourceLabel} ne sera utilisé par aucun assistant.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
