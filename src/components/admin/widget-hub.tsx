'use client';

import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { Notice } from '@/components/ui';
import { InstallGuidePanel } from './install-guide';
import { PrechatPanel } from './prechat';
import { TriggersPanel } from './triggers';

type SubTab = 'install' | 'prechat' | 'triggers';

const SUB_TABS: Array<{ key: SubTab; label: string }> = [
  { key: 'install', label: 'Script & Vérification' },
  { key: 'prechat', label: 'Identification pré-chat' },
  { key: 'triggers', label: 'Messages proactifs' }
];

interface HubBrand {
  id: string;
  name: string;
  primary_color: string;
  bots: Array<{ id: string; name: string; display_name: string; is_default: boolean }>;
  sites: Array<{
    id: string;
    name: string;
    domain: string;
    bot_id: string;
    public_key: string;
    is_active: boolean;
    verified_at?: string | null;
    allowed_origins?: string[];
  }>;
}

export function WidgetHub({ initialTab = 'install' }: { initialTab?: SubTab }) {
  const [sub, setSub] = useState<SubTab>(initialTab);
  const [brands, setBrands] = useState<HubBrand[]>([]);
  const [brandId, setBrandId] = useState<string>('');
  const [botId, setBotId] = useState<string>('');
  const [siteId, setSiteId] = useState<string>('');

  useEffect(() => {
    fetch('/api/admin/brands', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const list: HubBrand[] = j?.brands ?? [];
        setBrands(list);
        if (list.length > 0) {
          const defBrand = list.find((b) => b.bots.some((bt) => bt.is_default)) ?? list[0];
          setBrandId(defBrand.id);
          const defBot = defBrand.bots.find((bt) => bt.is_default) ?? defBrand.bots[0];
          if (defBot) setBotId(defBot.id);
          const defSite = defBrand.sites.find((s) => s.bot_id === defBot?.id) ?? defBrand.sites[0];
          if (defSite) setSiteId(defSite.id);
        }
      })
      .catch(() => {});
  }, []);

  const currentBrand = useMemo(() => brands.find((b) => b.id === brandId) ?? null, [brands, brandId]);
  const brandBots = currentBrand?.bots ?? [];
  const brandSites = currentBrand?.sites ?? [];
  const activeSite = useMemo(
    () => brandSites.find((s) => s.id === siteId) ?? brandSites.find((s) => s.bot_id === botId) ?? brandSites[0] ?? null,
    [brandSites, siteId, botId]
  );

  function onSelectBrand(nextBrandId: string) {
    setBrandId(nextBrandId);
    const b = brands.find((x) => x.id === nextBrandId);
    const nextBot = b?.bots[0];
    setBotId(nextBot?.id ?? '');
    const nextSite = b?.sites.find((s) => s.bot_id === nextBot?.id) ?? b?.sites[0];
    setSiteId(nextSite?.id ?? '');
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid w-full grid-cols-1 gap-1 rounded-xl border border-mist-200 bg-white p-1 shadow-card sm:inline-flex sm:w-auto sm:flex-wrap">
          {SUB_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setSub(t.key)}
              className={cn(
                'min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition sm:min-h-0',
                sub === t.key ? 'bg-ink-900 text-white shadow-card' : 'text-ink-600 hover:text-ink'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {brands.length > 0 && (
          <div className="flex w-full flex-col gap-2 rounded-xl border border-mist-200 bg-white px-3 py-2 shadow-card sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:py-1.5">
            <select
              aria-label="Marque"
              value={brandId}
              onChange={(e) => onSelectBrand(e.target.value)}
              className="w-full min-w-0 rounded-lg border border-mist-300 bg-white px-2.5 py-1 text-xs font-medium text-ink outline-none focus:border-lagoon-500 sm:w-auto"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            {sub === 'install' ? (
              <select
                aria-label="Site / Point d’entrée"
                value={activeSite?.id ?? ''}
                onChange={(e) => {
                  setSiteId(e.target.value);
                  const st = brandSites.find((s) => s.id === e.target.value);
                  if (st) setBotId(st.bot_id);
                }}
                className="w-full min-w-0 rounded-lg border border-mist-300 bg-white px-2.5 py-1 text-xs font-medium text-ink outline-none focus:border-lagoon-500 sm:w-auto"
              >
                {brandSites.length === 0 ? (
                  <option value="">Aucun site configuré</option>
                ) : (
                  brandSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.domain})
                    </option>
                  ))
                )}
              </select>
            ) : (
              <select
                aria-label="Assistant"
                value={botId}
                onChange={(e) => setBotId(e.target.value)}
                className="w-full min-w-0 rounded-lg border border-mist-300 bg-white px-2.5 py-1 text-xs font-medium text-ink outline-none focus:border-lagoon-500 sm:w-auto"
              >
                {brandBots.map((bt) => (
                  <option key={bt.id} value={bt.id}>
                    {bt.name} ({bt.display_name})
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>

      {sub === 'install' && brandSites.length === 0 && currentBrand && (
        <Notice kind="warn" title={`Aucun site configuré pour ${currentBrand.name}`}>
          Ajoutez d’abord un site internet dans « Marques &amp; Assistants » pour obtenir sa clé d’intégration dédiée et restreindre ses origines autorisées.
        </Notice>
      )}

      {sub === 'install' && (
        <InstallGuidePanel
          siteId={activeSite?.id ?? null}
          siteKey={activeSite?.public_key ?? null}
          siteDomain={activeSite?.domain ?? null}
          siteVerifiedAt={activeSite?.verified_at ?? null}
          siteAllowedOrigins={activeSite?.allowed_origins ?? []}
          brandName={currentBrand?.name ?? null}
        />
      )}
      {sub === 'prechat' && <PrechatPanel botId={botId || null} />}
      {sub === 'triggers' && <TriggersPanel botId={botId || null} />}
    </div>
  );
}
