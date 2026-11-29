'use client';

/**
 * Gestionnaire des workflows intelligents et automatisations (Design épuré & moderne Lumen).
 * Accès direct au Studio Visuel Flow Canvas, bibliothèque de modèles et liste épurée.
 */

import { useEffect, useState } from 'react';
import { Card, EmptyState, Field, FormNotice, SaveButton, SectionHeader, SkeletonCard, inputCls } from './parts';
import { type WorkflowActionType, type WorkflowRule, type WorkflowTriggerType, WORKFLOW_TEMPLATES } from '@/lib/workflow-types';
import { type VisualWorkflow, VISUAL_WORKFLOW_TEMPLATES } from '@/lib/visual-workflow';
import { FlowCanvas } from './flow-canvas';
import { Badge, Button, IconButton, Modal } from '@/components/ui';
import { Icon } from '@/components/icons';
import { cn, timeAgo } from '@/lib/utils';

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
    return 'Action';
  });

  if (actionLabels.length === 0) return when;
  return `${when} → ${actionLabels.join(' · ')}`;
}

/** Scénario visuel ouvert par la carte d'une règle (même règle de correspondance partout). */
function linkedVisualOf(wf: WorkflowRule, visual: VisualWorkflow[]): VisualWorkflow | undefined {
  return visual.find((v) => v.id === `vwf_${wf.id}` || v.id === wf.id || v.name === wf.name);
}

