'use client';

/**
 * Panneau « Moteur IA & Clé API » (BYOK — Bring Your Own Key) :
 * Permet de désactiver Mistral et de brancher sa propre clé API OpenAI, Claude,
 * Google Gemini, toute API compatible OpenAI (OpenRouter, Groq, DeepSeek, Scaleway, Albert…),
 * ou de couper totalement l'IA (100 % Règles contextuelles + transfert conseiller).
 */

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import {
  AI_PROVIDER_IDS,
  AI_PROVIDER_PRESETS,
  type AiProviderId
} from '@/lib/ai-provider';

const PROVIDER_EMOJI: Record<AiProviderId, string> = {
  mistral: '🇪🇺',
  openai: '🤖',
  anthropic: '🧠',
  gemini: '✨',
  custom: '🔌',
  disabled: '🚫'
};

export function AiProviderPanel() {
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<AiProviderId>('mistral');
  const [model, setModel] = useState(AI_PROVIDER_PRESETS.mistral.defaultModel);
  const [baseUrl, setBaseUrl] = useState(AI_PROVIDER_PRESETS.mistral.defaultBaseUrl);
  const [disableMistral, setDisableMistral] = useState(false);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [maskedKey, setMaskedKey] = useState('');
  const [serverHasMistralKey, setServerHasMistralKey] = useState(true);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const preset = AI_PROVIDER_PRESETS[provider];

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/admin/ai-provider', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const j = await res.json().catch(() => ({}));
        if (cancelled) return;
        const p: AiProviderId = AI_PROVIDER_IDS.includes(j.provider) ? j.provider : 'mistral';
        setProvider(p);
        setModel(j.model || AI_PROVIDER_PRESETS[p].defaultModel);
        setBaseUrl(j.base_url || AI_PROVIDER_PRESETS[p].defaultBaseUrl);
        setDisableMistral(Boolean(j.disable_mistral));
        setHasSavedKey(Boolean(j.has_api_key));
        setMaskedKey(j.api_key_masked || '');
        setServerHasMistralKey(Boolean(j.server_has_mistral_key));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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
          provider,
          model,
          base_url: baseUrl,
          disable_mistral: disableMistral,
          api_key: apiKeyInput.trim(),
          keep_existing_key: !apiKeyInput.trim() && hasSavedKey
        })
      });
      const j = await res.json().catch(() => ({}));
      if (j.ok) {
        setTestResult({
          ok: true,
          text:
            provider === 'disabled'
              ? j.reply
              : `Connexion réussie (${j.latencyMs ?? 0} ms) · Modèle ${j.model || model} · Réponse : « ${j.reply} »`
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

  async function saveConfig(clearKey = false) {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/ai-provider', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          model,
          base_url: baseUrl,
          disable_mistral: disableMistral,
          api_key: clearKey ? '' : apiKeyInput.trim(),
          keep_existing_key: !clearKey && !apiKeyInput.trim() && hasSavedKey,
          clear_api_key: clearKey
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error || 'Échec de l’enregistrement.' });
      } else {
        setHasSavedKey(Boolean(j.has_api_key));
        setMaskedKey(j.api_key_masked || '');
        setApiKeyInput('');
        setNotice({
          kind: 'ok',
          text:
            provider === 'disabled'
              ? 'Moteur IA désactivé : seules vos règles contextuelles et le transfert conseiller sont actifs.'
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
    return <div className="py-12 text-center text-xs text-ink-400">Chargement du moteur IA…</div>;
  }

  return (
    <div className="max-w-4xl space-y-4">
      {/* Sélection du fournisseur */}
      <section className="space-y-3 rounded-2xl border border-mist-200 bg-white p-5 shadow-card">
        <div>
          <h3 className="text-sm font-bold text-ink">Choisir votre moteur IA</h3>
          <p className="mt-0.5 text-xs text-ink-500">
            Vous pouvez conserver Mistral AI, le désactiver complètement pour utiliser votre propre clé API (OpenAI,
            Claude, Gemini, OpenRouter, Groq…), ou fonctionner sans IA avec uniquement vos règles contextuelles.
          </p>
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
                      ? 'border-coral-500 bg-coral-50/60 ring-2 ring-coral-500/15'
                      : 'border-lagoon-500 bg-lagoon-50/60 ring-2 ring-lagoon-500/15'
                    : 'border-mist-200 bg-white hover:bg-mist-50'
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">
                    {PROVIDER_EMOJI[id]} {p.shortLabel}
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                      active ? 'bg-lagoon-600 text-white' : 'bg-mist-100 text-ink-600'
                    )}
                  >
                    {p.badge}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-ink-500">{p.description}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Paramètres de connexion (si non désactivé) */}
      {provider !== 'disabled' && (
        <section className="space-y-4 rounded-2xl border border-mist-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink">
                {PROVIDER_EMOJI[provider]} Configuration {preset.label}
              </h3>
              <p className="text-xs text-ink-500">
                La clé API est stockée uniquement côté serveur et n’est jamais renvoyée en clair au navigateur.
              </p>
            </div>
            {hasSavedKey && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-lagoon-50 px-2.5 py-1 text-2xs font-semibold text-lagoon-700">
                ✓ Clé enregistrée ({maskedKey})
              </span>
            )}
          </div>

          {/* Clé API */}
          <div className="space-y-1.5">
            <label className="block text-2xs font-semibold text-ink-600">
              Clé API {preset.shortLabel}{' '}
              {provider === 'mistral' && serverHasMistralKey && (
                <span className="font-normal text-ink-400">(facultatif : clé serveur déjà active)</span>
              )}
            </label>
            <div className="flex gap-2">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                autoComplete="off"
                placeholder={
                  hasSavedKey
                    ? `Clé enregistrée (${maskedKey}) — saisir une nouvelle clé pour la remplacer`
                    : preset.keyPlaceholder
                }
                className="h-9 min-w-0 flex-1 rounded-xl border border-mist-300 bg-mist-50/50 px-3 font-mono text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="h-9 rounded-xl border border-mist-300 bg-white px-3 text-xs font-medium text-ink-600 hover:bg-mist-50"
              >
                {showKey ? 'Masquer' : 'Afficher'}
              </button>
              {hasSavedKey && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => saveConfig(true)}
                  className="h-9 rounded-xl border border-coral-300 bg-coral-50 px-3 text-xs font-medium text-coral-600 hover:bg-coral-100"
                >
                  Effacer clé
                </button>
              )}
            </div>
          </div>

          {/* Modèle */}
          <div className="space-y-1.5">
            <label className="block text-2xs font-semibold text-ink-600">Nom du modèle</label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={preset.defaultModel}
              className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 font-mono text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
            />
            {preset.suggestedModels.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[10px] text-ink-400">Modèles conseillés :</span>
                {preset.suggestedModels.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setModel(m)}
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 font-mono text-[10px] transition',
                      model === m
                        ? 'border-lagoon-500 bg-lagoon-50 font-semibold text-lagoon-700'
                        : 'border-mist-200 bg-mist-50 text-ink-600 hover:border-mist-300'
                    )}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* URL personnalisée (uniquement pour API custom) */}
          {preset.needsBaseUrl && (
            <div className="space-y-1.5">
              <label className="block text-2xs font-semibold text-ink-600">
                URL de base de l’API (compatible OpenAI <code className="text-lagoon-700">/chat/completions</code>)
              </label>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://openrouter.ai/api/v1"
                className="h-9 w-full rounded-xl border border-mist-300 bg-mist-50/50 px-3 font-mono text-xs text-ink outline-none focus:border-lagoon-500 focus:bg-white"
              />
              <p className="text-[11px] text-ink-400">
                Exemples : <code>https://openrouter.ai/api/v1</code>, <code>https://api.groq.com/openai/v1</code>,{' '}
                <code>https://api.deepseek.com/v1</code>
              </p>
            </div>
          )}

          {/* Option : Couper totalement Mistral */}
          {provider !== 'mistral' && (
            <label className="flex items-start gap-2.5 rounded-xl border border-mist-200 bg-mist-50/70 p-3">
              <input
                type="checkbox"
                checked={disableMistral}
                onChange={(e) => setDisableMistral(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-lagoon-600"
              />
              <div>
                <p className="text-xs font-semibold text-ink">
                  Désactiver totalement Mistral (0 appel vers api.mistral.ai)
                </p>
                <p className="mt-0.5 text-[11px] text-ink-500">
                  Lorsque cette case est cochée, même la recherche dans la base de connaissances (RAG) n’appelle plus
                  Mistral et bascule automatiquement en recherche lexicale rapide cloisonnée par profil.
                </p>
              </div>
            </label>
          )}
        </section>
      )}

      {/* Résultat du test & Barre d'actions */}
      {testResult && (
        <div
          role="status"
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-xs font-medium',
            testResult.ok
              ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
              : 'border-coral-300 bg-coral-50 text-coral-600'
          )}
        >
          {testResult.ok ? '✓ ' : '✗ '}
          {testResult.text}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={cn(
            'rounded-xl border px-3.5 py-2.5 text-xs font-medium',
            notice.kind === 'ok'
              ? 'border-lagoon-200 bg-lagoon-50 text-lagoon-700'
              : 'border-coral-300 bg-coral-50 text-coral-600'
          )}
        >
          {notice.text}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={testing}
          onClick={runConnectionTest}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-mist-300 bg-white px-4 text-xs font-semibold text-ink shadow-card transition hover:bg-mist-50 disabled:opacity-50"
        >
          <Icon name="play" className="h-3.5 w-3.5 text-lagoon-600" />
          <span>{testing ? 'Test en cours…' : 'Tester la connexion'}</span>
        </button>

        <button
          type="button"
          disabled={saving}
          onClick={() => saveConfig(false)}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-lagoon-600 px-5 text-xs font-semibold text-white shadow-card transition hover:bg-lagoon-500 disabled:opacity-50"
        >
          <Icon name="check" className="h-3.5 w-3.5" />
          <span>{saving ? 'Enregistrement…' : 'Enregistrer le moteur IA'}</span>
        </button>
      </div>
    </div>
  );
}
