'use client';

/**
 * Liste unique de règles « Quand -> Alors » lue de haut en bas pour un assistant.
 * Fusionne règles par profil, règles simples et déclencheurs en un seul endroit ordonné.
 */

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, IconButton, Select, Textarea } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { Card, Field, FormNotice, inputCls } from './parts';
import { RevisionHistoryModal } from './revision-history-modal';
import type {
  BotRuleAction,
  BotRuleActionType,
  BotRuleConditions,
  BotRuleRow,
  RuleMetadataCondition,
  RuleMetadataOperator
} from '@/lib/bot-rules-pure';

interface BotOption {
  id: string;
  name: string;
  brand_id: string;
  brand_name: string;
  brand_color: string;
}

interface WorkflowOption {
  id: string;
  name: string;
  enabled: boolean;
}

interface CollectionOption {
  id: string;
  name: string;
  brand_name: string | null;
  subscribed: boolean;
}

interface RuleFormState {
  id: string | null;
  name: string;
  enabled: boolean;
  profilesText: string;
  metadata: RuleMetadataCondition[];
  browsersText: string;
  osText: string;
  devicesText: string;
  urlContains: string;
  hours: 'any' | 'open' | 'offline';
  intent: string;
  keywordsText: string;
  actionType: BotRuleActionType;
  message: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  autoTag: string;
  workflowId: string;
  collectionIds: string[];
  diagnosticKind: 'speed_test' | 'media_test' | 'technical_diagnostic';
  instructions: string;
}

const KNOWN_PROFILES = ['visiteur', 'candidat', 'intervenant', 'gestionnaire'] as const;