function createBlankDraftVisual(): VisualWorkflow {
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

export function WorkflowsPanel() {
  // Démarre vide : afficher les modèles ici les faisait passer pour des règles
  // « En ligne » alors que le moteur n'exécute que ce qui est enregistré.
  const [workflows, setWorkflows] = useState<WorkflowRule[]>([]);
  const [visualWorkflows, setVisualWorkflows] = useState<VisualWorkflow[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [activeVisualWf, setActiveVisualWf] = useState<VisualWorkflow | null>(null);
  const [initialAiPrompt, setInitialAiPrompt] = useState<string | undefined>(undefined);
  const [aiQuickPrompt, setAiQuickPrompt] = useState('');
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [editingWf, setEditingWf] = useState<WorkflowRule | null>(null);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/admin/advanced-settings?section=workflows', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .then((j) => {
        if (Array.isArray(j.workflows)) setWorkflows(j.workflows);
        if (Array.isArray(j.visualWorkflows)) setVisualWorkflows(j.visualWorkflows);
      })
      // Sans liste chargée, tout enregistrement écraserait les scénarios existants.
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }, []);

  /** Enregistre puis met à jour l'écran ; renvoie false si rien n'a été écrit. */
  async function saveWorkflowsList(list: WorkflowRule[], vList?: VisualWorkflow[]): Promise<boolean> {
    if (loadFailed) {
      setNotice({ kind: 'error', text: 'Scénarios non chargés : rechargez la page avant de modifier.' });
      return false;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/admin/advanced-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          section: 'workflows',
          data: list,
          visualWorkflows: vList || visualWorkflows
        })
      });
      if (!res.ok) {
        setNotice({ kind: 'error', text: 'Impossible d’enregistrer les scénarios.' });
        return false;
      }
      setWorkflows(list);
      if (vList) setVisualWorkflows(vList);
      setNotice({ kind: 'ok', text: 'Enregistré.' });
      return true;
    } catch {
      setNotice({ kind: 'error', text: 'Erreur réseau : rien n’a été enregistré.' });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveVisualWf(savedWf: VisualWorkflow) {
    const exists = visualWorkflows.some((w) => w.id === savedWf.id);
    const updated = exists
      ? visualWorkflows.map((w) => (w.id === savedWf.id ? savedWf : w))
      : [savedWf, ...visualWorkflows];
    // Le canevas reste ouvert en cas d'échec (il l'affiche) : la saisie n'est pas perdue.
    const ok = await saveWorkflowsList(workflows, updated);
    if (ok) {
      setInitialAiPrompt(undefined);
      setActiveVisualWf(null);
    }
    return ok;
  }

  function toggleVisualWorkflow(id: string) {
    saveWorkflowsList(
      workflows,
      visualWorkflows.map((v) => (v.id === id ? { ...v, enabled: !v.enabled } : v))
    );
  }

  function removeVisualWorkflow(v: VisualWorkflow) {
    if (!window.confirm(`Supprimer le scénario « ${v.name} » ?`)) return;
    saveWorkflowsList(
      workflows,
      visualWorkflows.filter((w) => w.id !== v.id)
    );
  }

  function toggleWorkflow(id: string) {
    const updated = workflows.map((w) => (w.id === id ? { ...w, enabled: !w.enabled } : w));
    saveWorkflowsList(updated);
  }

  function removeWorkflow(id: string) {
    const target = workflows.find((w) => w.id === id);
    if (!window.confirm(`Supprimer le scénario « ${target?.name ?? ''} » ?`)) return;
    const updated = workflows.filter((w) => w.id !== id);
    saveWorkflowsList(updated);
  }

  function duplicateWorkflow(wf: WorkflowRule) {
    const clone: WorkflowRule = {
      ...wf,
      id: `wf_${Date.now()}`,
      name: `${wf.name} (Copie)`,
      execution_count: 0,
      last_executed_at: null
    };
    void saveWorkflowsList([clone, ...workflows]).then((ok) => {
      if (ok) setNotice({ kind: 'ok', text: `Scénario « ${clone.name} » dupliqué.` });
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

  function exportSingleRule(wf: WorkflowRule) {
    const pkg = {
      format: 'luminae-workflows',
      version: 1,
      metadata: {
        exportedAt: new Date().toISOString(),
        sourceApp: 'luminae'
      },
      type: 'rule',
      workflow: wf
    };
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(pkg, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute('href', dataStr);
    dlAnchor.setAttribute('download', `${wf.name.toLowerCase().replace(/[^a-z0-9]/g, '_') || 'workflow'}.json`);
    dlAnchor.click();
  }

  function handleImportCatalogue(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const raw = event.target?.result as string;
        const parsed = JSON.parse(raw);

        // Format Multi-workflow Luminae
        if (parsed.format === 'luminae-workflows' && Array.isArray(parsed.workflows)) {
          const newRules: WorkflowRule[] = [];
          const newVisual: VisualWorkflow[] = [];

          for (const item of parsed.workflows) {
            if (item.type === 'visual' && item.data) {
              newVisual.push({ ...item.data, id: `vwf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}` });
            } else if (item.data) {
              newRules.push({ ...item.data, id: `wf_${Date.now()}_${Math.random().toString(36).substring(2, 6)}` });
            }
          }

          const mergedRules = [...newRules, ...workflows];
          const mergedVisual = [...newVisual, ...visualWorkflows];
          void saveWorkflowsList(mergedRules, mergedVisual).then((ok) => {
            if (ok) {
              setNotice({
                kind: 'ok',
                text: `Catalogue importé : +${newRules.length} règles et +${newVisual.length} scénarios visuels.`
              });
            }
          });
          return;
        }

        // Format Single-workflow Luminae
        if (parsed.format === 'luminae-workflows' && parsed.workflow) {
          if (parsed.type === 'visual' || Array.isArray(parsed.workflow.nodes)) {
            const vwf = { ...parsed.workflow, id: `vwf_${Date.now()}` };
            const mergedVisual = [vwf, ...visualWorkflows];
            void saveWorkflowsList(workflows, mergedVisual).then((ok) => {
              if (ok) setActiveVisualWf(vwf);
            });
          } else {
            const rule = { ...parsed.workflow, id: `wf_${Date.now()}` };
            void saveWorkflowsList([rule, ...workflows]).then((ok) => {
              if (ok) setNotice({ kind: 'ok', text: `Scénario « ${rule.name} » importé.` });
            });
          }
          return;
        }

        // Format hérité brut
        if (Array.isArray(parsed.nodes)) {
          const vwf = { ...parsed, id: `vwf_${Date.now()}` };
          void saveWorkflowsList(workflows, [vwf, ...visualWorkflows]).then((ok) => {
            if (ok) setActiveVisualWf(vwf);
          });
          return;
        }

        alert('Format de fichier de workflows non reconnu.');
      } catch (err: any) {
        alert('Erreur lors de la lecture du JSON : ' + (err.message || ''));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function saveEdited(e: React.FormEvent) {
    e.preventDefault();
    if (!editingWf) return;
    const exists = workflows.some((w) => w.id === editingWf.id);
    const updated = exists
      ? workflows.map((w) => (w.id === editingWf.id ? editingWf : w))
      : [...workflows, editingWf];
    // L'éditeur ne se ferme qu'une fois l'écriture confirmée.
    if (await saveWorkflowsList(updated)) setEditingWf(null);
  }

  function createNew() {
    setEditingWf({
      id: `wf_${Date.now()}`,
      name: 'Nouveau Scénario',
      description: 'Déclenche une action selon les intentions du visiteur.',
      enabled: false,
      trigger: 'message_received',
      conditions: {
        keywords: ['aide']
      },
      actions: [
        {
          type: 'send_message',
          payload: 'Bonjour ! Comment pouvons-nous vous assister ?'
        }
      ],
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
            ? '🔒 Note interne déclenchée par le workflow.'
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

  // Un modèle s'ouvre en brouillon dans l'éditeur : rien n'est écrit ni mis en
  // ligne tant que l'administrateur n'a pas enregistré.
  function addTemplate(template: WorkflowRule) {
    setTemplatePickerOpen(false);
    setEditingWf({
      ...template,
      id: `wf_${Date.now()}`,
      enabled: false,
      execution_count: 0,
      last_executed_at: null
    });
  }

  function openVisualTemplate(vTmpl: VisualWorkflow) {
    const newWf: VisualWorkflow = {
      ...vTmpl,
      id: `vwf_${Date.now()}`,
      execution_count: 0,
      last_executed_at: null
    };
    setTemplatePickerOpen(false);
    setActiveVisualWf(newWf);
  }

  function openWithAiPrompt(promptText: string) {
    const clean = promptText.trim();
    if (!clean) return;
    setInitialAiPrompt(clean);
    setActiveVisualWf(createBlankDraftVisual());
    setAiQuickPrompt('');
  }

  // Le bouton « Éditeur visuel » d'une règle ouvre le premier scénario qui lui
  // correspond (même id ou même nom) : seul celui-là est masqué de la liste.
  // Tous les autres ont leur propre carte — sinon un homonyme ou un scénario
  // créé seul devenait introuvable tout en restant exécuté s'il était en ligne.
  const linkedVisualIds = new Set(
    workflows
      .map((wf) => linkedVisualOf(wf, visualWorkflows)?.id)
      .filter((id): id is string => Boolean(id))
  );
  const standaloneVisual = visualWorkflows.filter((v) => !linkedVisualIds.has(v.id));

  // ── VUE DU STUDIO VISUEL PLEIN ÉCRAN ──────────────────────────────────────
  if (activeVisualWf) {
    return (
      <FlowCanvas
        workflow={activeVisualWf}
        initialAiPrompt={initialAiPrompt}
        onSave={handleSaveVisualWf}
        onClose={() => {
          setInitialAiPrompt(undefined);
          setActiveVisualWf(null);
        }}
      />
    );
  }


  // ── VUE ÉDITEUR CLASSIQUE ──────────────────────────────────────────────────
  if (editingWf) {
    return (
      <form onSubmit={saveEdited} className="mx-auto max-w-4xl animate-fade-in space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeader
            title={editingWf.name || 'Éditer le workflow'}
            description="Définissez les conditions et les actions automatisées."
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
              <Button type="button" size="sm" onClick={() => addAction('send_webhook')}>
                <Icon name="plus" className="h-3.5 w-3.5" />
                Webhook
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
      {/* Barre d'actions — le titre de page est porté par la coquille */}
      <div className="flex flex-col gap-3 border-b border-mist-200 pb-3.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-ui text-ink-500">
          Automatisez vos réponses et le routage sans coder : décrivez votre besoin ou partez d’un modèle prêt à l’emploi.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {/* Action principale : créer un nouveau scénario en brouillon */}
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => {
              setInitialAiPrompt(undefined);
              setActiveVisualWf(createBlankDraftVisual());
            }}
          >
            <Icon name="plus" className="h-3.5 w-3.5" />
            Nouveau scénario
          </Button>

          <Button type="button" size="sm" onClick={() => setTemplatePickerOpen(true)}>
            <Icon name="sparkles" className="h-3.5 w-3.5" />
            Modèles prêts à l’emploi
          </Button>

          {/* Menu secondaire discret pour les options avancées (formulaire, import/export JSON) */}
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
                <div className="fixed inset-0 z-30" onClick={() => setToolsMenuOpen(false)} aria-hidden />
                <div className="absolute right-0 top-10 z-40 w-60 animate-pop-in rounded-xl border border-mist-200 bg-white p-1.5 shadow-pop">
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      createNew();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100"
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
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100"
                  >
                    <Icon name="download" className="h-3.5 w-3.5 text-ink-500" />
                    <span>Sauvegarder tout (fichier)</span>
                  </button>
                  <label className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-ink hover:bg-mist-100">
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

      {/* ── BANDEAU ASSISTANT IA (CRÉATION EN FRANÇAIS NATUREL) ────────────── */}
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
                L’assistant IA construit le scénario complet pour vous, prêt à être testé avant publication.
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

      {!loading && !loadFailed && workflows.length === 0 && standaloneVisual.length === 0 && (
        <EmptyState
          icon={<Icon name="workflow" className="h-5 w-5" />}
          title="Aucun workflow actif"
          description="Créez votre premier scénario ou choisissez un modèle prêt à l'emploi."
          action={
            <Button type="button" variant="primary" size="sm" onClick={() => setTemplatePickerOpen(true)}>
              <Icon name="sparkles" className="h-3.5 w-3.5" />
              Explorer les modèles
            </Button>
          }
        />
      )}

      {/* ── SCÉNARIOS VISUELS (non rattachés à une règle) ─────────────────── */}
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
                    <span className="text-2xs tabular-nums text-ink-500">
                      · {v.execution_count ?? 0} {(v.execution_count ?? 0) > 1 ? 'déclenchements' : 'déclenchement'}
                    </span>
                  </div>
                  {v.description && <p className="truncate text-2xs text-ink-500">{v.description}</p>}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 self-end sm:self-center">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setInitialAiPrompt(undefined);
                      setActiveVisualWf(v);
                    }}
                  >
                    <Icon name="workflow" className="h-3.5 w-3.5" />
                    Ouvrir
                  </Button>
                  <button
                    type="button"
                    aria-pressed={v.enabled}
                    disabled={busy}
                    onClick={() => toggleVisualWorkflow(v.id)}
                    className={cn(
                      'h-8 rounded-lg px-2.5 text-xs font-medium transition-colors',
                      v.enabled
                        ? 'bg-lagoon-50 text-lagoon-700 hover:bg-lagoon-100'
                        : 'bg-mist-100 text-ink-600 hover:bg-mist-200'
                    )}
                  >
                    {v.enabled ? 'En ligne' : 'Brouillon'}
                  </button>
                  <IconButton label="Supprimer" onClick={() => removeVisualWorkflow(v)} className="hover:text-coral-600">
                    <Icon name="trash" />
                  </IconButton>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* ── LISTE DES WORKFLOWS ───────────────────────────────────────────── */}
      {!loading && workflows.length > 0 && (
        <div className="space-y-2">
          {workflows.map((wf) => (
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
                    <span className="text-2xs tabular-nums text-ink-500">
                      · {wf.execution_count} {wf.execution_count > 1 ? 'déclenchements' : 'déclenchement'}
                    </span>
                  </div>

                  <p className="truncate text-xs font-medium text-ink-600">{summarizeRule(wf)}</p>
                  {wf.description && <p className="truncate text-2xs text-ink-500">{wf.description}</p>}
                </div>

                {/* Boutons d'actions compacts */}
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 self-end sm:self-center">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setInitialAiPrompt(undefined);
                      const exactMatch = linkedVisualOf(wf, visualWorkflows);
                      if (exactMatch) {
                        setActiveVisualWf(exactMatch);
                        return;
                      }
                      // Convertit la règle linéaire en arbre visuel dédié pour ce workflow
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
                      setActiveVisualWf({
                        id: `vwf_${wf.id}`,
                        name: wf.name,
                        description: wf.description,
                        enabled: wf.enabled,
                        execution_count: wf.execution_count,
                        last_executed_at: wf.last_executed_at ?? null,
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
                    onClick={() => toggleWorkflow(wf.id)}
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
                    onClick={() => removeWorkflow(wf.id)}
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
    </div>
  );
}
