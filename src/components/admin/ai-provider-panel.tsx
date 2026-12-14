'use client';

/**
 * Panneau « Moteur IA » (BYOK — Bring Your Own Key, design Lumen) :
 * Choix du fournisseur (Mistral, OpenAI, Claude, Gemini, API compatible ou Sans IA),
 * clé API sécurisée côté serveur, et options de modèle repliées par défaut.
 */

import { useEffect, useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { Badge, Button, Card, Field, Input, Notice, SkeletonCard, Switch } from '@/components/ui';
import { cn } from '@/lib/utils';
import { AI_PROVIDER_IDS, AI_PROVIDER_PRESETS, type AiProviderId } from '@/lib/ai-provider';
import {
  DEFAULT_AI_BUDGET_CONFIG,
  type AiBudgetConfig,
  type AiBudgetStatus
} from '@/lib/ai-budget-pure';

const PROVIDER_ICON: Record<AiProviderId, IconName> = {
  mistral: 'sparkles',
  openai: 'agent',
  anthropic: 'agent',
  gemini: 'sparkles',
  custom: 'integrations',
  disabled: 'shield'
};

export function AiProviderPanel({ botId }: { botId?: string | null } = {}) {
  const [loading, setLoading] = useState(true);
  const [hasOverride, setHasOverride] = useState(false);
  const [provider, setProvider] = useState<AiProviderId>('mistral');
  const [model, setModel] = useState(AI_PROVIDER_PRESETS.mistral.defaultModel);
  const [baseUrl, setBaseUrl] = useState(AI_PROVIDER_PRESETS.mistral.defaultBaseUrl);
  const [disableMistral, setDisableMistral] = useState(false);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [savedProvider, setSavedProvider] = useState<AiProviderId | null>(null);
  const [maskedKey, setMaskedKey] = useState('');
  const [serverHasMistralKey, setServerHasMistralKey] = useState(true);
  const [modelOptsOpen, setModelOptsOpen] = useState(true);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [budgetConfig, setBudgetConfig] = useState<AiBudgetConfig>({ ...DEFAULT_AI_BUDGET_CONFIG });
  const [budgetUsage, setBudgetUsage] = useState<{
    usedTokens: number;
    estimatedCostEur: number;
    callsCount: number;
    status: AiBudgetStatus;
    limitTokens: number;
    percent: number;
  } | null>(null);

  const preset = AI_PROVIDER_PRESETS[provider];
  // La clé enregistrée n'appartient qu'au fournisseur enregistré.
  const keyForProvider = hasSavedKey && provider === savedProvider;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const qs = botId ? `?botId=${encodeURIComponent(botId)}` : '';
        const res = await fetch(`/api/admin/ai-provider${qs}`, { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const j = await res.json().catch(() => ({}));
        if (cancelled) return;
        const p: AiProviderId = AI_PROVIDER_IDS.includes(j.provider) ? j.provider : 'mistral';
        setProvider(p);
        setSavedProvider(p);
        setHasOverride(Boolean(j.has_override));
        setModel(j.model || AI_PROVIDER_PRESETS[p].defaultModel);
        setBaseUrl(j.base_url || AI_PROVIDER_PRESETS[p].defaultBaseUrl);
        setDisableMistral(Boolean(j.disable_mistral));
        setHasSavedKey(Boolean(j.has_api_key));
        setMaskedKey(j.api_key_masked || '');
        setServerHasMistralKey(Boolean(j.server_has_mistral_key));
        if (j.budget && typeof j.budget === 'object') {
          if (j.budget.config) setBudgetConfig(j.budget.config);
          setBudgetUsage({
            usedTokens: Number(j.budget.usedTokens ?? 0),
            estimatedCostEur: Number(j.budget.estimatedCostEur ?? 0),
            callsCount: Number(j.budget.callsCount ?? 0),
            status: (j.budget.status as AiBudgetStatus) || 'ok',
            limitTokens: Number(j.budget.limitTokens ?? 0),
            percent: Number(j.budget.percent ?? 0)
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [botId]);

  function selectProvider(next: AiProviderId) {
    const nextPreset = AI_PROVIDER_PRESETS[next];
    setProvider(next);
    setModel(nextPreset.defaultModel);
    setBaseUrl(nextPreset.defaultBaseUrl);
    setDisableMistral(next !== 'mistral');
    setNotice(null);
    setTestResult(null);
  }

  async function runConnectionTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/admin/ai-provider', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(botId ? { botId } : {}),
          provider,
          model,
          base_url: baseUrl,
          disable_mistral: disableMistral,
          api_key: apiKeyInput.trim(),
          keep_existing_key: !apiKeyInput.trim() && keyForProvider
        })
      });
      const j = await res.json().catch(() => ({}));
      if (j.ok) {
        setTestResult({
          ok: true,
          text:
            provider === 'disabled'
              ? j.reply
              : `Connexion réussie (${j.latencyMs ?? 0} ms) · Modèle ${j.model || model}`
        });
      } else {
        setTestResult({ ok: false, text: j.error || 'Échec du test de connexion.' });
      }
    } catch {
      setTestResult({ ok: false, text: 'Erreur réseau lors du test.' });
    } finally {
      setTesting(false);
    }
  }

  async function saveConfig(clearKey = false, useOrgDefault = false) {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/ai-provider', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(botId ? { botId } : {}),
          ...(useOrgDefault ? { use_org_default: true } : {}),
          provider,
          model,
          base_url: baseUrl,
          disable_mistral: disableMistral,
          api_key: clearKey ? '' : apiKeyInput.trim(),
          keep_existing_key: !clearKey && !apiKeyInput.trim() && keyForProvider,
          clear_api_key: clearKey,
          budget: budgetConfig
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error || 'Échec de l’enregistrement.' });
      } else {
        setHasOverride(Boolean(j.has_override));
        setHasSavedKey(Boolean(j.has_api_key));
        setMaskedKey(j.api_key_masked || '');
        setSavedProvider(AI_PROVIDER_IDS.includes(j.provider) ? j.provider : provider);
        setApiKeyInput('');
        if (j.budget && typeof j.budget === 'object') {
          if (j.budget.config) setBudgetConfig(j.budget.config);
          setBudgetUsage({
            usedTokens: Number(j.budget.usedTokens ?? 0),
            estimatedCostEur: Number(j.budget.estimatedCostEur ?? 0),
            callsCount: Number(j.budget.callsCount ?? 0),
            status: (j.budget.status as AiBudgetStatus) || 'ok',
            limitTokens: Number(j.budget.limitTokens ?? 0),
            percent: Number(j.budget.percent ?? 0)
          });
        }
        setNotice({
          kind: 'ok',
          text: useOrgDefault
            ? 'Cet assistant utilise désormais le moteur IA par défaut de l’organisation.'
            : provider === 'disabled'
              ? 'Moteur IA désactivé : seules vos règles et le transfert conseiller sont actifs.'
              : `Moteur IA mis à jour : ${preset.shortLabel}${j.model ? ` (${j.model})` : ''}.`
        });
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors de l’enregistrement.' });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <SkeletonCard rows={4} />;
  }

  return (
    <div className="max-w-4xl space-y-4">
      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Fournisseur IA</h3>
            <p className="mt-0.5 text-xs text-ink-500">
              {botId
                ? hasOverride
                  ? 'Cet assistant utilise une configuration IA dédiée.'
                  : 'Hérite actuellement du moteur IA par défaut de l’organisation.'
                : 'Gardez Mistral par défaut, branchez votre propre clé API, ou désactivez l’IA.'}
            </p>
          </div>
          {botId && hasOverride && (
            <Button size="sm" variant="ghost" onClick={() => saveConfig(false, true)} disabled={saving}>
              Revenir au réglage global
            </Button>
          )}
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {AI_PROVIDER_IDS.map((id) => {
            const p = AI_PROVIDER_PRESETS[id];
            const active = provider === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => selectProvider(id)}
                className={cn(
                  'flex flex-col items-start rounded-xl border p-3 text-left transition',
                  active
                    ? id === 'disabled'
                      ? 'border-coral-500 bg-coral-50/60 ring-1 ring-coral-500/20'
                      : 'border-lagoon-500 bg-lagoon-50/60 ring-1 ring-lagoon-500/20'
                    : 'border-mist-200 bg-white hover:bg-mist-50'
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Icon name={PROVIDER_ICON[id]} className="h-3.5 w-3.5 text-ink-500" />
                    <span>{p.shortLabel}</span>
                  </span>
                  <Badge tone={active ? (id === 'disabled' ? 'danger' : 'success') : 'neutral'}>{p.badge}</Badge>
                </div>
                <p className="mt-1.5 text-2xs leading-relaxed text-ink-500">{p.description}</p>
              </button>
            );
          })}
        </div>
      </Card>

      {provider !== 'disabled' && (
        <Card className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">Connexion {preset.label}</h3>
              <p className="text-xs text-ink-500">Clé stockée uniquement côté serveur, jamais exposée au navigateur.</p>
            </div>
            {keyForProvider && (
              <Badge tone="success" dot>
                Clé enregistrée ({maskedKey})
              </Badge>
            )}
          </div>

          <Field
            label={`Clé API ${preset.shortLabel}`}
            htmlFor="ai-api-key"
            hint={
              provider === 'mistral' && serverHasMistralKey
                ? 'Facultatif : la clé serveur par défaut est déjà active.'
                : 'Saisissez votre clé secrète pour activer ce fournisseur.'
            }
          >
            <div className="flex flex-wrap gap-2">
              <Input
                id="ai-api-key"
                type={showKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                autoComplete="off"
                placeholder={keyForProvider ? `Clé enregistrée (${maskedKey})` : preset.keyPlaceholder}
                className="min-w-0 flex-1 font-mono text-xs"
              />
              <Button type="button" size="sm" onClick={() => setShowKey((v) => !v)} className="h-9">
                {showKey ? 'Masquer' : 'Afficher'}
              </Button>
              {keyForProvider && (
                <Button type="button" size="sm" variant="dangerGhost" disabled={saving} onClick={() => saveConfig(true)} className="h-9">
                  Effacer
                </Button>
              )}
            </div>
          </Field>

          {/* Options du modèle (repliées par défaut sauf pour API custom) */}
          <div className="rounded-lg border border-mist-200 bg-mist-50/70">
            <button
              type="button"
              onClick={() => setModelOptsOpen((v) => !v)}
              aria-expanded={modelOptsOpen || preset.needsBaseUrl}
              className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-ink-700 hover:text-ink"
            >
              <span>
                Modèle sélectionné : <code className="font-mono text-lagoon-700">{model || preset.defaultModel}</code>
              </span>
              <Icon
                name="chevron-down"
                className={cn('h-3.5 w-3.5 text-ink-500 transition-transform', (modelOptsOpen || preset.needsBaseUrl) && 'rotate-180')}
              />
            </button>

            {(modelOptsOpen || preset.needsBaseUrl) && (
              <div className="space-y-3 border-t border-mist-200 bg-white p-3">
                {preset.modelCatalog.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-2xs font-semibold uppercase tracking-wide text-ink-500">
                      Derniers modèles {preset.shortLabel}
                    </p>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {preset.modelCatalog.map((m) => {
                        const selected = model === m.id;
                        const tierBadgeCls =
                          m.tier === 'eco'
                            ? 'bg-lagoon-50 text-lagoon-700 border-lagoon-200'
                            : m.tier === 'balanced'
                              ? 'bg-aurora-100/70 text-aurora-600 border-aurora-300'
                              : 'bg-sun-50 text-sun-700 border-sun-300';
                        const tierLabel = m.tier === 'eco' ? 'Éco' : m.tier === 'balanced' ? 'Équilibré' : 'Avancé';
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setModel(m.id)}
                            className={cn(
                              'flex flex-col items-start rounded-xl border p-2.5 text-left transition',
                              selected
                                ? 'border-lagoon-500 bg-lagoon-50/70 ring-1 ring-lagoon-500/20'
                                : 'border-mist-200 bg-mist-50/50 hover:border-mist-300 hover:bg-white'
                            )}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold text-ink">{m.label}</span>
                              <span className={cn('shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold', tierBadgeCls)}>
                                {tierLabel}
                              </span>
                            </div>
                            <code className="mt-0.5 truncate font-mono text-[10px] text-ink-500">{m.id}</code>
                            <span className="mt-1 text-[11px] leading-snug text-ink-600">{m.note}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <Field
                  label="Identifiant exact du modèle (modifiable librement)"
                  htmlFor="ai-model-name"
                >
                  <Input
                    id="ai-model-name"
                    type="text"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={preset.defaultModel}
                    className="font-mono text-xs"
                  />
                </Field>

                {preset.needsBaseUrl && (
                  <Field
                    label="Adresse du serveur API"
                    htmlFor="ai-base-url"
                    hint="Exemples : https://openrouter.ai/api/v1 ou https://api.groq.com/openai/v1"
                  >
                    <Input
                      id="ai-base-url"
                      type="url"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://openrouter.ai/api/v1"
                      className="font-mono text-xs"
                    />
                  </Field>
                )}
              </div>
            )}
          </div>

          {provider !== 'mistral' && (
            <div className="rounded-lg border border-mist-200 bg-mist-50 px-3 py-2">
              <Switch
                checked={disableMistral}
                onChange={setDisableMistral}
                label="Ne plus envoyer aucune donnée à Mistral"
                description="La recherche dans vos articles d’aide reste active localement."
              />
            </div>
          )}
        </Card>
      )}

      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Plafond mensuel &amp; consommation IA</h3>
            <p className="mt-0.5 text-xs text-ink-500">
              Suivi mensuel de l’organisation et passage automatique en transfert conseiller si la limite est atteinte.
            </p>
          </div>
          {budgetUsage && budgetConfig.enabled && budgetConfig.monthly_token_limit > 0 && (
            <Badge
              tone={
                budgetUsage.status === 'exceeded'
                  ? 'danger'
                  : budgetUsage.status === 'warning'
                    ? 'warning'
                    : 'success'
              }
            >
              {budgetUsage.status === 'exceeded'
                ? 'Plafond atteint'
                : budgetUsage.status === 'warning'
                  ? `Alerte (${budgetUsage.percent} %)`
                  : `${budgetUsage.percent} % utilisé`}
            </Badge>
          )}
        </div>

        {budgetUsage && (
          <div className="space-y-2 rounded-xl border border-mist-200 bg-mist-50/70 p-3.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-semibold text-ink">
                {budgetUsage.usedTokens.toLocaleString('fr-FR')} tokens ce mois-ci
                {budgetConfig.enabled && budgetConfig.monthly_token_limit > 0 && (
                  <span className="font-normal text-ink-500">
                    {' '}
                    / {budgetConfig.monthly_token_limit.toLocaleString('fr-FR')}
                  </span>
                )}
              </span>
              <span className="text-ink-600">
                {budgetUsage.callsCount.toLocaleString('fr-FR')} appel{budgetUsage.callsCount > 1 ? 's' : ''} ·{' '}
                {budgetUsage.estimatedCostEur.toLocaleString('fr-FR', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 4
                })}{' '}
                € estimés
              </span>
            </div>
            {budgetConfig.enabled && budgetConfig.monthly_token_limit > 0 && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-mist-200">
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    budgetUsage.status === 'exceeded'
                      ? 'bg-coral-500'
                      : budgetUsage.status === 'warning'
                        ? 'bg-sun-500'
                        : 'bg-lagoon-600'
                  )}
                  style={{ width: `${Math.min(100, Math.max(2, budgetUsage.percent))}%` }}
                />
              </div>
            )}
          </div>
        )}

        <div className="rounded-lg border border-mist-200 bg-white px-3 py-2.5">
          <Switch
            checked={budgetConfig.enabled}
            onChange={(checked) => setBudgetConfig((prev) => ({ ...prev, enabled: checked }))}
            label="Activer un plafond mensuel de tokens"
            description="Les règles exactes et salutations restent actives ; les questions RAG basculent directement vers un conseiller au dépassement."
          />
        </div>

        {budgetConfig.enabled && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Limite mensuelle (tokens)" htmlFor="ai-budget-limit" hint="Ex. 500 000 ≈ 300 à 600 conversations IA">
              <Input
                id="ai-budget-limit"
                type="number"
                min={1000}
                step={10000}
                value={budgetConfig.monthly_token_limit}
                onChange={(e) =>
                  setBudgetConfig((prev) => ({
                    ...prev,
                    monthly_token_limit: Math.max(0, Number(e.target.value) || 0)
                  }))
                }
              />
            </Field>
            <Field label="Seuil d’alerte (%)" htmlFor="ai-budget-alert" hint="Entre 50 % et 99 %">
              <Input
                id="ai-budget-alert"
                type="number"
                min={50}
                max={99}
                value={budgetConfig.alert_threshold_pct}
                onChange={(e) =>
                  setBudgetConfig((prev) => ({
                    ...prev,
                    alert_threshold_pct: Math.max(50, Math.min(99, Number(e.target.value) || 80))
                  }))
                }
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Message envoyé au visiteur en cas de dépassement" htmlFor="ai-budget-fallback">
                <Input
                  id="ai-budget-fallback"
                  type="text"
                  value={budgetConfig.fallback_message}
                  onChange={(e) => setBudgetConfig((prev) => ({ ...prev, fallback_message: e.target.value }))}
                  maxLength={500}
                />
              </Field>
            </div>
          </div>
        )}
      </Card>

      {testResult && <Notice kind={testResult.ok ? 'ok' : 'error'}>{testResult.text}</Notice>}
      {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" loading={testing} disabled={testing} onClick={runConnectionTest}>
          <Icon name="play" className="h-3.5 w-3.5" />
          {testing ? 'Test en cours…' : 'Tester la connexion'}
        </Button>
        <Button type="button" variant="primary" loading={saving} disabled={saving} onClick={() => saveConfig(false)}>
          <Icon name="check" className="h-3.5 w-3.5" />
          {saving ? 'Enregistrement…' : 'Enregistrer'}
        </Button>
      </div>
    </div>
  );
}