function splitCsv(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function emptyForm(): RuleFormState {
  return {
    id: null,
    name: '',
    enabled: true,
    profilesText: '',
    metadata: [],
    browsersText: '',
    osText: '',
    devicesText: '',
    urlContains: '',
    hours: 'any',
    intent: '',
    keywordsText: '',
    actionType: 'reply_rag',
    message: '',
    priority: 'normal',
    autoTag: '',
    workflowId: '',
    collectionIds: [],
    diagnosticKind: 'technical_diagnostic',
    instructions: ''
  };
}

function ruleToForm(r: BotRuleRow): RuleFormState {
  const c = r.conditions ?? {};
  const a = r.action ?? { type: 'reply_rag' };
  return {
    id: r.id,
    name: r.name,
    enabled: r.enabled,
    profilesText: (c.profiles ?? []).join(', '),
    metadata: Array.isArray(c.metadata) ? c.metadata.map((m) => ({ ...m })) : [],
    browsersText: (c.browsers ?? []).join(', '),
    osText: (c.os ?? []).join(', '),
    devicesText: (c.devices ?? []).join(', '),
    urlContains: c.url_contains ?? '',
    hours: c.hours ?? 'any',
    intent: c.intent ?? '',
    keywordsText: (c.keywords ?? []).join(', '),
    actionType: a.type ?? 'reply_rag',
    message: a.message ?? '',
    priority: a.priority ?? 'normal',
    autoTag: a.auto_tag ?? '',
    workflowId: a.workflow_id ?? '',
    collectionIds: Array.isArray(a.collection_ids) ? a.collection_ids : [],
    diagnosticKind: a.diagnostic_kind ?? 'technical_diagnostic',
    instructions: r.instructions ?? ''
  };
}

function summarizeConditions(c: BotRuleConditions): string[] {
  const parts: string[] = [];
  if (c.profiles && c.profiles.length > 0) parts.push(`Profil = ${c.profiles.join(' | ')}`);
  for (const m of c.metadata ?? []) {
    if (!m.key) continue;
    if (m.op === 'exists') parts.push(`${m.key} existe`);
    else if (m.op === 'neq') parts.push(`${m.key} ≠ ${m.value ?? ''}`);
    else if (m.op === 'contains') parts.push(`${m.key} ~ ${m.value ?? ''}`);
    else parts.push(`${m.key} = ${m.value ?? ''}`);
  }
  if (c.browsers && c.browsers.length > 0) parts.push(`Navigateur : ${c.browsers.join(', ')}`);
  if (c.os && c.os.length > 0) parts.push(`OS : ${c.os.join(', ')}`);
  if (c.devices && c.devices.length > 0) parts.push(`Appareil : ${c.devices.join(', ')}`);
  if (c.url_contains) parts.push(`Page ~ « ${c.url_contains} »`);
  if (c.hours === 'open') parts.push('Horaires ouverts');
  if (c.hours === 'offline') parts.push('Hors horaires');
  if (c.intent) parts.push(`« ${c.intent} »`);
  if (c.keywords && c.keywords.length > 0) parts.push(`Mots-clés : ${c.keywords.join(', ')}`);
  return parts.length > 0 ? parts : ['Tout message'];
}

function summarizeAction(
  a: BotRuleAction,
  workflows: WorkflowOption[],
  collections: CollectionOption[]
): string {
  if (a.type === 'transfer_human') return 'Transférer à un conseiller';
  if (a.type === 'launch_workflow') {
    const wf = workflows.find((w) => w.id === a.workflow_id);
    return wf ? `Lancer le parcours « ${wf.name} »` : 'Lancer un parcours';
  }
  if (a.type === 'reply_fixed') return 'Envoyer une réponse fixe';
  if (a.type === 'trigger_diagnostic') {
    if (a.diagnostic_kind === 'speed_test') return 'Lancer le test de débit';
    if (a.diagnostic_kind === 'media_test') return 'Lancer le test micro/caméra';
    return 'Lancer le diagnostic technique';
  }
  if (a.collection_ids && a.collection_ids.length > 0) {
    const names = a.collection_ids
      .map((id) => collections.find((c) => c.id === id)?.name)
      .filter((x): x is string => Boolean(x));
    return names.length > 0 ? `Répondre avec : ${names.join(', ')}` : 'Répondre avec des collections ciblées';
  }
  return 'Répondre avec les collections du bot';
}

export function RulesList({ initialBotId }: { initialBotId?: string | null }) {
  const [botId, setBotId] = useState<string>(initialBotId ?? '');
  const [bots, setBots] = useState<BotOption[]>([]);
  const [rules, setRules] = useState<BotRuleRow[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowOption[]>([]);
  const [collections, setCollections] = useState<CollectionOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [form, setForm] = useState<RuleFormState | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ entityType: 'rule'; entityId: string; title: string } | null>(
    null
  );

  const load = useCallback(async (targetId?: string) => {
    setLoading(true);
    try {
      const idToLoad = targetId ?? botId;
      const qs = idToLoad ? `?botId=${encodeURIComponent(idToLoad)}` : '';
      const res = await fetch(`/api/admin/rules${qs}`, { cache: 'no-store' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'Impossible de charger les règles.' });
        return;
      }
      if (j.botId) setBotId(j.botId);
      setBots(j.bots ?? []);
      setRules(j.rules ?? []);
      setWorkflows(j.workflows ?? []);
      setCollections(j.collections ?? []);
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors du chargement des règles.' });
    } finally {
      setLoading(false);
    }
  }, [botId]);

  useEffect(() => {
    load(initialBotId ?? undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialBotId]);

  async function moveRule(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= rules.length) return;
    const reordered = [...rules];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    setRules(reordered);
    setBusy(true);
    try {
      const res = await fetch('/api/admin/rules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bot_id: botId, ordered_ids: reordered.map((r) => r.id) })
      });
      if (!res.ok) {
        setNotice({ kind: 'error', text: 'Impossible de sauvegarder le nouvel ordre.' });
        load(botId);
      }
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors du réordonnancement.' });
      load(botId);
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(rule: BotRuleRow) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/rules/${rule.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !rule.enabled })
      });
      if (res.ok) {
        setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, enabled: !rule.enabled } : r)));
      }
    } finally {
      setBusy(false);
    }
  }

  async function deleteRule(rule: BotRuleRow) {
    if (!window.confirm(`Supprimer la règle « ${rule.name} » ?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/rules/${rule.id}`, { method: 'DELETE' });
      if (res.ok) {
        setRules((prev) => prev.filter((r) => r.id !== rule.id));
        setNotice({ kind: 'ok', text: `Règle « ${rule.name} » supprimée.` });
      }
    } finally {
      setBusy(false);
    }
  }

  async function publishRuleNow(rule: BotRuleRow) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/rules/${rule.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publish_status: 'published' })
      });
      if (res.ok) {
        setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, publish_status: 'published' } : r)));
        setNotice({ kind: 'ok', text: `Règle « ${rule.name} » publiée.` });
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveFormWithStatus(publishStatus: 'draft' | 'published') {
    if (!form || !botId) return;
    const cleanName = form.name.trim();
    if (!cleanName) return;

    if (form.actionType === 'launch_workflow' && !form.workflowId) {
      setNotice({ kind: 'error', text: 'Choisissez le parcours visuel à lancer.' });
      return;
    }

    const conditions: BotRuleConditions = {
      profiles: splitCsv(form.profilesText),
      metadata: form.metadata.filter((m) => m.key.trim()),
      browsers: splitCsv(form.browsersText),
      os: splitCsv(form.osText),
      devices: splitCsv(form.devicesText),
      url_contains: form.urlContains.trim() || undefined,
      hours: form.hours,
      intent: form.intent.trim() || undefined,
      keywords: splitCsv(form.keywordsText)
    };

    const action: BotRuleAction = {
      type: form.actionType,
      ...(form.message.trim() ? { message: form.message.trim() } : {}),
      ...(form.actionType === 'transfer_human' ? { priority: form.priority } : {}),
      ...(form.autoTag.trim() ? { auto_tag: form.autoTag.trim() } : {}),
      ...(form.actionType === 'launch_workflow' ? { workflow_id: form.workflowId } : {}),
      ...(form.actionType === 'reply_rag' && form.collectionIds.length > 0
        ? { collection_ids: form.collectionIds }
        : {}),
      ...(form.actionType === 'trigger_diagnostic' ? { diagnostic_kind: form.diagnosticKind } : {})
    };

    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(form.id ? `/api/admin/rules/${form.id}` : '/api/admin/rules', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bot_id: botId,
          name: cleanName,
          enabled: form.enabled,
          publish_status: publishStatus,
          conditions,
          action,
          instructions: form.actionType === 'reply_rag' ? form.instructions.trim() : ''
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error ?? 'Enregistrement impossible.' });
        return;
      }
      setForm(null);
      setNotice({
        kind: 'ok',
        text: publishStatus === 'draft' ? 'Brouillon enregistré (non appliqué en production).' : 'Règle publiée.'
      });
      await load(botId);
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau lors de l’enregistrement.' });
    } finally {
      setBusy(false);
    }
  }

  function saveForm(e: React.FormEvent) {
    e.preventDefault();
    void saveFormWithStatus('published');
  }

  function toggleProfileChip(prof: string) {
    if (!form) return;
    const list = splitCsv(form.profilesText);
    const has = list.some((p) => p.toLowerCase() === prof.toLowerCase());
    const next = has ? list.filter((p) => p.toLowerCase() !== prof.toLowerCase()) : [...list, prof];
    setForm({ ...form, profilesText: next.join(', ') });
  }

  return (
    <div className="space-y-4">
      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-mist-200 bg-white px-4 py-3 shadow-card">
        <div className="flex flex-wrap items-center gap-2.5">
          <label htmlFor="rules-bot-select" className="text-xs font-medium text-ink-600">
            Assistant :
          </label>
          <Select
            id="rules-bot-select"
            value={botId}
            onChange={(e) => {
              const next = e.target.value;
              setBotId(next);
              setForm(null);
              load(next);
            }}
            className="h-8 w-auto min-w-[210px] py-1 text-xs font-medium"
          >
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.brand_name} — {b.name}
              </option>
            ))}
          </Select>
          <span className="text-2xs text-ink-500">Lue de haut en bas : la première règle correspondante s’applique.</span>
        </div>

        <Button
          size="sm"
          variant="primary"
          disabled={!botId}
          onClick={() => setForm(emptyForm())}
        >
          <Icon name="plus" className="h-3.5 w-3.5" />
          Nouvelle règle
        </Button>
      </div>

      {form && (
        <Card>
          <form onSubmit={saveForm} className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-mist-200 pb-3">
              <h3 className="text-sm font-semibold text-ink">
                {form.id ? 'Modifier la règle' : 'Nouvelle règle « Quand -> Alors »'}
              </h3>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-ink-700">
                <input
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                  className="h-4 w-4 accent-lagoon-600"
                />
                Règle active
              </label>
            </div>

            <Field label="Nom de la règle *">
              <input
                required
                className={inputCls}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="ex. Transfert direct Gestionnaires, Mail non reçu Lille…"
              />
            </Field>

            {/* BLOC QUAND */}
            <div className="space-y-4 rounded-xl border border-mist-200 bg-mist-50/70 p-4">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-700">
                  1. Quand (toutes les conditions ci-dessous doivent être vraies)
                </h4>
                <span className="text-2xs text-ink-500">Insensible à la casse et aux accents</span>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold text-ink-700">Profils (liste libre)</p>
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {KNOWN_PROFILES.map((p) => {
                    const active = splitCsv(form.profilesText).some((x) => x.toLowerCase() === p);
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => toggleProfileChip(p)}
                        className={cn(
                          'rounded-full border px-2.5 py-0.5 text-2xs font-semibold capitalize transition',
                          active
                            ? 'border-lagoon-600 bg-lagoon-600 text-white'
                            : 'border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                        )}
                      >
                        {p}
                      </button>
                    );
                  })}
                </div>
                <input
                  className={inputCls}
                  value={form.profilesText}
                  onChange={(e) => setForm({ ...form, profilesText: e.target.value })}
                  placeholder="ex. gestionnaire, tuteur_externe (laisser vide = tous les profils)"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink-700">Données personnalisées (identify)</span>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      setForm({ ...form, metadata: [...form.metadata, { key: '', op: 'eq', value: '' }] })
                    }
                  >
                    <Icon name="plus" className="h-3 w-3" />
                    Ajouter une donnée
                  </Button>
                </div>
                {form.metadata.map((cond, idx) => (
                  <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_140px_1fr_auto]">
                    <input
                      className={inputCls}
                      value={cond.key}
                      onChange={(e) => {
                        const next = [...form.metadata];
                        next[idx] = { ...cond, key: e.target.value };
                        setForm({ ...form, metadata: next });
                      }}
                      placeholder="Clé (ex. plateforme)"
                    />
                    <Select
                      value={cond.op}
                      onChange={(e) => {
                        const next = [...form.metadata];
                        next[idx] = { ...cond, op: e.target.value as RuleMetadataOperator };
                        setForm({ ...form, metadata: next });
                      }}
                    >
                      <option value="eq">est égal à</option>
                      <option value="neq">est différent de</option>
                      <option value="contains">contient</option>
                      <option value="exists">existe</option>
                    </Select>
                    {cond.op !== 'exists' ? (
                      <input
                        className={inputCls}
                        value={cond.value ?? ''}
                        onChange={(e) => {
                          const next = [...form.metadata];
                          next[idx] = { ...cond, value: e.target.value };
                          setForm({ ...form, metadata: next });
                        }}
                        placeholder="Valeur (ex. Lille)"
                      />
                    ) : (
                      <div className="flex items-center px-2 text-2xs text-ink-500">Toute valeur non vide</div>
                    )}
                    <IconButton
                      label="Retirer cette donnée"
                      onClick={() => setForm({ ...form, metadata: form.metadata.filter((_, i) => i !== idx) })}
                    >
                      <Icon name="trash" className="h-3.5 w-3.5" />
                    </IconButton>
                  </div>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Navigateur">
                  <input
                    className={inputCls}
                    value={form.browsersText}
                    onChange={(e) => setForm({ ...form, browsersText: e.target.value })}
                    placeholder="Chrome, Safari…"
                  />
                </Field>
                <Field label="Système (OS)">
                  <input
                    className={inputCls}
                    value={form.osText}
                    onChange={(e) => setForm({ ...form, osText: e.target.value })}
                    placeholder="Windows, macOS, iOS…"
                  />
                </Field>
                <Field label="URL contient">
                  <input
                    className={inputCls}
                    value={form.urlContains}
                    onChange={(e) => setForm({ ...form, urlContains: e.target.value })}
                    placeholder="/examen, /inscription…"
                  />
                </Field>
                <Field label="Horaires">
                  <Select
                    value={form.hours}
                    onChange={(e) => setForm({ ...form, hours: e.target.value as 'any' | 'open' | 'offline' })}
                  >
                    <option value="any">Peu importe</option>
                    <option value="open">Équipe ouverte</option>
                    <option value="offline">Hors horaires</option>
                  </Select>
                </Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Intention (en langage courant)"
                  hint="Soyez précis pour ne pas capter des questions que la base sait déjà traiter."
                >
                  <input
                    className={inputCls}
                    value={form.intent}
                    onChange={(e) => setForm({ ...form, intent: e.target.value })}
                    placeholder="ex. Je n'ai pas reçu le mail d'activation"
                  />
                </Field>
                <Field label="Mots-clés (séparés par virgules)">
                  <input
                    className={inputCls}
                    value={form.keywordsText}
                    onChange={(e) => setForm({ ...form, keywordsText: e.target.value })}
                    placeholder="ex. mail, activation, convocation"
                  />
                </Field>
              </div>
            </div>

            {/* BLOC ALORS */}
            <div className="space-y-4 rounded-xl border border-lagoon-200 bg-lagoon-50/40 p-4">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-lagoon-700">2. Alors</h4>

              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Action à exécuter">
                  <Select
                    value={form.actionType}
                    onChange={(e) => setForm({ ...form, actionType: e.target.value as BotRuleActionType })}
                  >
                    <option value="reply_rag">Répondre avec les collections (+ consignes)</option>
                    <option value="launch_workflow">Lancer un parcours visuel</option>
                    <option value="transfer_human">Transférer à un conseiller</option>
                    <option value="reply_fixed">Envoyer une réponse fixe</option>
                    <option value="trigger_diagnostic">Lancer un diagnostic (micro / débit / bug)</option>
                  </Select>
                </Field>

                <Field label="Tag automatique (facultatif)">
                  <input
                    className={inputCls}
                    value={form.autoTag}
                    onChange={(e) => setForm({ ...form, autoTag: e.target.value })}
                    placeholder="ex. Gestionnaire, Lille, Urgent…"
                  />
                </Field>
              </div>

              {form.actionType === 'launch_workflow' && (
                <Field label="Parcours visuel à lancer *">
                  <Select
                    value={form.workflowId}
                    onChange={(e) => setForm({ ...form, workflowId: e.target.value })}
                  >
                    <option value="">— Choisir un parcours —</option>
                    {workflows.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}{w.enabled ? '' : ' (désactivé)'}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}

              {form.actionType === 'reply_rag' && (
                <>
                  <div>
                    <p className="mb-1.5 text-xs font-semibold text-ink-700">
                      Collections consultées (laisser tout décoché = toutes les collections du bot)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {collections.map((col) => {
                        const active = form.collectionIds.includes(col.id);
                        return (
                          <button
                            key={col.id}
                            type="button"
                            onClick={() => {
                              const next = active
                                ? form.collectionIds.filter((id) => id !== col.id)
                                : [...form.collectionIds, col.id];
                              setForm({ ...form, collectionIds: next });
                            }}
                            className={cn(
                              'rounded-full border px-2.5 py-1 text-2xs font-semibold transition',
                              active
                                ? 'border-lagoon-600 bg-lagoon-600 text-white'
                                : 'border-mist-300 bg-white text-ink-600 hover:bg-mist-100'
                            )}
                          >
                            {col.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <Field
                    label="Consignes propres à cette règle / ce profil"
                    hint="Ajoutées aux consignes générales de l'assistant uniquement lorsque cette règle s'applique."
                  >
                    <Textarea
                      rows={3}
                      value={form.instructions}
                      onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                      placeholder="ex. Vouvoie l'intervenant et demande son numéro de session s'il bloque."
                    />
                  </Field>
                </>
              )}

              {form.actionType === 'transfer_human' && (
                <Field label="Priorité du ticket">
                  <Select
                    value={form.priority}
                    onChange={(e) =>
                      setForm({ ...form, priority: e.target.value as 'low' | 'normal' | 'high' | 'urgent' })
                    }
                  >
                    <option value="low">Basse</option>
                    <option value="normal">Normale</option>
                    <option value="high">Haute</option>
                    <option value="urgent">Urgente</option>
                  </Select>
                </Field>
              )}

              {form.actionType === 'trigger_diagnostic' && (
                <Field label="Type de diagnostic">
                  <Select
                    value={form.diagnosticKind}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        diagnosticKind: e.target.value as 'speed_test' | 'media_test' | 'technical_diagnostic'
                      })
                    }
                  >
                    <option value="media_test">Test Micro &amp; Caméra</option>
                    <option value="speed_test">Test de débit internet</option>
                    <option value="technical_diagnostic">Résumé technique (erreurs navigateur)</option>
                  </Select>
                </Field>
              )}

              {(form.actionType === 'transfer_human' ||
                form.actionType === 'reply_fixed' ||
                form.actionType === 'trigger_diagnostic') && (
                <Field
                  label="Message envoyé au visiteur"
                  hint="Supporte {{nom}}, {{plateforme}}, {{os}}, {{navigateur}} et les images Markdown ![alt](https://...)."
                >
                  <Textarea
                    rows={3}
                    value={form.message}
                    onChange={(e) => setForm({ ...form, message: e.target.value })}
                    placeholder="Bonjour {{nom}}, je vous mets en relation avec un conseiller…"
                  />
                </Field>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button type="button" size="sm" onClick={() => setForm(null)}>
                Annuler
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={busy || !form.name.trim()}
                onClick={() => void saveFormWithStatus('draft')}
              >
                Enregistrer en brouillon
              </Button>
              <Button type="submit" size="sm" variant="primary" disabled={busy || !form.name.trim()}>
                {busy ? 'Publication…' : 'Publier'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* TABLEAU ORDONNÉ DES RÈGLES */}
      <div className="overflow-hidden rounded-xl border border-mist-200 bg-white shadow-card">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-mist-200 bg-mist-50 text-2xs uppercase tracking-wider text-ink-500">
              <th className="w-16 px-3 py-2.5 font-semibold">Ordre</th>
              <th className="px-3 py-2.5 font-semibold">Règle &amp; Quand</th>
              <th className="px-3 py-2.5 font-semibold">Alors</th>
              <th className="w-36 px-3 py-2.5 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-mist-200">
            {loading ? (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-ink-500">
                  Chargement des règles…
                </td>
              </tr>
            ) : (
              <>
                {rules.map((r, idx) => (
                  <tr key={r.id} className={cn('transition-colors hover:bg-mist-50/70', !r.enabled && 'opacity-55')}>
                    <td className="px-3 py-3 align-top">
                      <div className="flex items-center gap-1">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-mist-100 text-2xs font-bold text-ink-700">
                          {idx + 1}
                        </span>
                        <div className="flex flex-col">
                          <button
                            type="button"
                            disabled={idx === 0 || busy}
                            onClick={() => moveRule(idx, -1)}
                            aria-label={`Monter ${r.name}`}
                            className="text-[10px] leading-none text-ink-500 hover:text-ink disabled:opacity-30"
                          >
                            ▲
                          </button>
                          <button
                            type="button"
                            disabled={idx === rules.length - 1 || busy}
                            onClick={() => moveRule(idx, 1)}
                            aria-label={`Descendre ${r.name}`}
                            className="text-[10px] leading-none text-ink-500 hover:text-ink disabled:opacity-30"
                          >
                            ▼
                          </button>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-ink">{r.name}</p>
                        {r.publish_status === 'draft' ? (
                          <Badge tone="warning">Brouillon</Badge>
                        ) : (
                          <Badge tone="success">Publiée</Badge>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {summarizeConditions(r.conditions).map((lbl, i) => (
                          <Badge key={i} tone="neutral">
                            {lbl}
                          </Badge>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <p className="font-medium text-lagoon-700">
                        {summarizeAction(r.action, workflows, collections)}
                      </p>
                      {r.instructions && (
                        <p className="mt-0.5 line-clamp-1 text-2xs text-ink-500">
                          Consignes : {r.instructions}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right align-top">
                      <div className="inline-flex items-center gap-1">
                        {r.publish_status === 'draft' && (
                          <Button size="sm" variant="primary" disabled={busy} onClick={() => publishRuleNow(r)}>
                            Publier
                          </Button>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleEnabled(r)}
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                            r.enabled
                              ? 'border-lagoon-300 bg-lagoon-50 text-lagoon-700'
                              : 'border-mist-300 bg-mist-100 text-ink-500'
                          )}
                        >
                          {r.enabled ? 'Active' : 'Off'}
                        </button>
                        <IconButton
                          label={`Historique de ${r.name}`}
                          onClick={() => setHistoryTarget({ entityType: 'rule', entityId: r.id, title: r.name })}
                        >
                          <Icon name="clock" className="h-3.5 w-3.5" />
                        </IconButton>
                        <IconButton label={`Modifier ${r.name}`} onClick={() => setForm(ruleToForm(r))}>
                          <Icon name="edit" className="h-3.5 w-3.5" />
                        </IconButton>
                        <IconButton
                          label={`Supprimer ${r.name}`}
                          onClick={() => deleteRule(r)}
                          className="hover:bg-coral-50 hover:text-coral-600"
                        >
                          <Icon name="trash" className="h-3.5 w-3.5" />
                        </IconButton>
                      </div>
                    </td>
                  </tr>
                ))}

                {/* Dernière ligne implicite toujours active */}
                <tr className="bg-mist-50/80">
                  <td className="px-3 py-3">
                    <Badge tone="info">Dernier</Badge>
                  </td>
                  <td className="px-3 py-3 font-medium text-ink-700">Tous les autres cas</td>
                  <td className="px-3 py-3 font-medium text-ink">
                    Répondre avec les collections abonnées du bot (et repli si hors horaires / erreur IA)
                  </td>
                  <td className="px-3 py-3 text-right text-2xs text-ink-500">Automatique</td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>

      <RevisionHistoryModal target={historyTarget} onClose={() => setHistoryTarget(null)} />
    </div>
  );
}
