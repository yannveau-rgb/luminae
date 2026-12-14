'use client';

/**
 * Gestionnaire des workflows intelligents et automatisations (Design épuré & moderne Lumen).
 * Gère les règles linéaires et le Studio Visuel Flow Canvas avec portée multi-bots dynamique.
 */

import { useCallback, useEffect, useState } from 'react';
import { Card, EmptyState, Field, FormNotice, SaveButton, SectionHeader, SkeletonCard, inputCls } from './parts';
import { type WorkflowActionType, type WorkflowRule, type WorkflowTriggerType, WORKFLOW_TEMPLATES } from '@/lib/workflow-types';
import { type VisualWorkflow, VISUAL_WORKFLOW_TEMPLATES } from '@/lib/visual-workflow';
import { FlowCanvas } from './flow-canvas';
import { Badge, Button, IconButton, Modal } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn, isUuid } from '@/lib/utils';
import {
  BotScopeSelector,
  ResourceScopeBadges,
  type LinkedBotSummary,
  type ScopeBrandOption
} from './bot-scope-selector';
import { RevisionHistoryModal } from './revision-history-modal';

type ScopedRule = WorkflowRule & {
  scope?: 'global' | 'scoped';
  bot_ids?: string[];
  bots?: LinkedBotSummary[];
};

type ScopedVisual = VisualWorkflow & {
  publish_status?: 'draft' | 'published';
  scope?: 'global' | 'scoped';
  bot_ids?: string[];
  bots?: LinkedBotSummary[];
};

const AI_STARTER_PROMPTS = [
  {
    label: 'Accueillir hors horaires',
    prompt:
      'Quand un visiteur écrit en dehors des horaires d’ouverture, lui dire que l’équipe répond dès la réouverture et lui proposer de laisser son problème ou consulter le centre d’aide.'
  },
  {
    label: 'Trier SAV / Devis / Facturation',
    prompt:
      'Dès qu’un visiteur demande de l’aide, proposer 3 boutons : Suivi de commande / SAV, Demande de devis, Question de facturation, avec une réponse adaptée et un tag sur chaque branche.'
  },
  {
    label: 'Escalader une urgence',
    prompt:
      'Quand un message contient urgent, bloqué ou panne, envoyer un message rassurant, ajouter le tag Urgence et ajouter une note interne prioritaire pour l’équipe.'
  },
  {
    label: 'Répondre sur les tarifs',
    prompt:
      'Quand un visiteur pose une question sur les prix ou tarifs, proposer de choisir entre Offre Découverte, Offre Pro ou Être rappelé par un conseiller.'
  },
  {
    label: 'Diagnostic débit / micro / bug',
    prompt:
      'Quand un visiteur rencontre un souci technique, lui proposer 3 boutons (Lenteur internet, Problème micro ou caméra, Bug sur la page) puis déclencher le test interactif correspondant.'
  }
];

function summarizeRule(wf: WorkflowRule): string {
  const keywords = (wf.conditions?.keywords ?? []).filter(Boolean);
  let when = 'Quand un message est reçu';
  if (wf.trigger === 'message_received') {
    when = keywords.length > 0 ? `Quand un message contient « ${keywords.slice(0, 3).join(', ')} »` : 'À chaque nouveau message';
  } else if (wf.trigger === 'intent_detected') {
    when = keywords.length > 0 ? `Quand le sujet concerne « ${keywords.slice(0, 3).join(', ')} »` : 'Quand une intention est détectée';
  } else if (wf.trigger === 'page_visited') {
    when = wf.conditions?.url_contains
      ? `Sur une page contenant « ${wf.conditions.url_contains} »`
      : 'À la visite d’une page';
  } else if (wf.trigger === 'after_hours') {
    when = 'En dehors des horaires d’ouverture';
  }

  const actionLabels = (wf.actions ?? []).slice(0, 3).map((a) => {
    if (a.type === 'send_message') return 'Envoyer un message';
    if (a.type === 'add_tag') return a.payload ? `Tag « ${a.payload} »` : 'Ajouter un tag';
    if (a.type === 'add_internal_note') return 'Note interne';
    if (a.type === 'suggest_call') return 'Proposer un rappel';
    if (a.type === 'send_webhook') return 'Notifier un outil externe';
    if (a.type === 'trigger_speed_test') return 'Test de débit internet';
    if (a.type === 'trigger_media_test') return 'Test Micro & Caméra';
    if (a.type === 'trigger_technical_diagnostic') return 'Résumé technique';
    if (a.type === 'launch_workflow') return a.payload ? `Parcours « ${a.payload} »` : 'Lancer un parcours';
    return 'Action';
  });

  if (actionLabels.length === 0) return when;
  return `${when} → ${actionLabels.join(' · ')}`;
}

function linkedVisualOf(wf: WorkflowRule, visual: ScopedVisual[]): ScopedVisual | undefined {
  return visual.find((v) => v.id === wf.id || v.name === wf.name);
}

function createBlankDraftVisual(scope: 'global' | 'scoped', botIds: string[]): ScopedVisual {
  const now = Date.now();
  const trigId = `node_trig_${now}`;
  const msgId = `node_msg_${now}`;
  return {
    id: `vwf_${now}`,
    name: 'Nouveau scénario',
    description: 'Scénario créé en brouillon — testez-le avant de le publier.',
    enabled: false,
    execution_count: 0,
    last_executed_at: null,
    scope,
    bot_ids: botIds,
    nodes: [
      {
        id: trigId,
        type: 'trigger',
        title: 'Déclencheur',
        position: { x: 400, y: 40 },
        data: { triggerType: 'message_received', keywords: ['aide'] }
      },
      {
        id: msgId,
        type: 'message',
        title: 'Réponse d’accueil',
        position: { x: 400, y: 190 },
        data: { message: 'Bonjour ! Comment puis-je vous aider aujourd’hui ?' }
      }
    ],
    edges: [{ id: `edge_${now}`, source: trigId, target: msgId }]
  };
}

