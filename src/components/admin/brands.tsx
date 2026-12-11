'use client';

/**
 * Gestion des Marques, Sites internet (points d'entrée) et Assistants associés.
 * Design System « Lumen » uniquement.
 */

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Notice, Select, SkeletonList, Textarea } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';

interface BrandBotSummary {
  id: string;
  brand_id: string;
  name: string;
  display_name: string;
  status: 'active' | 'inactive' | 'archived';
  accent_color: string;
  is_default: boolean;
  tone?: string;
}

interface BrandSiteRow {
  id: string;
  brand_id: string;
  bot_id: string;
  name: string;
  domain: string;
  allowed_origins: string[];
  path_prefix: string | null;
  public_key: string;
  is_active: boolean;
  verified_at: string | null;
}

interface BrandRow {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  activity: string | null;
  logo_url: string | null;
  primary_color: string;
  status: 'active' | 'inactive' | 'archived';
  timezone: string;
  bots_count: number;
  active_bots_count: number;
  sites_count: number;
  conversations_30d: number;
  bots: BrandBotSummary[];
  sites: BrandSiteRow[];
}

const COLOR_SWATCHES = ['#0B7A6E', '#0F2233', '#2563EB', '#7C3AED', '#C7452F', '#9A5B00'];

export function BrandsPanel({
  onOpenBot,
  onOpenStats
}: {
  onOpenBot: (botId: string) => void;
  onOpenStats: (brandId: string) => void;
}) {
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'identity' | 'sites' | 'bots'>('sites');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);

  // Création marque
  const [createBrandOpen, setCreateBrandOpen] = useState(false);
  const [newBrandName, setNewBrandName] = useState('');
  const [newBrandActivity, setNewBrandActivity] = useState('');
  const [newBrandDesc, setNewBrandDesc] = useState('');
  const [newBrandColor, setNewBrandColor] = useState('#0B7A6E');
  const [creatingBrand, setCreatingBrand] = useState(false);

  // Édition marque sélectionnée
  const [editName, setEditName] = useState('');
  const [editSlug, setEditSlug] = useState('');
  const [editActivity, setEditActivity] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState('#0B7A6E');
  const [editLogo, setEditLogo] = useState('');
  const [editStatus, setEditStatus] = useState<'active' | 'inactive'>('active');
  const [savingBrand, setSavingBrand] = useState(false);

  // Création bot dans la marque
  const [createBotOpen, setCreateBotOpen] = useState(false);
  const [newBotName, setNewBotName] = useState('');
  const [newBotDisplayName, setNewBotDisplayName] = useState('');
  const [cloneFromBotId, setCloneFromBotId] = useState('');
  const [creatingBot, setCreatingBot] = useState(false);

  // Création / édition site
  const [siteModalOpen, setSiteModalOpen] = useState(false);
  const [editingSite, setEditingSite] = useState<BrandSiteRow | null>(null);
  const [siteName, setSiteName] = useState('');
  const [siteDomain, setSiteDomain] = useState('');
  const [siteOrigins, setSiteOrigins] = useState('');
  const [sitePrefix, setSitePrefix] = useState('');
  const [siteBotId, setSiteBotId] = useState('');
  const [savingSite, setSavingSite] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [appOrigin, setAppOrigin] = useState('');

  useEffect(() => {
    if (typeof window !== 'undefined') setAppOrigin(window.location.origin);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/brands', { cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j?.error ?? 'Impossible de charger les marques.' });
        return;
      }
      const list: BrandRow[] = (j.brands ?? []).map((b: BrandRow) => ({
        ...b,
        bots: Array.isArray(b.bots) ? b.bots : [],
        sites: (Array.isArray(b.sites) ? b.sites : []).map((s) => ({
          ...s,
          allowed_origins: Array.isArray(s.allowed_origins) ? s.allowed_origins : []
        }))
      }));
      setBrands(list);
      setSelectedId((prev) => (prev && list.some((b) => b.id === prev) ? prev : list[0]?.id ?? null));
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors du chargement des marques.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const selectedBrand = brands.find((b) => b.id === selectedId) ?? null;
  const brandSitesList = selectedBrand?.sites ?? [];
  const brandBotsList = selectedBrand?.bots ?? [];

  useEffect(() => {
    if (!selectedBrand) return;
    setEditName(selectedBrand.name);
    setEditSlug(selectedBrand.slug);
    setEditActivity(selectedBrand.activity ?? '');
    setEditDesc(selectedBrand.description ?? '');
    setEditColor(selectedBrand.primary_color || '#0B7A6E');
    setEditLogo(selectedBrand.logo_url ?? '');
    setEditStatus(selectedBrand.status === 'inactive' ? 'inactive' : 'active');
  }, [selectedBrand]);

  async function handleCreateBrand(e: React.FormEvent) {
    e.preventDefault();
    if (!newBrandName.trim() || creatingBrand) return;
    setCreatingBrand(true);
    setNotice(null);
    const res = await fetch('/api/admin/brands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newBrandName.trim(),
        activity: newBrandActivity.trim() || undefined,
        description: newBrandDesc.trim() || undefined,
        primary_color: newBrandColor
      })
    });
    const j = await res.json().catch(() => ({}));
    setCreatingBrand(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: j.error ?? 'Création impossible.' });
      return;
    }
    setCreateBrandOpen(false);
    setNewBrandName('');
    setNewBrandActivity('');
    setNewBrandDesc('');
    setNotice({ kind: 'ok', text: `Marque « ${j.brand.name} » créée.` });
    await load();
    setSelectedId(j.brand.id);
  }

  async function handleSaveBrand(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBrand || savingBrand) return;
    setSavingBrand(true);
    setNotice(null);
    const res = await fetch(`/api/admin/brands/${selectedBrand.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: editName.trim(),
        slug: editSlug.trim(),
        activity: editActivity.trim(),
        description: editDesc.trim(),
        primary_color: editColor,
        logo_url: editLogo.trim(),
        status: editStatus
      })
    });
    const j = await res.json().catch(() => ({}));
    setSavingBrand(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: j.error ?? 'Sauvegarde impossible.' });
      return;
    }
    setNotice({ kind: 'ok', text: 'Configuration de la marque enregistrée.' });
    await load();
  }

  async function handleArchiveOrDeleteBrand(archive: boolean) {
    if (!selectedBrand) return;
    setNotice(null);
    const res = await fetch(`/api/admin/brands/${selectedBrand.id}${archive ? '?archive=1' : ''}`, {
      method: 'DELETE'
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setNotice({ kind: 'warn', text: j.error ?? 'Action refusée.' });
      return;
    }
    setNotice({
      kind: 'ok',
      text: archive ? `Marque « ${selectedBrand.name} » archivée.` : `Marque « ${selectedBrand.name} » supprimée.`
    });
    setSelectedId(null);
    await load();
  }

  async function handleCreateBot(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBrand || !newBotName.trim() || creatingBot) return;
    setCreatingBot(true);
    setNotice(null);
    const res = await fetch('/api/admin/bots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        brand_id: selectedBrand.id,
        name: newBotName.trim(),
        display_name: newBotDisplayName.trim() || newBotName.trim(),
        cloneFromBotId: cloneFromBotId || undefined
      })
    });
    const j = await res.json().catch(() => ({}));
    setCreatingBot(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: j.error ?? 'Impossible de créer le bot.' });
      return;
    }
    setCreateBotOpen(false);
    setNewBotName('');
    setNewBotDisplayName('');
    setCloneFromBotId('');
    setNotice({ kind: 'ok', text: `Assistant « ${j.bot.name} » créé.` });
    await load();
  }

  async function toggleBotStatus(bot: BrandBotSummary) {
    const nextStatus = bot.status === 'active' ? 'inactive' : 'active';
    const res = await fetch(`/api/admin/bots/${bot.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus })
    });
    if (res.ok) {
      setNotice({
        kind: 'ok',
        text: nextStatus === 'active' ? `Bot « ${bot.name} » activé.` : `Bot « ${bot.name} » désactivé.`
      });
      await load();
    }
  }

  function openNewSiteModal() {
    if (!selectedBrand) return;
    setEditingSite(null);
    setSiteName('');
    setSiteDomain('');
    setSiteOrigins('');
    setSitePrefix('');
    setSiteBotId(selectedBrand.bots[0]?.id ?? '');
    setSiteModalOpen(true);
  }

  function openEditSiteModal(site: BrandSiteRow) {
    setEditingSite(site);
    setSiteName(site.name);
    setSiteDomain(site.domain);
    setSiteOrigins((site.allowed_origins ?? []).join('\n'));
    setSitePrefix(site.path_prefix ?? '');
    setSiteBotId(site.bot_id);
    setSiteModalOpen(true);
  }

  async function handleSaveSite(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedBrand || !siteName.trim() || !siteDomain.trim() || !siteBotId || savingSite) return;
    setSavingSite(true);
    setNotice(null);

    const payload = {
      name: siteName.trim(),
      domain: siteDomain.trim(),
      allowed_origins: siteOrigins,
      path_prefix: sitePrefix.trim() || null,
      bot_id: siteBotId
    };

    const url = editingSite ? `/api/admin/sites/${editingSite.id}` : `/api/admin/brands/${selectedBrand.id}/sites`;
    const method = editingSite ? 'PATCH' : 'POST';

    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const j = await res.json().catch(() => ({}));
    setSavingSite(false);
    if (!res.ok) {
      setNotice({ kind: 'error', text: j.error ?? 'Enregistrement du site impossible.' });
      return;
    }
    setSiteModalOpen(false);
    setNotice({ kind: 'ok', text: editingSite ? 'Site mis à jour.' : 'Site et clé publique créés.' });
    await load();
  }

  async function toggleSiteActive(site: BrandSiteRow) {
    const res = await fetch(`/api/admin/sites/${site.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: !site.is_active })
    });
    if (res.ok) await load();
  }

  async function regenerateSiteKey(site: BrandSiteRow) {
    const res = await fetch(`/api/admin/sites/${site.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ regenerate_key: true })
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: `Nouvelle clé générée pour ${site.name}. Mettez à jour votre balise script.` });
      await load();
    }
  }

  async function deleteSite(site: BrandSiteRow) {
    const res = await fetch(`/api/admin/sites/${site.id}`, { method: 'DELETE' });
    if (res.ok) {
      setNotice({ kind: 'ok', text: `Point d’entrée « ${site.name} » supprimé.` });
      await load();
    }
  }

  function copySnippet(site: BrandSiteRow) {
    const base = (appOrigin || 'https://votre-luminae.app').replace(/\/$/, '');
    const snippet = `<script src="${base}/embed.js"\n        data-luminae-src="${base}"\n        data-luminae-key="${site.public_key}"\n        async></script>`;
    navigator.clipboard?.writeText(snippet).then(() => {
      setCopiedId(site.id);
      setTimeout(() => setCopiedId(null), 2000);
    }).catch(() => {});
  }

  if (loading) return <SkeletonList count={4} />;

  const allBots = brands.flatMap((b) =>
    (b.bots ?? []).map((bt) => ({ ...bt, brandName: b.name }))
  );

  return (
    <div className="space-y-5">
      {notice && (
        <Notice kind={notice.kind}>
          {notice.text}
        </Notice>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Colonne gauche : liste des marques */}
        <div className="space-y-3 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Marques ({brands.length})</h2>
            <Button size="sm" variant="primary" onClick={() => setCreateBrandOpen(true)}>
              <Icon name="plus" className="h-3.5 w-3.5" />
              Nouvelle marque
            </Button>
          </div>

          {brands.length === 0 ? (
            <EmptyState
              icon={<Icon name="globe" className="h-5 w-5" />}
              title="Aucune marque configurée"
              description="Créez votre première marque pour associer des sites web et des assistants."
              action={
                <Button size="sm" variant="primary" onClick={() => setCreateBrandOpen(true)}>
                  Créer une marque
                </Button>
              }
            />
          ) : (
            <div className="space-y-2">
              {brands.map((brand) => {
                const selected = brand.id === selectedId;
                return (
                  <button
                    key={brand.id}
                    type="button"
                    onClick={() => setSelectedId(brand.id)}
                    className={cn(
                      'w-full rounded-xl border p-3.5 text-left transition-colors',
                      selected
                        ? 'border-lagoon-500 bg-lagoon-50/40 shadow-card'
                        : 'border-mist-300/70 bg-white hover:bg-mist-50'
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full border border-ink/10"
                          style={{ backgroundColor: brand.primary_color || '#0B7A6E' }}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink">{brand.name}</p>
                          <p className="truncate text-2xs text-ink-500">/{brand.slug}</p>
                        </div>
                      </div>
                      <Badge tone={brand.status === 'active' ? 'success' : 'neutral'}>
                        {brand.status === 'active' ? 'Active' : 'Inactive'}
                      </Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2 text-2xs text-ink-600">
                      <span>{brand.bots_count} bot{brand.bots_count > 1 ? 's' : ''}</span>
                      <span>·</span>
                      <span>{brand.sites_count} site{brand.sites_count > 1 ? 's' : ''}</span>
                      <span>·</span>
                      <span className="tabular-nums">{brand.conversations_30d} conv. (30j)</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Colonne droite : fiche marque */}
        <div className="lg:col-span-8">
          {selectedBrand ? (
            <Card className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-mist-200 pb-4">
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-sm font-semibold text-white"
                    style={{ backgroundColor: selectedBrand.primary_color || '#0B7A6E' }}
                  >
                    {selectedBrand.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-ink">{selectedBrand.name}</h3>
                      <Badge tone={selectedBrand.status === 'active' ? 'success' : 'neutral'}>
                        {selectedBrand.status === 'active' ? 'Active' : 'Inactive'}
                      </Badge>
                    </div>
                    <p className="text-xs text-ink-500">
                      {selectedBrand.activity || 'Aucune activité renseignée'} · Centre d’aide :{' '}
                      <code className="rounded bg-mist-100 px-1 py-0.5 text-2xs text-ink-700">
                        /aide?brand={selectedBrand.slug}
                      </code>
                    </p>
                  </div>
                </div>
                <Button size="sm" variant="secondary" onClick={() => onOpenStats(selectedBrand.id)}>
                  <Icon name="stats" className="h-3.5 w-3.5" />
                  Statistiques marque
                </Button>
              </div>

              {/* Sous-onglets fiche marque */}
              <div className="mt-4 flex flex-wrap gap-1.5 border-b border-mist-200 pb-3">
                {(
                  [
                    { key: 'sites', label: `Sites & Intégration (${brandSitesList.length})` },
                    { key: 'bots', label: `Assistants (${brandBotsList.length})` },
                    { key: 'identity', label: 'Identité & Paramètres' }
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setDetailTab(t.key)}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                      detailTab === t.key
                        ? 'bg-ink text-white'
                        : 'text-ink-600 hover:bg-mist-100 hover:text-ink'
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {/* Onglet 1 : Sites & Points d'entrée */}
              {detailTab === 'sites' && (
                <div className="mt-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-ink-600">
                      Chaque site web ou point d’entrée reçoit une clé publique unique (<code className="text-ink">data-luminae-key</code>)
                      et une liste blanche d’origines autorisées.
                    </p>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={brandBotsList.length === 0}
                      onClick={openNewSiteModal}
                    >
                      <Icon name="plus" className="h-3.5 w-3.5" />
                      Associer un site
                    </Button>
                  </div>

                  {brandBotsList.length === 0 && (
                    <Notice kind="warn">
                      Créez d’abord au moins un assistant pour cette marque avant d’associer un site internet.
                    </Notice>
                  )}

                  {brandSitesList.length === 0 ? (
                    <EmptyState
                      icon={<Icon name="code" className="h-5 w-5" />}
                      title="Aucun site associé"
                      description="Ajoutez le domaine de votre site pour générer sa balise d’intégration sécurisée."
                    />
                  ) : (
                    <div className="space-y-3">
                      {brandSitesList.map((site) => {
                        const bot = brandBotsList.find((b) => b.id === site.bot_id);
                        const origins = Array.isArray(site.allowed_origins) ? site.allowed_origins : [];
                        return (
                          <div
                            key={site.id}
                            className="rounded-lg border border-mist-200 bg-mist-50 p-3.5"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-semibold text-ink">{site.name}</span>
                                  <Badge tone={site.is_active ? 'success' : 'neutral'}>
                                    {site.is_active ? 'Actif' : 'Inactif'}
                                  </Badge>
                                  {site.verified_at && <Badge tone="info">Vérifié</Badge>}
                                </div>
                                <p className="text-xs text-ink-600">
                                  Domaine : <span className="font-medium text-ink">{site.domain}</span>
                                  {site.path_prefix && (
                                    <> · Chemin : <code className="text-ink">{site.path_prefix}</code></>
                                  )}
                                  {' · '}Bot cible :{' '}
                                  <span className="font-medium text-lagoon-700">{bot?.name ?? 'Bot inconnu'}</span>
                                </p>
                                <p className="text-2xs text-ink-500">
                                  Origines autorisées (CSP) :{' '}
                                  {origins.length > 0
                                    ? origins.join(', ')
                                    : 'Aucune origine configurée (aperçu local uniquement)'}
                                </p>
                                <p className="text-2xs text-ink-500">
                                  Clé publique :{' '}
                                  <code className="rounded bg-white px-1.5 py-0.5 text-ink">{site.public_key}</code>
                                </p>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <Button size="sm" variant="primary" onClick={() => copySnippet(site)}>
                                  <Icon name={copiedId === site.id ? 'check' : 'copy'} className="h-3.5 w-3.5" />
                                  {copiedId === site.id ? 'Copié' : 'Copier script'}
                                </Button>
                                <Button size="sm" variant="secondary" onClick={() => openEditSiteModal(site)}>
                                  <Icon name="edit" className="h-3.5 w-3.5" />
                                  Modifier
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => toggleSiteActive(site)}>
                                  {site.is_active ? 'Désactiver' : 'Activer'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  title="Régénérer la clé publique"
                                  onClick={() => regenerateSiteKey(site)}
                                >
                                  <Icon name="refresh" className="h-3.5 w-3.5" />
                                </Button>
                                <Button size="sm" variant="dangerGhost" onClick={() => deleteSite(site)}>
                                  <Icon name="trash" className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Onglet 2 : Bots de la marque */}
              {detailTab === 'bots' && (
                <div className="mt-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-ink-600">
                      Chaque assistant dispose de ses propres instructions, identité, profils et statistiques.
                    </p>
                    <Button size="sm" variant="primary" onClick={() => setCreateBotOpen(true)}>
                      <Icon name="plus" className="h-3.5 w-3.5" />
                      Nouvel assistant
                    </Button>
                  </div>

                  {brandBotsList.length === 0 ? (
                    <EmptyState
                      icon={<Icon name="agent" className="h-5 w-5" />}
                      title="Aucun assistant dans cette marque"
                      description="Créez un assistant commercial, support ou SAV indépendant pour cette marque."
                    />
                  ) : (
                    <div className="space-y-2.5">
                      {brandBotsList.map((bot) => {
                        const botSites = brandSitesList.filter((s) => s.bot_id === bot.id);
                        return (
                          <div
                            key={bot.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-mist-200 bg-mist-50 p-3.5"
                          >
                            <div className="flex items-center gap-3">
                              <span
                                className="h-3 w-3 rounded-full"
                                style={{ backgroundColor: bot.accent_color || '#0B7A6E' }}
                              />
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-semibold text-ink">{bot.name}</span>
                                  <Badge tone={bot.status === 'active' ? 'success' : 'neutral'}>
                                    {bot.status === 'active' ? 'Actif' : 'Inactif'}
                                  </Badge>
                                  {bot.is_default && <Badge tone="info">Défaut</Badge>}
                                </div>
                                <p className="text-2xs text-ink-500">
                                  Nom public : {bot.display_name} · {botSites.length} site{botSites.length > 1 ? 's' : ''} associé{botSites.length > 1 ? 's' : ''}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              {!bot.is_default && (
                                <Button size="sm" variant="ghost" onClick={() => toggleBotStatus(bot)}>
                                  {bot.status === 'active' ? 'Désactiver' : 'Activer'}
                                </Button>
                              )}
                              <Button size="sm" variant="primary" onClick={() => onOpenBot(bot.id)}>
                                <Icon name="edit" className="h-3.5 w-3.5" />
                                Configurer
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Onglet 3 : Identité & Paramètres marque */}
              {detailTab === 'identity' && (
                <form onSubmit={handleSaveBrand} className="mt-4 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Nom de la marque">
                      <Input value={editName} onChange={(e) => setEditName(e.target.value)} required />
                    </Field>
                    <Field label="Identifiant URL (slug)">
                      <Input value={editSlug} onChange={(e) => setEditSlug(e.target.value)} />
                    </Field>
                    <Field label="Secteur / Activité">
                      <Input
                        value={editActivity}
                        onChange={(e) => setEditActivity(e.target.value)}
                        placeholder="Ex. E-commerce, Formation, SaaS…"
                      />
                    </Field>
                    <Field label="Statut">
                      <Select
                        value={editStatus}
                        onChange={(e) => setEditStatus(e.target.value === 'inactive' ? 'inactive' : 'active')}
                      >
                        <option value="active">Active (widgets opérationnels)</option>
                        <option value="inactive">Inactive (widgets suspendus)</option>
                      </Select>
                    </Field>
                  </div>

                  <Field label="Logo (URL HTTPS publique)">
                    <Input
                      value={editLogo}
                      onChange={(e) => setEditLogo(e.target.value)}
                      placeholder="https://marque.fr/logo.png"
                    />
                  </Field>

                  <Field label="Couleur principale de la marque">
                    <div className="flex flex-wrap items-center gap-2">
                      {COLOR_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setEditColor(hex)}
                          aria-label={`Couleur ${hex}`}
                          className={cn(
                            'h-7 w-7 rounded-lg border-2 transition-transform',
                            editColor.toLowerCase() === hex.toLowerCase()
                              ? 'scale-110 border-ink'
                              : 'border-white'
                          )}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                      <Input
                        value={editColor}
                        onChange={(e) => setEditColor(e.target.value)}
                        className="w-28 font-mono text-xs"
                      />
                    </div>
                  </Field>

                  <Field label="Description de la marque">
                    <Textarea
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      placeholder="Contexte métier transmis aux assistants de cette marque…"
                    />
                  </Field>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-mist-200 pt-4">
                    <div className="flex items-center gap-2">
                      {!brandBotsList.some((b) => b.is_default) && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="dangerGhost"
                            onClick={() => handleArchiveOrDeleteBrand(true)}
                          >
                            Archiver la marque
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="dangerGhost"
                            onClick={() => handleArchiveOrDeleteBrand(false)}
                          >
                            <Icon name="trash" className="h-3.5 w-3.5" />
                            Supprimer
                          </Button>
                        </>
                      )}
                    </div>
                    <Button type="submit" variant="primary" loading={savingBrand}>
                      Enregistrer la marque
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          ) : (
            <EmptyState
              icon={<Icon name="globe" className="h-5 w-5" />}
              title="Sélectionnez une marque"
              description="Choisissez une marque dans la liste pour configurer ses sites et ses assistants."
            />
          )}
        </div>
      </div>

      {/* Modale création marque */}
      <Modal
        open={createBrandOpen}
        onClose={() => setCreateBrandOpen(false)}
        title="Nouvelle marque"
        description="Créez un nouvel environnement conversationnel indépendant."
      >
        <form onSubmit={handleCreateBrand} className="space-y-4">
          <Field label="Nom de la marque">
            <Input
              value={newBrandName}
              onChange={(e) => setNewBrandName(e.target.value)}
              placeholder="Ex. Marque B"
              required
            />
          </Field>
          <Field label="Activité">
            <Input
              value={newBrandActivity}
              onChange={(e) => setNewBrandActivity(e.target.value)}
              placeholder="Ex. Vente de logiciels B2B"
            />
          </Field>
          <Field label="Description">
            <Textarea
              value={newBrandDesc}
              onChange={(e) => setNewBrandDesc(e.target.value)}
              placeholder="Présentation générale de la marque…"
            />
          </Field>
          <Field label="Couleur principale">
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setNewBrandColor(hex)}
                  className={cn(
                    'h-7 w-7 rounded-lg border-2',
                    newBrandColor === hex ? 'border-ink' : 'border-white'
                  )}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateBrandOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" variant="primary" loading={creatingBrand}>
              Créer la marque
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modale création bot */}
      <Modal
        open={createBotOpen}
        onClose={() => setCreateBotOpen(false)}
        title={`Nouvel assistant pour ${selectedBrand?.name ?? ''}`}
        description="Chaque assistant possède ses propres consignes, connaissances, workflows et statistiques."
      >
        <form onSubmit={handleCreateBot} className="space-y-4">
          <Field label="Nom interne (back-office)">
            <Input
              value={newBotName}
              onChange={(e) => setNewBotName(e.target.value)}
              placeholder="Ex. Bot SAV"
              required
            />
          </Field>
          <Field label="Nom public affiché aux visiteurs">
            <Input
              value={newBotDisplayName}
              onChange={(e) => setNewBotDisplayName(e.target.value)}
              placeholder="Ex. Clara"
            />
          </Field>
          {allBots.length > 0 && (
            <Field label="Reprendre la configuration d’un assistant existant (optionnel)">
              <Select value={cloneFromBotId} onChange={(e) => setCloneFromBotId(e.target.value)}>
                <option value="">Partir d’une configuration vierge</option>
                {allBots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.brandName} — {b.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateBotOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" variant="primary" loading={creatingBot}>
              Créer l’assistant
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modale création / édition site */}
      <Modal
        open={siteModalOpen}
        onClose={() => setSiteModalOpen(false)}
        title={editingSite ? `Modifier ${editingSite.name}` : 'Associer un site ou point d’entrée'}
        description="L’identification automatique repose sur la clé publique du site et le contrôle des origines autorisées."
      >
        <form onSubmit={handleSaveSite} className="space-y-4">
          <Field label="Libellé du point d’entrée">
            <Input
              value={siteName}
              onChange={(e) => setSiteName(e.target.value)}
              placeholder="Ex. Boutique France / Espace SAV"
              required
            />
          </Field>
          <Field label="Domaine principal">
            <Input
              value={siteDomain}
              onChange={(e) => setSiteDomain(e.target.value)}
              placeholder="Ex. marque-a.fr"
              required
            />
          </Field>
          <Field
            label="Origines autorisées (une par ligne ou séparées par des virgules)"
            hint="Ex. https://marque-a.fr, https://www.marque-a.fr, https://*.marque-a.fr"
          >
            <Textarea
              value={siteOrigins}
              onChange={(e) => setSiteOrigins(e.target.value)}
              placeholder="https://marque-a.fr&#10;https://www.marque-a.fr"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Bot associé à ce site">
              <Select value={siteBotId} onChange={(e) => setSiteBotId(e.target.value)} required>
                {(selectedBrand?.bots ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.display_name})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Préfixe d’URL (optionnel)" hint="Ex. /support pour cibler une section">
              <Input
                value={sitePrefix}
                onChange={(e) => setSitePrefix(e.target.value)}
                placeholder="/support"
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setSiteModalOpen(false)}>
              Annuler
            </Button>
            <Button type="submit" variant="primary" loading={savingSite}>
              {editingSite ? 'Enregistrer' : 'Créer le point d’entrée'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