export function WorkflowsPanel({ initialBotId }: { initialBotId?: string } = {}) {
  const [workflows, setWorkflows] = useState<ScopedRule[]>([]);
  const [visualWorkflows, setVisualWorkflows] = useState<ScopedVisual[]>([]);
  const [brands, setBrands] = useState<ScopeBrandOption[]>([]);
  const [filterBrandId, setFilterBrandId] = useState<string>('all');
  const [filterBotId, setFilterBotId] = useState<string>(initialBotId ?? 'all');
  const [filterScope, setFilterScope] = useState<'all' | 'global' | 'scoped'>('all');

  const [loadFailed, setLoadFailed] = useState(false);
  const [activeVisualWf, setActiveVisualWf] = useState<ScopedVisual | null>(null);
  const [visualScope, setVisualScope] = useState<'global' | 'scoped'>('scoped');
  const [visualBotIds, setVisualBotIds] = useState<string[]>([]);
  const [visualScopeDrawerOpen, setVisualScopeDrawerOpen] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<{ entityType: 'workflow'; entityId: string; title: string } | null>(
    null
  );

  const [initialAiPrompt, setInitialAiPrompt] = useState<string | undefined>(undefined);
  const [aiQuickPrompt, setAiQuickPrompt] = useState('');
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [editingWf, setEditingWf] = useState<ScopedRule | null>(null);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [wfRes, brRes] = await Promise.all([
        fetch('/api/admin/workflows', { cache: 'no-store' }),
        fetch('/api/admin/brands', { cache: 'no-store' })
      ]);

      if (brRes.ok) {
        const bj = await brRes.json().catch(() => ({}));
        const loadedBrands: ScopeBrandOption[] = (bj.brands ?? []).map((b: any) => ({
          id: b.id,
          name: b.name,
          primary_color: b.primary_color || '#0B7A6E',
          status: b.status,
          bots: b.bots ?? []
        }));
        setBrands(loadedBrands);
        if (initialBotId) {
          const owner = loadedBrands.find((b) => b.bots.some((bt) => bt.id === initialBotId));
          if (owner) setFilterBrandId(owner.id);
        }
      }

      if (!wfRes.ok) throw new Error('http');
      const j = await wfRes.json();
      const rows: any[] = Array.isArray(j.workflows) ? j.workflows : [];

      const rules: ScopedRule[] = [];
      const visuals: ScopedVisual[] = [];
      for (const row of rows) {
        const def = (row.definition && typeof row.definition === 'object' ? row.definition : {}) as Record<string, any>;
        const baseMeta = {
          id: row.id,
          name: row.name,
          description: row.description ?? '',
          enabled: Boolean(row.enabled),
          execution_count: Number(row.execution_count ?? 0),
          last_executed_at: row.last_executed_at ?? null,
          scope: (row.scope === 'global' ? 'global' : 'scoped') as 'global' | 'scoped',
          bot_ids: Array.isArray(row.bot_ids) ? row.bot_ids : [],
          bots: Array.isArray(row.bots) ? row.bots : []
        };
        if (row.kind === 'visual') {
          visuals.push({
            ...baseMeta,
            nodes: Array.isArray(def.nodes) ? def.nodes : [],
            edges: Array.isArray(def.edges) ? def.edges : []
          });
        } else {
          rules.push({
            ...baseMeta,
            trigger: def.trigger || 'message_received',
            trigger_value: def.trigger_value,
            conditions: def.conditions || { keywords: [] },
            actions: Array.isArray(def.actions) ? def.actions : []
          });
        }
      }
      setWorkflows(rules);
      setVisualWorkflows(visuals);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [initialBotId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  function defaultTargetBotIds(): string[] {
    if (filterBotId !== 'all') return [filterBotId];
    if (filterBrandId !== 'all') {
      const br = brands.find((b) => b.id === filterBrandId);
      if (br && br.bots.length > 0) return br.bots.map((bt) => bt.id);
    }
    const allBots = brands.flatMap((b) => b.bots);
    return allBots.length === 1 ? [allBots[0].id] : [];
  }

  function openVisualEditor(v: ScopedVisual, aiPrompt?: string) {
    setInitialAiPrompt(aiPrompt);
    setVisualScope(v.scope === 'global' ? 'global' : 'scoped');
    setVisualBotIds(v.bot_ids && v.bot_ids.length > 0 ? v.bot_ids : defaultTargetBotIds());
    setVisualScopeDrawerOpen(false);
    setActiveVisualWf(v);
  }

  async function saveWorkflowApi(payload: {
    id?: string;
    kind: 'linear' | 'visual';
    name: string;
    description: string;
    enabled: boolean;
    scope: 'global' | 'scoped';
    bot_ids: string[];
    definition: Record<string, unknown>;
  }): Promise<boolean> {
    if (loadFailed) {
      setNotice({ kind: 'error', text: 'Scénarios non chargés : rechargez la page avant de modifier.' });
      return false;
    }
    if (payload.scope === 'scoped' && payload.bot_ids.length === 0) {
      setNotice({
        kind: 'error',
        text: 'Sélectionnez au moins un assistant associé (ou choisissez le partage global).'
      });
      return false;
    }
    setBusy(true);
    setNotice(null);
    try {
      const isExisting = Boolean(payload.id && isUuid(payload.id));
      const res = await fetch(isExisting ? `/api/admin/workflows/${payload.id}` : '/api/admin/workflows', {
        method: isExisting ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error || 'Impossible d’enregistrer le workflow.' });
        return false;
      }
      await loadAll();
      setNotice({ kind: 'ok', text: 'Workflow enregistré.' });
      return true;
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : rien n’a été enregistré.' });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveVisualWf(savedWf: VisualWorkflow): Promise<boolean> {
    const ok = await saveWorkflowApi({
      id: savedWf.id,
      kind: 'visual',
      name: savedWf.name,
      description: savedWf.description ?? '',
      enabled: savedWf.enabled,
      scope: visualScope,
      bot_ids: visualScope === 'global' ? [] : visualBotIds,
      definition: {
        nodes: savedWf.nodes,
        edges: savedWf.edges
      }
    });
    if (ok) {
      setInitialAiPrompt(undefined);
      setActiveVisualWf(null);
      setVisualScopeDrawerOpen(false);
    }
    return ok;
  }

  async function toggleEnabled(id: string, currentEnabled: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/workflows/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !currentEnabled })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'error', text: j.error || 'Impossible de modifier le statut.' });
        return;
      }
      await loadAll();
      setNotice({ kind: 'ok', text: !currentEnabled ? 'Workflow mis en ligne.' : 'Workflow repassé en brouillon.' });
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau.' });
    } finally {
      setBusy(false);
    }
  }

  async function deleteWorkflowById(id: string, name: string) {
    if (!window.confirm(`Supprimer le scénario « ${name} » ?`)) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/workflows/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        setNotice({ kind: 'error', text: 'La suppression a échoué.' });
        return;
      }
      await loadAll();
      setNotice({ kind: 'ok', text: 'Scénario supprimé.' });
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau.' });
    } finally {
      setBusy(false);
    }
  }

  async function duplicateWorkflow(wf: ScopedRule) {
    await saveWorkflowApi({
      kind: 'linear',
      name: `${wf.name} (Copie)`,
      description: wf.description,
      enabled: false,
      scope: wf.scope === 'global' ? 'global' : 'scoped',
      bot_ids: wf.bot_ids ?? defaultTargetBotIds(),
      definition: {
        trigger: wf.trigger,
        trigger_value: wf.trigger_value,
        conditions: wf.conditions,
        actions: wf.actions
      }
    });
  }

  function exportAllWorkflows() {
    const pkg = {
      format: 'luminae-workflows',
      version: 1,
      metadata: {
        exportedAt: new Date().toISOString(),
        sourceApp: 'luminae',
        totalWorkflows: workflows.length + visualWorkflows.length
      },
      workflows: [
        ...visualWorkflows.map((v) => ({ type: 'visual' as const, data: v })),
        ...workflows.map((w) => ({ type: 'rule' as const, data: w }))
      ]
    };
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(pkg, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute('href', dataStr);
    dlAnchor.setAttribute('download', `luminae_workflows_catalogue_${new Date().toISOString().slice(0, 10)}.json`);
    dlAnchor.click();
  }

  function handleImportCatalogue(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const raw = event.target?.result as string;
        const parsed = JSON.parse(raw);
        const fallbackBots = defaultTargetBotIds();
        const items: Array<{ type: 'visual' | 'rule'; data: any }> = [];

        if (parsed.format === 'luminae-workflows' && Array.isArray(parsed.workflows)) {
          for (const item of parsed.workflows) {
            if (item?.data) items.push({ type: item.type === 'visual' ? 'visual' : 'rule', data: item.data });
          }
        } else if (parsed.format === 'luminae-workflows' && parsed.workflow) {
          const isVis = parsed.type === 'visual' || Array.isArray(parsed.workflow.nodes);
          items.push({ type: isVis ? 'visual' : 'rule', data: parsed.workflow });
        } else if (Array.isArray(parsed.nodes)) {
          items.push({ type: 'visual', data: parsed });
        } else {
          setNotice({ kind: 'error', text: 'Format de fichier de workflows non reconnu.' });
          return;
        }

        let imported = 0;
        for (const it of items) {
          const d = it.data;
          const scope: 'global' | 'scoped' = d.scope === 'global' ? 'global' : 'scoped';
          const botIds = Array.isArray(d.bot_ids) && d.bot_ids.length > 0 ? d.bot_ids : fallbackBots;
          const ok = await saveWorkflowApi({
            kind: it.type === 'visual' ? 'visual' : 'linear',
            name: String(d.name || 'Scénario importé').slice(0, 120),
            description: String(d.description || '').slice(0, 400),
            enabled: false,
            scope,
            bot_ids: scope === 'global' ? [] : botIds,
            definition:
              it.type === 'visual'
                ? { nodes: d.nodes ?? [], edges: d.edges ?? [] }
                : { trigger: d.trigger ?? 'message_received', trigger_value: d.trigger_value, conditions: d.conditions ?? {}, actions: d.actions ?? [] }
          });
          if (ok) imported++;
        }
        if (imported > 0) {
          setNotice({ kind: 'ok', text: `${imported} scénario(x) importé(s) en brouillon.` });
        }
      } catch (err: any) {
        setNotice({ kind: 'error', text: 'Erreur lors de la lecture du JSON : ' + (err?.message || '') });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function saveEdited(e: React.FormEvent) {
    e.preventDefault();
    if (!editingWf) return;
    const scope: 'global' | 'scoped' = editingWf.scope === 'global' ? 'global' : 'scoped';
    const ok = await saveWorkflowApi({
      id: editingWf.id,
      kind: 'linear',
      name: editingWf.name,
      description: editingWf.description,
      enabled: editingWf.enabled,
      scope,
      bot_ids: scope === 'global' ? [] : (editingWf.bot_ids ?? []),
      definition: {
        trigger: editingWf.trigger,
        trigger_value: editingWf.trigger_value,
        conditions: editingWf.conditions,
        actions: editingWf.actions
      }
    });
    if (ok) setEditingWf(null);
  }

  function createNew() {
    setEditingWf({
      id: `wf_${Date.now()}`,
      name: 'Nouveau Scénario',
      description: 'Déclenche une action selon les intentions du visiteur.',
      enabled: false,
      scope: 'scoped',
      bot_ids: defaultTargetBotIds(),
      trigger: 'message_received',
      conditions: { keywords: ['aide'] },
      actions: [{ type: 'send_message', payload: 'Bonjour ! Comment pouvons-nous vous assister ?' }],
      execution_count: 0
    });
  }

  function addAction(type: WorkflowActionType) {
    if (!editingWf) return;
    const defaultPayload =
      type === 'send_message'
        ? 'Bonjour ! Que pouvons-nous faire pour vous ?'
        : type === 'add_tag'
          ? 'Nouveau Tag'
          : type === 'add_internal_note'
            ? 'Note interne déclenchée par le workflow.'
            : type === 'suggest_call'
              ? 'Demander un rappel'
              : 'https://webhook.site/...';
    setEditingWf({
      ...editingWf,
      actions: [...editingWf.actions, { type, payload: defaultPayload }]
    });
  }

  function updateAction(index: number, payload: string) {
    if (!editingWf) return;
    const nextActions = [...editingWf.actions];
    nextActions[index] = { ...nextActions[index], payload };
    setEditingWf({ ...editingWf, actions: nextActions });
  }

  function removeAction(index: number) {
    if (!editingWf) return;
    const nextActions = editingWf.actions.filter((_, i) => i !== index);
    setEditingWf({ ...editingWf, actions: nextActions });
  }

  function addTemplate(template: WorkflowRule) {
    setTemplatePickerOpen(false);
    setEditingWf({
      ...template,
      id: `wf_${Date.now()}`,
      enabled: false,
      scope: 'scoped',
      bot_ids: defaultTargetBotIds(),
      execution_count: 0,
      last_executed_at: null
    });
  }

  function openVisualTemplate(vTmpl: VisualWorkflow) {
    setTemplatePickerOpen(false);
    openVisualEditor({
      ...vTmpl,
      id: `vwf_${Date.now()}`,
      enabled: false,
      scope: 'scoped',
      bot_ids: defaultTargetBotIds(),
      execution_count: 0,
      last_executed_at: null
    });
  }

  function openWithAiPrompt(promptText: string) {
    const clean = promptText.trim();
    if (!clean) return;
    openVisualEditor(createBlankDraftVisual('scoped', defaultTargetBotIds()), clean);
    setAiQuickPrompt('');
  }

  function matchesScopeFilters(item: { scope?: 'global' | 'scoped'; bot_ids?: string[]; bots?: LinkedBotSummary[] }): boolean {
    const sc = item.scope === 'global' ? 'global' : 'scoped';
    if (filterScope !== 'all' && sc !== filterScope) return false;
    if (filterBotId !== 'all') {
      return sc === 'global' || (item.bot_ids ?? []).includes(filterBotId);
    }
    if (filterBrandId !== 'all') {
      return sc === 'global' || (item.bots ?? []).some((b) => b.brand_id === filterBrandId);
    }
    return true;
  }

  const visibleBotsForFilter =
    filterBrandId === 'all'
      ? brands.flatMap((b) => b.bots.map((bt) => ({ ...bt, brandName: b.name })))
      : (brands.find((b) => b.id === filterBrandId)?.bots ?? []).map((bt) => ({
          ...bt,
          brandName: brands.find((b) => b.id === filterBrandId)?.name ?? ''
        }));

  const filteredVisual = visualWorkflows.filter(matchesScopeFilters);
  const filteredLinear = workflows.filter(matchesScopeFilters);

  const linkedVisualIds = new Set(
    filteredLinear
      .map((wf) => linkedVisualOf(wf, filteredVisual)?.id)
      .filter((id): id is string => Boolean(id))
  );
  const standaloneVisual = filteredVisual.filter((v) => !linkedVisualIds.has(v.id));

  // ── VUE DU STUDIO VISUEL PLEIN ÉCRAN ──────────────────────────────────────
  if (activeVisualWf) {
    const resolvedBots = visualBotIds
      .map((id) => {
        for (const b of brands) {
          const bt = b.bots.find((x) => x.id === id);
          if (bt) {
            return {
              id: bt.id,
              name: bt.name,
              display_name: bt.display_name,
              brand_id: b.id,
              brand_name: b.name,
              brand_color: b.primary_color
            };
          }
        }
        return null;
      })
      .filter((x): x is LinkedBotSummary => Boolean(x));

    return (
      <div className="space-y-3">
        <div className="rounded-xl border border-mist-200 bg-white px-4 py-2.5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-ink">Bots associés :</span>
              <ResourceScopeBadges scope={visualScope} bots={resolvedBots} />
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setVisualScopeDrawerOpen((v) => !v)}
            >
              <Icon name="agent" className="h-3.5 w-3.5" />
              {visualScopeDrawerOpen ? 'Masquer la portée' : 'Choisir les bots'}
            </Button>
          </div>
          {visualScopeDrawerOpen && (
            <div className="mt-3 border-t border-mist-200 pt-3">
              <BotScopeSelector
                scope={visualScope}
                botIds={visualBotIds}
                brands={brands}
                resourceLabel="ce scénario"
                onChange={({ scope, botIds }) => {
                  setVisualScope(scope);
                  setVisualBotIds(botIds);
                }}
              />
            </div>
          )}
        </div>

        <FlowCanvas
          workflow={activeVisualWf}
          initialAiPrompt={initialAiPrompt}
          onSave={handleSaveVisualWf}
          onClose={() => {
            setInitialAiPrompt(undefined);
            setActiveVisualWf(null);
            setVisualScopeDrawerOpen(false);
          }}
        />
      </div>
    );
  }

  // ── VUE ÉDITEUR CLASSIQUE ──────────────────────────────────────────────────
  if (editingWf) {
    return (
      <form onSubmit={saveEdited} className="mx-auto max-w-4xl animate-fade-in space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeader
            title={editingWf.name || 'Éditer le workflow'}
            description="Définissez les conditions, la portée multi-bots et les actions automatisées."
          />
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" onClick={() => setEditingWf(null)}>
              Annuler
            </Button>
            <SaveButton busy={busy} label="Enregistrer" />
          </div>
        </div>

        <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

        <Card className="space-y-3.5 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nom du workflow" required>
              <input
                className={inputCls}
                value={editingWf.name}
                onChange={(e) => setEditingWf({ ...editingWf, name: e.target.value })}
                required
              />
            </Field>

            <Field label="Description rapide">
              <input
                className={inputCls}
                value={editingWf.description}
                onChange={(e) => setEditingWf({ ...editingWf, description: e.target.value })}
                placeholder="Ex: Qualification lead, SAV..."
              />
            </Field>
          </div>

          {/* Portée multi-bots */}
          <BotScopeSelector
            scope={editingWf.scope === 'global' ? 'global' : 'scoped'}
            botIds={editingWf.bot_ids ?? []}
            brands={brands}
            disabled={busy}
            resourceLabel="ce workflow"
            onChange={({ scope, botIds }) => setEditingWf({ ...editingWf, scope, bot_ids: botIds })}
          />

          {/* Déclencheur */}
          <div className="space-y-2.5 rounded-lg border border-mist-200 bg-mist-50 p-3">
            <p className="flex items-center gap-2 text-ui font-semibold text-ink">
              <span className="flex h-5 w-5 items-center justify-center rounded-md bg-sun-100 text-2xs font-semibold text-sun-700">
                1
              </span>
              <span>Déclencheur</span>
            </p>

            <select
              className={inputCls}
              value={editingWf.trigger}
              onChange={(e) =>
                setEditingWf({
                  ...editingWf,
                  trigger: e.target.value as WorkflowTriggerType
                })
              }
            >
              <option value="message_received">Message visiteur reçu</option>
              <option value="intent_detected">Intention spécifique détectée par l’IA</option>
              <option value="page_visited">Visite d’une page (/panier, /tarifs)</option>
              <option value="after_hours">Hors horaires d’ouverture</option>
            </select>

            {editingWf.trigger === 'intent_detected' && (
              <Field label="Intention ciblée">
                <select
                  className={inputCls}
                  value={editingWf.trigger_value ?? 'pricing_subscription'}
                  onChange={(e) => setEditingWf({ ...editingWf, trigger_value: e.target.value })}
                >
                  <option value="pricing_subscription">Tarifs, Forfaits & Devis</option>
                  <option value="orders_shipping">Suivi de Commande & Livraison</option>
                  <option value="refunds_returns">Retours & Remboursements</option>
                  <option value="tech_support_access">Support Technique</option>
                  <option value="security_gdpr">Données & RGPD</option>
                </select>
              </Field>
            )}

            {editingWf.trigger === 'page_visited' && (
              <Field label="Chemin d'URL">
                <input
                  className={inputCls}
                  value={editingWf.trigger_value ?? 'panier'}
                  onChange={(e) => setEditingWf({ ...editingWf, trigger_value: e.target.value })}
                  placeholder="/panier"
                />
              </Field>
            )}
          </div>

          {/* Conditions */}
          <div className="space-y-2.5 rounded-lg border border-mist-200 bg-mist-50 p-3">
            <p className="flex items-center gap-2 text-ui font-semibold text-ink">
              <span className="flex h-5 w-5 items-center justify-center rounded-md bg-aurora-100 text-2xs font-semibold text-aurora-600">
                2
              </span>
              <span>Conditions (mots-clés / URL)</span>
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mots-clés déclencheurs" hint="Séparés par des virgules">
                <input
                  className={inputCls}
                  value={(editingWf.conditions.keywords ?? []).join(', ')}
                  onChange={(e) =>
                    setEditingWf({
                      ...editingWf,
                      conditions: {
                        ...editingWf.conditions,
                        keywords: e.target.value.split(',').map((k) => k.trim()).filter(Boolean)
                      }
                    })
                  }
                  placeholder="tarif, devis, problème, commande"
                />
              </Field>

              <Field label="URL contient">
                <input
                  className={inputCls}
                  value={editingWf.conditions.url_contains ?? ''}
                  onChange={(e) =>
                    setEditingWf({
                      ...editingWf,
                      conditions: { ...editingWf.conditions, url_contains: e.target.value }
                    })
                  }
                  placeholder="/tarifs"
                />
              </Field>
            </div>
          </div>

          {/* Actions */}
          <div className="space-y-2.5 rounded-lg border border-lagoon-200/80 bg-lagoon-50 p-3">
            <p className="flex items-center gap-2 text-ui font-semibold text-ink">
              <span className="flex h-5 w-5 items-center justify-center rounded-md bg-lagoon-600 text-2xs font-semibold text-white">
                3
              </span>
              <span>Actions exécutées</span>
            </p>

            <div className="space-y-2">
              {editingWf.actions.map((act, idx) => (
                <div key={idx} className="space-y-1.5 rounded-lg border border-mist-200 bg-white p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-lagoon-700">
                      {act.type === 'send_message' && 'Message automatique'}
                      {act.type === 'add_tag' && 'Taguer la conversation'}
                      {act.type === 'add_internal_note' && 'Note interne privée'}
                      {act.type === 'suggest_call' && 'Appel téléphonique'}
                      {act.type === 'trigger_speed_test' && 'Lancer le test de débit internet'}
                      {act.type === 'trigger_media_test' && 'Lancer le test Micro & Caméra'}
                      {act.type === 'trigger_technical_diagnostic' && 'Demander le résumé technique'}
                      {act.type === 'launch_workflow' && 'Lancer un autre parcours'}
                      {act.type === 'send_webhook' && 'Webhook'}
                    </span>

                    <IconButton
                      type="button"
                      label="Retirer l’action"
                      onClick={() => removeAction(idx)}
                      className="h-6 w-6 hover:text-coral-600"
                    >
                      <Icon name="close" className="h-3.5 w-3.5" />
                    </IconButton>
                  </div>

                  {act.type === 'send_message' && (
                    <input
                      className={inputCls}
                      value={act.payload ?? ''}
                      onChange={(e) => updateAction(idx, e.target.value)}
                      placeholder="Texte du message..."
                      required
                    />
                  )}

                  {act.type === 'add_tag' && (
                    <input
                      className={inputCls}
                      value={act.payload ?? ''}
                      onChange={(e) => updateAction(idx, e.target.value)}
                      placeholder="Nom du tag..."
                      required
                    />
                  )}

                  {act.type === 'add_internal_note' && (
                    <input
                      className={inputCls}
                      value={act.payload ?? ''}
                      onChange={(e) => updateAction(idx, e.target.value)}
                      placeholder="Note confidentielle..."
                      required
                    />
                  )}

                  {act.type === 'suggest_call' && (
                    <input
                      className={inputCls}
                      value={act.payload ?? ''}
                      onChange={(e) => updateAction(idx, e.target.value)}
                      placeholder="Libellé du bouton d'appel..."
                    />
                  )}

                  {act.type === 'send_webhook' && (
                    <input
                      className={inputCls}
                      type="url"
                      value={act.payload ?? ''}
                      onChange={(e) => updateAction(idx, e.target.value)}
                      placeholder="URL Webhook..."
                    />
                  )}

                  {act.type === 'launch_workflow' && (
                    <input
                      className={inputCls}
                      value={act.payload ?? ''}
                      onChange={(e) => updateAction(idx, e.target.value)}
                      placeholder="Nom ou ID du parcours cible..."
                      required
                    />
                  )}

                  {(act.type === 'trigger_speed_test' ||
                    act.type === 'trigger_media_test' ||
                    act.type === 'trigger_technical_diagnostic') && (
                    <div className="space-y-1">
                      <input
                        className={inputCls}
                        value={act.payload ?? ''}
                        onChange={(e) => updateAction(idx, e.target.value)}
                        placeholder="Message d’accompagnement envoyé avant le test (optionnel)…"
                      />
                      <p className="text-[11px] text-ink-500">
                        Dès que le visiteur valide le test, le bot IA analyse automatiquement le résultat et poursuit la discussion.
                      </p>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5 pt-1">
              <Button type="button" size="sm" onClick={() => addAction('send_message')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Message
              </Button>
              <Button type="button" size="sm" onClick={() => addAction('add_tag')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Tag
              </Button>
              <Button type="button" size="sm" onClick={() => addAction('add_internal_note')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Note
              </Button>
              <Button type="button" size="sm" onClick={() => addAction('suggest_call')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Appel
              </Button>
              <Button type="button" size="sm" onClick={() => addAction('trigger_speed_test')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Débit internet
              </Button>
              <Button type="button" size="sm" onClick={() => addAction('trigger_media_test')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Micro &amp; Caméra
              </Button>
              <Button type="button" size="sm" onClick={() => addAction('trigger_technical_diagnostic')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Résumé technique
              </Button>
              <Button type="button" size="sm" onClick={() => addAction('send_webhook')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Webhook
              </Button>
              <Button type="button" size="sm" onClick={() => addAction('launch_workflow')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Enchaîner parcours
              </Button>
            </div>
          </div>
        </Card>
      </form>
    );
  }

  // ── VUE LISTE DES WORKFLOWS ────────────────────────────────────────────────
  return (
    <div className="mx-auto max-w-5xl animate-fade-in space-y-4">
      <div className="flex flex-col gap-3 border-b border-mist-200 pb-3.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-ui text-ink-500">
          Automatisez vos réponses et le routage par assistant sans coder : un workflow partagé reste maintenu en un seul exemplaire.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => openVisualEditor(createBlankDraftVisual('scoped', defaultTargetBotIds()))}
          >
            <Icon name="plus" className="h-3.5 w-3.5" />
            Nouveau scénario
          </Button>

          <Button type="button" size="sm" onClick={() => setTemplatePickerOpen(true)}>
            <Icon name="sparkles" className="h-3.5 w-3.5" />
            Modèles prêts à l’emploi
          </Button>

          <div className="relative">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={toolsMenuOpen}
              aria-label="Plus d’options"
              onClick={() => setToolsMenuOpen((o) => !o)}
            >
              <Icon name="more" className="h-4 w-4" />
              <span className="hidden sm:inline">Options</span>
            </Button>

            {toolsMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-ink-950/35 backdrop-blur-[2px] sm:bg-ink-950/15 sm:backdrop-blur-none"
                  onClick={() => setToolsMenuOpen(false)}
                  aria-hidden
                />
                <div className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] top-auto z-50 max-h-[75dvh] overflow-y-auto animate-pop-in rounded-2xl border border-mist-300 bg-white p-2 shadow-panel ring-1 ring-ink/10 sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-auto sm:right-0 sm:top-10 sm:max-h-none sm:w-60 sm:overflow-visible sm:rounded-xl sm:p-1.5">
                  <div className="mb-1 flex items-center justify-between border-b border-mist-200 px-2 pb-2 sm:hidden">
                    <span className="text-xs font-semibold text-ink">Options</span>
                    <button
                      type="button"
                      onClick={() => setToolsMenuOpen(false)}
                      aria-label="Fermer le menu"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-500 hover:bg-mist-100 hover:text-ink"
                    >
                      <Icon name="close" className="h-4 w-4" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      createNew();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100 sm:min-h-0"
                  >
                    <Icon name="edit" className="h-3.5 w-3.5 text-ink-500" />
                    <span>Créer une règle simple (formulaire)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      exportAllWorkflows();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100 sm:min-h-0"
                  >
                    <Icon name="download" className="h-3.5 w-3.5 text-ink-500" />
                    <span>Sauvegarder tout (fichier)</span>
                  </button>
                  <label className="flex min-h-[44px] w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100 sm:min-h-0">
                    <Icon name="upload" className="h-3.5 w-3.5 text-ink-500" />
                    <span>Importer un scénario…</span>
                    <input
                      type="file"
                      accept=".json"
                      onChange={(e) => {
                        setToolsMenuOpen(false);
                        handleImportCatalogue(e);
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── BANDEAU ASSISTANT IA ─────────────────────────────────────────────── */}
      <Card className="border-lagoon-200/80 bg-gradient-to-br from-white via-white to-lagoon-50/60 p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            openWithAiPrompt(aiQuickPrompt);
          }}
          className="space-y-3"
        >
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-lagoon-600 text-white shadow-card">
              <Icon name="sparkles" className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">Décrivez simplement ce que vous voulez automatiser</h3>
                <Badge tone="info">Créé en brouillon</Badge>
              </div>
              <p className="mt-0.5 text-xs text-ink-500">
                L’assistant IA construit le scénario complet pour vous, prêt à être affecté aux bots de votre choix avant publication.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={aiQuickPrompt}
              onChange={(e) => setAiQuickPrompt(e.target.value)}
              placeholder="Ex. Quand un client demande un remboursement, poser 2 questions puis escalader au SAV…"
              aria-label="Décrire le scénario souhaité"
              className={cn(inputCls, 'flex-1 bg-white')}
            />
            <Button type="submit" variant="primary" disabled={!aiQuickPrompt.trim()} className="shrink-0">
              <Icon name="sparkles" className="h-3.5 w-3.5" />
              Générer avec l’IA
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-2xs font-medium text-ink-500">Idées rapides :</span>
            {AI_STARTER_PROMPTS.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => openWithAiPrompt(item.prompt)}
                className="rounded-full border border-mist-300/90 bg-white px-2.5 py-1 text-2xs font-medium text-ink-700 shadow-card hover:border-lagoon-300 hover:bg-lagoon-50 hover:text-lagoon-700"
              >
                {item.label}
              </button>
            ))}
          </div>
        </form>
      </Card>

      {/* Filtres multi-marques / multi-bots */}
      {!loading && brands.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-mist-200 bg-white px-3.5 py-2.5 shadow-card">
          <span className="text-2xs font-semibold uppercase tracking-wider text-ink-400">Périmètre :</span>
          <select
            aria-label="Filtrer par marque"
            value={filterBrandId}
            onChange={(e) => {
              setFilterBrandId(e.target.value);
              setFilterBotId('all');
            }}
            className="h-8 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500"
          >
            <option value="all">Toutes les marques ({brands.length})</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrer par assistant"
            value={filterBotId}
            onChange={(e) => setFilterBotId(e.target.value)}
            className="h-8 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500"
          >
            <option value="all">Tous les assistants</option>
            {visibleBotsForFilter.map((bt) => (
              <option key={bt.id} value={bt.id}>
                {filterBrandId === 'all' ? `${bt.brandName} · ${bt.display_name || bt.name}` : bt.display_name || bt.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrer par type de partage"
            value={filterScope}
            onChange={(e) => setFilterScope(e.target.value as 'all' | 'global' | 'scoped')}
            className="h-8 rounded-lg border border-mist-300 bg-mist-50 px-2.5 text-xs font-medium text-ink outline-none focus:border-lagoon-500"
          >
            <option value="all">Tous les partages</option>
            <option value="global">Partagés globalement</option>
            <option value="scoped">Spécifiques à des bots</option>
          </select>

          {(filterBrandId !== 'all' || filterBotId !== 'all' || filterScope !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setFilterBrandId('all');
                setFilterBotId('all');
                setFilterScope('all');
              }}
              className="ml-auto text-2xs font-medium text-lagoon-700 hover:underline"
            >
              Tout afficher
            </button>
          )}
        </div>
      )}

      <FormNotice kind={notice?.kind ?? 'ok'} text={notice?.text ?? null} />

      {/* ── MODALE MODÈLES ─────────────────────────────────────────────────── */}
      <Modal
        open={templatePickerOpen}
        onClose={() => setTemplatePickerOpen(false)}
        title="Modèles prêts à l'emploi"
        description="Chargez un arbre visuel ou une règle en 1 clic."
        size="lg"
      >
        <div className="grid gap-2.5 sm:grid-cols-2">
          {VISUAL_WORKFLOW_TEMPLATES.map((tmpl) => (
            <div
              key={tmpl.id}
              className="flex flex-col justify-between rounded-lg border border-mist-200 bg-mist-50 p-3 transition-colors hover:border-lagoon-300 hover:bg-white"
            >
              <div>
                <Badge tone="info" className="mb-1.5">
                  {tmpl.nodes.length} blocs
                </Badge>
                <h4 className="text-ui font-semibold text-ink">{tmpl.name}</h4>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-500">
                  {tmpl.description}
                </p>
              </div>

              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => openVisualTemplate(tmpl)}
                className="mt-2.5 w-full"
              >
                Ouvrir
                <Icon name="arrow-right" className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
          {WORKFLOW_TEMPLATES.map((tmpl) => (
            <div
              key={tmpl.id}
              className="flex flex-col justify-between rounded-lg border border-mist-200 bg-mist-50 p-3 transition-colors hover:border-lagoon-300 hover:bg-white"
            >
              <div>
                <Badge tone="neutral" className="mb-1.5">
                  Règle simple
                </Badge>
                <h4 className="text-ui font-semibold text-ink">{tmpl.name}</h4>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-500">{tmpl.description}</p>
              </div>
              <Button type="button" size="sm" onClick={() => addTemplate(tmpl)} className="mt-2.5 w-full">
                Utiliser
                <Icon name="arrow-right" className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
      </Modal>

      {loadFailed && (
        <FormNotice kind="error" text="Impossible de charger les scénarios. Rechargez la page : les modifications sont bloquées pour ne rien écraser." />
      )}

      {loading && (
        <div className="space-y-2">
          <SkeletonCard rows={2} />
          <SkeletonCard rows={2} />
        </div>
      )}

      {!loading && !loadFailed && filteredLinear.length === 0 && standaloneVisual.length === 0 && (
        <EmptyState
          icon={<Icon name="workflow" className="h-5 w-5" />}
          title="Aucun workflow dans ce périmètre"
          description="Créez votre premier scénario ou ajustez les filtres marque/assistant."
          action={
            <Button type="button" variant="primary" size="sm" onClick={() => setTemplatePickerOpen(true)}>
              <Icon name="sparkles" className="h-3.5 w-3.5" />
              Explorer les modèles
            </Button>
          }
        />
      )}

      {/* ── SCÉNARIOS VISUELS ───────────────────────────────────────────────── */}
      {!loading && standaloneVisual.length > 0 && (
        <div className="space-y-2">
          {standaloneVisual.map((v) => (
            <Card key={v.id} className="p-3 transition-colors hover:border-mist-400">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        'h-2 w-2 shrink-0 rounded-full',
                        v.enabled ? 'bg-lagoon-500 ring-2 ring-lagoon-200' : 'bg-mist-400'
                      )}
                    />
                    <h3 className="truncate text-ui font-semibold text-ink">{v.name}</h3>
                    <Badge tone="info">Visuel · {v.nodes.length} blocs</Badge>
                    {v.publish_status === 'draft' || !v.enabled ? (
                      <Badge tone="warning">Brouillon</Badge>
                    ) : (
                      <Badge tone="success">Publié</Badge>
                    )}
                    <ResourceScopeBadges scope={v.scope} bots={v.bots} compact />
                    <span className="text-2xs tabular-nums text-ink-500">
                      · {v.execution_count ?? 0} {(v.execution_count ?? 0) > 1 ? 'déclenchements' : 'déclenchement'}
                    </span>
                  </div>
                  {v.description && <p className="truncate text-2xs text-ink-500">{v.description}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 self-end sm:self-center">
                  <IconButton
                    label={`Historique de ${v.name}`}
                    onClick={() => setHistoryTarget({ entityType: 'workflow', entityId: v.id, title: v.name })}
                  >
                    <Icon name="clock" className="h-3.5 w-3.5" />
                  </IconButton>
                  <Button type="button" size="sm" onClick={() => openVisualEditor(v)}>
                    <Icon name="workflow" className="h-3.5 w-3.5" />
                    Ouvrir
                  </Button>
                  <button
                    type="button"
                    aria-pressed={v.enabled}
                    disabled={busy}
                    onClick={() => toggleEnabled(v.id, v.enabled)}
                    className={cn(
                      'h-8 rounded-lg px-2.5 text-xs font-medium transition-colors',
                      v.enabled
                        ? 'bg-lagoon-50 text-lagoon-700 hover:bg-lagoon-100'
                        : 'bg-mist-100 text-ink-600 hover:bg-mist-200'
                    )}
                  >
                    {v.enabled ? 'En ligne' : 'Brouillon'}
                  </button>
                  <IconButton label="Supprimer" onClick={() => deleteWorkflowById(v.id, v.name)} className="hover:text-coral-600">
                    <Icon name="trash" />
                  </IconButton>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* ── LISTE DES RÈGLES LINÉAIRES ──────────────────────────────────────── */}
      {!loading && filteredLinear.length > 0 && (
        <div className="space-y-2">
          {filteredLinear.map((wf) => (
            <Card key={wf.id} className="p-3 transition-colors hover:border-mist-400">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        'h-2 w-2 shrink-0 rounded-full',
                        wf.enabled ? 'bg-lagoon-500 ring-2 ring-lagoon-200' : 'bg-mist-400'
                      )}
                    />
                    <h3 className="truncate text-ui font-semibold text-ink">{wf.name}</h3>
                    <ResourceScopeBadges scope={wf.scope} bots={wf.bots} compact />
                    <span className="text-2xs tabular-nums text-ink-500">
                      · {wf.execution_count} {wf.execution_count > 1 ? 'déclenchements' : 'déclenchement'}
                    </span>
                  </div>

                  <p className="truncate text-xs font-medium text-ink-600">{summarizeRule(wf)}</p>
                  {wf.description && <p className="truncate text-2xs text-ink-500">{wf.description}</p>}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5 self-end sm:self-center">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const exactMatch = linkedVisualOf(wf, visualWorkflows);
                      if (exactMatch) {
                        openVisualEditor(exactMatch);
                        return;
                      }
                      const triggerId = `node_trig_${wf.id}`;
                      const nodes: VisualWorkflow['nodes'] = [
                        {
                          id: triggerId,
                          type: 'trigger',
                          title: wf.name,
                          position: { x: 420, y: 40 },
                          data: {
                            triggerType: wf.trigger,
                            keywords: wf.conditions?.keywords ?? []
                          }
                        }
                      ];
                      const edges: VisualWorkflow['edges'] = [];
                      let prevId = triggerId;
                      (wf.actions || []).forEach((act, idx) => {
                        const nodeId = `node_act_${wf.id}_${idx}`;
                        if (act.type === 'send_message') {
                          nodes.push({
                            id: nodeId,
                            type: 'message',
                            title: `Message #${idx + 1}`,
                            position: { x: 420, y: 180 + idx * 140 },
                            data: { message: act.payload }
                          });
                        } else {
                          nodes.push({
                            id: nodeId,
                            type: 'action',
                            title: act.type,
                            position: { x: 420, y: 180 + idx * 140 },
                            data: { actionType: act.type as any, actionPayload: act.payload }
                          });
                        }
                        edges.push({
                          id: `edge_${prevId}_${nodeId}`,
                          source: prevId,
                          target: nodeId
                        });
                        prevId = nodeId;
                      });
                      openVisualEditor({
                        id: `vwf_from_${wf.id}`,
                        name: `${wf.name} (Visuel)`,
                        description: wf.description,
                        enabled: false,
                        scope: wf.scope ?? 'scoped',
                        bot_ids: wf.bot_ids ?? defaultTargetBotIds(),
                        execution_count: 0,
                        last_executed_at: null,
                        nodes,
                        edges
                      });
                    }}
                  >
                    <Icon name="workflow" className="h-3.5 w-3.5" />
                    Éditeur visuel
                  </Button>

                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditingWf(wf)}>
                    <Icon name="edit" className="h-3.5 w-3.5" />
                    Formulaire
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => duplicateWorkflow(wf)}
                    title="Dupliquer le scénario"
                  >
                    <Icon name="copy" className="h-3.5 w-3.5" />
                  </Button>

                  <button
                    type="button"
                    aria-pressed={wf.enabled}
                    disabled={busy}
                    onClick={() => toggleEnabled(wf.id, wf.enabled)}
                    className={cn(
                      'h-8 rounded-lg px-2.5 text-xs font-medium transition-colors',
                      wf.enabled
                        ? 'bg-lagoon-50 text-lagoon-700 hover:bg-lagoon-100'
                        : 'bg-mist-100 text-ink-600 hover:bg-mist-200'
                    )}
                  >
                    {wf.enabled ? 'En ligne' : 'Brouillon'}
                  </button>

                  <IconButton
                    label="Supprimer"
                    onClick={() => deleteWorkflowById(wf.id, wf.name)}
                    className="hover:text-coral-600"
                  >
                    <Icon name="trash" />
                  </IconButton>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <RevisionHistoryModal target={historyTarget} onClose={() => setHistoryTarget(null)} />
    </div>
  );
}
