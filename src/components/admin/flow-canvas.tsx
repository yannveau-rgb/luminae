'use client';

/**
 * Studio de Workflows Visuel No-Code Luminae (Flow Canvas).
 * Design épuré, compact et ultra-lisible (Blocs affinés, typographie nette, aération maximale).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type ChoiceOption,
  type FlowEdge,
  type FlowNode,
  type FlowNodeType,
  type VisualWorkflow,
  conditionEdge
} from '@/lib/visual-workflow';
import { cn } from '@/lib/utils';
import { BotOrb } from '@/components/widget/parts';
import { Icon, type IconName } from '@/components/icons';

interface FlowCanvasProps {
  workflow: VisualWorkflow;
  initialAiPrompt?: string;
  /** Renvoie false si l'enregistrement a échoué (le canevas reste alors ouvert). */
  onSave: (wf: VisualWorkflow) => Promise<boolean>;
  onClose: () => void;
}

// Identité visuelle d'un type de nœud : icône + libellé texte (la couleur seule ne suffit pas,
// car buttons et action partagent la teinte aurora).
const NODE_TYPE_META: Record<string, { icon: IconName; label: string }> = {
  trigger: { icon: 'play', label: 'Déclencheur' },
  message: { icon: 'send', label: 'Message' },
  buttons: { icon: 'pointer', label: 'Choix' },
  condition: { icon: 'clock', label: 'Condition' },
  action: { icon: 'workflow', label: 'Action' },
  end: { icon: 'check', label: 'Fin' }
};

export function FlowCanvas({ workflow: initialWf, initialAiPrompt, onSave, onClose }: FlowCanvasProps) {
  const [workflow, setWorkflowState] = useState<VisualWorkflow>(initialWf);

  // ── HISTORIQUE UNDO / REDO ────────────────────────────────────────────────
  const [history, setHistory] = useState<VisualWorkflow[]>([initialWf]);
  const [historyIdx, setHistoryIdx] = useState(0);

  const setWorkflow = useCallback(
    (action: VisualWorkflow | ((prev: VisualWorkflow) => VisualWorkflow), recordHistory = true) => {
      setWorkflowState((prev) => {
        const next = typeof action === 'function' ? action(prev) : action;
        if (recordHistory && JSON.stringify(prev) !== JSON.stringify(next)) {
          setHistory((h) => [...h.slice(0, historyIdx + 1), next]);
          setHistoryIdx((i) => i + 1);
        }
        return next;
      });
    },
    [historyIdx]
  );

  const undo = useCallback(() => {
    if (historyIdx > 0) {
      const prevWf = history[historyIdx - 1];
      setHistoryIdx((i) => i - 1);
      setWorkflowState(prevWf);
    }
  }, [history, historyIdx]);

  const redo = useCallback(() => {
    if (historyIdx < history.length - 1) {
      const nextWf = history[historyIdx + 1];
      setHistoryIdx((i) => i + 1);
      setWorkflowState(nextWf);
    }
  }, [history, historyIdx]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) {
          e.preventDefault();
          redo();
        } else {
          e.preventDefault();
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [undo, redo]);

  // ── ÉTAT PAN & ZOOM ───────────────────────────────────────────────────────
  const [zoom, setZoom] = useState<number>(0.95);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 40, y: 30 });
  const [isPanning, setIsPanning] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [nodeOffset, setNodeOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const selectedNode = workflow.nodes.find((n) => n.id === selectedNodeId) ?? null;

  // ── SURVEILLANCE DU TEST ET CONDITIONS ────────────────────────────────────
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [simHistory, setSimHistory] = useState<
    Array<{ sender: 'bot' | 'visitor'; text: string; options?: ChoiceOption[]; isError?: boolean }>
  >([]);
  const [activeTestNodeId, setActiveTestNodeId] = useState<string | null>(null);
  const [visitedNodeIds, setVisitedNodeIds] = useState<string[]>([]);
  const [selectedOptionIds, setSelectedOptionIds] = useState<Record<string, string>>({});
  const [activeEdgeId, setActiveEdgeId] = useState<string | null>(null);
  const [currentTestError, setCurrentTestError] = useState<{ nodeId: string; message: string } | null>(null);

  const [simHoursMode, setSimHoursMode] = useState<'open' | 'closed'>('open');

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickAddParentId, setQuickAddParentId] = useState<string | null>(null);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // En cas de succès le parent ferme le canevas : seul l'échec s'affiche ici,
  // jamais un « enregistré » annoncé avant la réponse du serveur.
  async function persist(wf: VisualWorkflow) {
    if (saving) return;
    setSaving(true);
    const ok = await onSave(wf);
    setSaving(false);
    if (!ok) {
      setSaveFeedback('Échec de l’enregistrement : vos modifications sont conservées, réessayez.');
      setTimeout(() => setSaveFeedback(null), 4000);
    }
  }

  // ── ARCHITECTE IA ─────────────────────────────────────────────────────────
  const [aiArchitectOpen, setAiArchitectOpen] = useState(Boolean(initialAiPrompt));
  const initialAiTriggeredRef = useRef(false);
  const [aiMessages, setAiMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([
    {
      role: 'assistant',
      content:
        'Bonjour ! Décrivez-moi le scénario que vous souhaitez créer et je vais concevoir l’arbre complet pour vous. Si besoin, je vous poserai quelques questions pour affiner les choix !'
    }
  ]);
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiGeneratedWf, setAiGeneratedWf] = useState<VisualWorkflow | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── DIAGNOSTICS DE SANTÉ ──────────────────────────────────────────────────
  const diagnostics = useMemo(() => {
    const issues: Array<{
      nodeId: string;
      nodeTitle: string;
      kind: 'dead_end' | 'unconnected' | 'empty';
      message: string;
    }> = [];

    for (const node of workflow.nodes) {
      if (node.type === 'buttons') {
        const options = node.data.options || [];
        if (options.length === 0) {
          issues.push({
            nodeId: node.id,
            nodeTitle: node.title,
            kind: 'empty',
            message: 'Aucun bouton configuré.'
          });
        }
        for (const opt of options) {
          const hasTarget =
            opt.targetNodeId ||
            workflow.edges.some((e) => e.source === node.id && e.sourceHandle === opt.id);
          if (!hasTarget) {
            issues.push({
              nodeId: node.id,
              nodeTitle: node.title,
              kind: 'unconnected',
              message: `Bouton « ${opt.label} » non relié.`
            });
          }
        }
      }

      if (node.type !== 'trigger') {
        const hasIncoming =
          workflow.edges.some((e) => e.target === node.id) ||
          workflow.nodes.some((n) => n.data.options?.some((o) => o.targetNodeId === node.id));
        if (!hasIncoming) {
          issues.push({
            nodeId: node.id,
            nodeTitle: node.title,
            kind: 'unconnected',
            message: 'Bloc orphelin.'
          });
        }
      }

      if (['message', 'condition'].includes(node.type)) {
        const hasOutgoing = workflow.edges.some((e) => e.source === node.id);
        if (!hasOutgoing) {
          issues.push({
            nodeId: node.id,
            nodeTitle: node.title,
            kind: 'dead_end',
            message: 'Impasse : aucune suite.'
          });
        }
      }
    }

    return issues;
  }, [workflow.nodes, workflow.edges]);

  function focusOnNode(nodeId: string) {
    const node = workflow.nodes.find((n) => n.id === nodeId);
    if (!node || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    setPan({
      x: rect.width / 2 - (node.position.x + 100) * zoom,
      y: rect.height / 2 - (node.position.y + 40) * zoom
    });
    setSelectedNodeId(nodeId);
  }

  // ── AUTO-LAYOUT ÉPURÉ ET COMPACT ──────────────────────────────────────────
  function autoLayoutTree() {
    const root = workflow.nodes.find((n) => n.type === 'trigger') || workflow.nodes[0];
    if (!root) return;

    const levels: Map<string, number> = new Map();
    levels.set(root.id, 0);

    const queue: string[] = [root.id];
    while (queue.length > 0) {
      const currId = queue.shift()!;
      const currLevel = levels.get(currId)!;

      const currNode = workflow.nodes.find((n) => n.id === currId);
      const childIds: string[] = [];

      workflow.edges.filter((e) => e.source === currId).forEach((e) => childIds.push(e.target));
      currNode?.data.options?.forEach((opt) => {
        if (opt.targetNodeId) childIds.push(opt.targetNodeId);
      });

      for (const cid of childIds) {
        if (!levels.has(cid)) {
          levels.set(cid, currLevel + 1);
          queue.push(cid);
        }
      }
    }

    const levelGroups: Map<number, FlowNode[]> = new Map();
    for (const node of workflow.nodes) {
      const lvl = levels.get(node.id) ?? 0;
      if (!levelGroups.has(lvl)) levelGroups.set(lvl, []);
      levelGroups.get(lvl)!.push(node);
    }

    const updatedNodes: FlowNode[] = [];
    const maxLvl = Math.max(...Array.from(levelGroups.keys()), 0);

    for (let l = 0; l <= maxLvl; l++) {
      const nodesAtLvl = levelGroups.get(l) || [];
      const totalWidth = nodesAtLvl.length * 230;
      const startX = 500 - totalWidth / 2;

      nodesAtLvl.forEach((node, idx) => {
        updatedNodes.push({
          ...node,
          position: {
            x: Math.round(startX + idx * 230),
            y: 40 + l * 140
          }
        });
      });
    }

    setWorkflow((prev) => ({ ...prev, nodes: updatedNodes }));
    setZoom(0.95);
    setPan({ x: 80, y: 40 });
  }

  // ── DUPLIQUER UN BLOC ─────────────────────────────────────────────────────
  function duplicateNode(nodeId: string) {
    const src = workflow.nodes.find((n) => n.id === nodeId);
    if (!src) return;

    const newId = `node_${Date.now()}`;
    const clone: FlowNode = {
      ...src,
      id: newId,
      title: `${src.title} (Copie)`,
      position: {
        x: src.position.x + 25,
        y: src.position.y + 30
      },
      data: {
        ...src.data,
        options: src.data.options?.map((opt) => ({
          ...opt,
          id: `opt_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
        }))
      }
    };

    setWorkflow((prev) => ({
      ...prev,
      nodes: [...prev.nodes, clone]
    }));
    setSelectedNodeId(newId);
  }

  // ── ENVOI ARCHITECTE IA ───────────────────────────────────────────────────
  async function handleSendAiPrompt(overrideText?: string) {
    const textToSend = (overrideText || aiInput).trim();
    if (!textToSend || aiLoading) return;

    const nextMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [
      ...aiMessages,
      { role: 'user', content: textToSend }
    ];
    setAiMessages(nextMessages);
    setAiInput('');
    setAiLoading(true);
    setAiGeneratedWf(null);

    try {
      const res = await fetch('/api/admin/workflows/ai-architect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: nextMessages })
      });

      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();

      setAiMessages((prev) => [
        ...prev,
        { role: 'assistant', content: data.message || 'Voici ma réponse.' }
      ]);

      if (data.status === 'ready' && data.workflow) {
        setAiGeneratedWf(data.workflow);
      }
    } catch {
      setAiMessages((prev) => [
        ...prev,
        { role: 'assistant', content: 'Une erreur est survenue. Pouvez-vous reformuler votre demande ?' }
      ]);
    } finally {
      setAiLoading(false);
    }
  }

  // Lancement automatique de l'Assistant IA lorsqu'un prompt a été saisi depuis la page Workflows.
  useEffect(() => {
    if (!initialAiPrompt || initialAiTriggeredRef.current) return;
    initialAiTriggeredRef.current = true;
    void handleSendAiPrompt(initialAiPrompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAiPrompt]);

  function applyGeneratedWorkflow() {
    if (!aiGeneratedWf) return;
    setWorkflow(aiGeneratedWf);
    setAiArchitectOpen(false);
    setSaveFeedback(`« ${aiGeneratedWf.name} » chargé !`);
    setTimeout(() => setSaveFeedback(null), 2500);
    setTimeout(() => {
      autoLayoutTree();
      startSimulator();
    }, 150);
  }

  // ── EXPORT / IMPORT JSON VERSIONNÉ (STANDARD LUMINAE) ─────────────────────
  function exportWorkflowJson() {
    const pkg = {
      format: 'luminae-workflows',
      version: 1,
      metadata: {
        exportedAt: new Date().toISOString(),
        sourceApp: 'luminae',
        author: 'Luminae Studio'
      },
      type: 'visual',
      workflow: {
        ...workflow,
        id: workflow.id,
        name: workflow.name,
        description: workflow.description,
        enabled: workflow.enabled,
        nodes: workflow.nodes,
        edges: workflow.edges
      }
    };
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(pkg, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute('href', dataStr);
    dlAnchor.setAttribute('download', `${workflow.name.toLowerCase().replace(/[^a-z0-9]/g, '_') || 'workflow'}.json`);
    dlAnchor.click();
  }

  function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const raw = event.target?.result as string;
        const parsed = JSON.parse(raw);

        // Si empaqueté au format versionné luminae-workflows
        if (parsed.format === 'luminae-workflows' && parsed.workflow) {
          const importedWf = parsed.workflow;
          if (Array.isArray(importedWf.nodes)) {
            setWorkflow(importedWf);
            setSaveFeedback('Workflow importé avec succès !');
            setTimeout(() => setSaveFeedback(null), 2500);
            return;
          }
        }

        // Si import brut hérité
        if (parsed.nodes && Array.isArray(parsed.nodes)) {
          setWorkflow(parsed);
          setSaveFeedback('Import réussi !');
          setTimeout(() => setSaveFeedback(null), 2500);
          return;
        }

        alert('Format de workflow non reconnu. Vérifiez le fichier JSON.');
      } catch (err: any) {
        alert('Fichier JSON invalide : ' + (err.message || ''));
      }
    };
    reader.readAsText(file);
    // Réinitialiser la valeur de l'input pour permettre le re-upload du même fichier
    e.target.value = '';
  }

  // ── PAN & ZOOM ────────────────────────────────────────────────────────────
  function handleMouseDown(e: React.MouseEvent) {
    if (
      (e.target as HTMLElement).closest('.flow-node') ||
      (e.target as HTMLElement).closest('.canvas-ui')
    ) {
      return;
    }
    setIsPanning(true);
    setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  }

  function handleMouseMove(e: React.MouseEvent) {
    if (isPanning) {
      setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    } else if (draggingNodeId) {
      const newX = Math.round((e.clientX - pan.x - nodeOffset.x) / zoom / 10) * 10;
      const newY = Math.round((e.clientY - pan.y - nodeOffset.y) / zoom / 10) * 10;
      setWorkflowState((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === draggingNodeId ? { ...n, position: { x: Math.max(10, newX), y: Math.max(10, newY) } } : n
        )
      }));
    }
  }

  function handleMouseUp() {
    setIsPanning(false);
    setDraggingNodeId(null);
  }

  function handleWheel(e: React.WheelEvent) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom((z) => Math.min(1.6, Math.max(0.5, Number((z + delta).toFixed(2)))));
    }
  }

  function handleNodeDragStart(e: React.MouseEvent, nodeId: string) {
    e.stopPropagation();
    const node = workflow.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    setDraggingNodeId(nodeId);
    setNodeOffset({
      x: e.clientX - pan.x - node.position.x * zoom,
      y: e.clientY - pan.y - node.position.y * zoom
    });
  }

  // ── AJOUT NŒUD ────────────────────────────────────────────────────────────
  function addNode(type: FlowNodeType) {
    const id = `node_${Date.now()}`;
    const x = Math.round((-pan.x + 280) / zoom / 10) * 10;
    const y = Math.round((-pan.y + 150) / zoom / 10) * 10;

    let newNode: FlowNode;
    if (type === 'message') {
      newNode = {
        id,
        type: 'message',
        title: 'Message Bot',
        position: { x, y },
        data: { message: 'Bonjour ! Comment pouvons-nous vous aider ?' }
      };
    } else if (type === 'buttons') {
      newNode = {
        id,
        type: 'buttons',
        title: 'Choix Visiteur',
        position: { x, y },
        data: {
          question: 'Votre choix :',
          options: [
            { id: `opt_1_${Date.now()}`, label: 'Option 1' },
            { id: `opt_2_${Date.now()}`, label: 'Option 2' }
          ]
        }
      };
    } else if (type === 'condition') {
      newNode = {
        id,
        type: 'condition',
        title: 'Horaires',
        position: { x, y },
        data: { conditionType: 'business_hours' }
      };
    } else {
      newNode = {
        id,
        type: 'action',
        title: 'Action',
        position: { x, y },
        data: { actionType: 'add_tag', actionPayload: 'Tag' }
      };
    }

    setWorkflow((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedNodeId(id);
    setPaletteOpen(false);
  }

  /** Ajoute une étape directement reliée sous un bloc existant (mode guidé 1-clic). */
  function addChildNode(parentId: string, type: FlowNodeType) {
    const parent = workflow.nodes.find((n) => n.id === parentId);
    if (!parent) return;

    const now = Date.now();
    const id = `node_${now}`;
    const existingChildrenCount = workflow.edges.filter((e) => e.source === parentId).length;
    const x = Math.max(20, parent.position.x + existingChildrenCount * 230);
    const y = parent.position.y + 155;

    let newNode: FlowNode;
    if (type === 'message') {
      newNode = {
        id,
        type: 'message',
        title: 'Message',
        position: { x, y },
        data: { message: 'Bonjour ! Comment pouvons-nous vous aider ?' }
      };
    } else if (type === 'buttons') {
      newNode = {
        id,
        type: 'buttons',
        title: 'Question à choix',
        position: { x, y },
        data: {
          question: 'Que souhaitez-vous faire ?',
          options: [
            { id: `opt_1_${now}`, label: 'Option 1' },
            { id: `opt_2_${now}`, label: 'Option 2' }
          ]
        }
      };
    } else if (type === 'condition') {
      newNode = {
        id,
        type: 'condition',
        title: 'Horaires d’ouverture',
        position: { x, y },
        data: { conditionType: 'business_hours' }
      };
    } else {
      newNode = {
        id,
        type: 'action',
        title: 'Action',
        position: { x, y },
        data: { actionType: 'add_tag', actionPayload: 'Tag' }
      };
    }

    let sourceHandle: string | undefined;
    if (parent.type === 'condition') {
      const hasTrue = workflow.edges.some(
        (e) => e.source === parentId && (e.sourceHandle === 'true' || e.sourceHandle === 'open')
      );
      sourceHandle = hasTrue ? 'false' : 'true';
    }

    const newEdge: FlowEdge = {
      id: `edge_${parentId}_${id}`,
      source: parentId,
      ...(sourceHandle ? { sourceHandle } : {}),
      target: id
    };

    setWorkflow((prev) => ({
      ...prev,
      nodes: [...prev.nodes, newNode],
      edges: [...prev.edges, newEdge]
    }));
    setQuickAddParentId(null);
    setSelectedNodeId(id);
  }

  function deleteNode(nodeId: string) {
    setWorkflow((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== nodeId),
      edges: prev.edges.filter((e) => e.source !== nodeId && e.target !== nodeId)
    }));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  }

  function updateSelectedNode(updates: Partial<FlowNode>) {
    if (!selectedNodeId) return;
    setWorkflow((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === selectedNodeId ? { ...n, ...updates } : n))
    }));
  }

  function updateSelectedData(dataUpdates: Partial<FlowNode['data']>) {
    if (!selectedNodeId) return;
    setWorkflow((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === selectedNodeId ? { ...n, data: { ...n.data, ...dataUpdates } } : n
      )
    }));
  }

  // ── SIMULATEUR ────────────────────────────────────────────────────────────
  const startSimulator = useCallback(() => {
    setSimulatorOpen(true);
    setSimHistory([]);
    setVisitedNodeIds([]);
    setSelectedOptionIds({});
    setActiveEdgeId(null);
    setCurrentTestError(null);

    const rootNode = workflow.nodes.find((n) => n.type === 'trigger') || workflow.nodes[0];
    if (!rootNode) return;

    advanceSimulator(rootNode.id);
  }, [workflow.nodes, workflow.edges, simHoursMode]);

  function advanceSimulator(nodeId: string) {
    const node = workflow.nodes.find((n) => n.id === nodeId);
    if (!node) {
      setCurrentTestError({
        nodeId,
        message: `Bloc cible introuvable.`
      });
      setSimHistory((prev) => [
        ...prev,
        { sender: 'bot', text: `ERREUR : Bloc cible introuvable.`, isError: true }
      ]);
      return;
    }

    setActiveTestNodeId(node.id);
    setVisitedNodeIds((prev) => (prev.includes(node.id) ? prev : [...prev, node.id]));
    setCurrentTestError(null);
    focusOnNode(node.id);

    if (node.type === 'trigger') {
      const nextEdge = workflow.edges.find((e) => e.source === node.id);
      if (nextEdge) {
        setActiveEdgeId(nextEdge.id);
        setTimeout(() => advanceSimulator(nextEdge.target), 500);
      } else {
        setCurrentTestError({ nodeId: node.id, message: 'Déclencheur non relié.' });
      }
    } else if (node.type === 'message') {
      setSimHistory((prev) => [...prev, { sender: 'bot', text: node.data.message || 'Message' }]);
      const nextEdge = workflow.edges.find((e) => e.source === node.id);
      if (nextEdge) {
        setActiveEdgeId(nextEdge.id);
        setTimeout(() => advanceSimulator(nextEdge.target), 600);
      }
    } else if (node.type === 'buttons') {
      const options = node.data.options || [];
      setSimHistory((prev) => [
        ...prev,
        {
          sender: 'bot',
          text: node.data.question || 'Faites un choix :',
          options
        }
      ]);
    } else if (node.type === 'condition') {
      const isHoursOpen = simHoursMode === 'open';
      setSimHistory((prev) => [
        ...prev,
        {
          sender: 'bot',
          text: `[${node.title}] - Mode : ${isHoursOpen ? 'Ouvert' : 'Nuit'}`
        }
      ]);

      const matchingEdge = conditionEdge(workflow.edges, node.id, isHoursOpen);

      if (matchingEdge) {
        setActiveEdgeId(matchingEdge.id);
        setTimeout(() => advanceSimulator(matchingEdge.target), 650);
      } else {
        setCurrentTestError({ nodeId: node.id, message: 'Condition non reliée.' });
      }
    } else if (node.type === 'action') {
      const actLabel =
        node.data.actionType === 'trigger_speed_test'
          ? 'Lancement du test de débit internet + analyse IA au retour'
          : node.data.actionType === 'trigger_media_test'
            ? 'Lancement du test Micro & Caméra + analyse IA au retour'
            : node.data.actionType === 'trigger_technical_diagnostic'
              ? 'Demande de résumé technique + analyse IA au retour'
              : node.data.actionType === 'launch_workflow'
                ? `Enchaînement vers le parcours « ${node.data.actionPayload || 'non défini'} »`
                : `${node.title} (${node.data.actionPayload || ''})`;
      setSimHistory((prev) => [
        ...prev,
        {
          sender: 'bot',
          text:
            node.data.actionPayload &&
            (node.data.actionType === 'trigger_speed_test' ||
              node.data.actionType === 'trigger_media_test' ||
              node.data.actionType === 'trigger_technical_diagnostic')
              ? `${node.data.actionPayload}\n[${actLabel}]`
              : `[Action] : ${actLabel}`
        }
      ]);
      const nextEdge = workflow.edges.find((e) => e.source === node.id);
      if (nextEdge) {
        setActiveEdgeId(nextEdge.id);
        setTimeout(() => advanceSimulator(nextEdge.target), 600);
      }
    }
  }

  function handleSimChoice(option: ChoiceOption) {
    if (!activeTestNodeId) return;

    setSelectedOptionIds((prev) => ({ ...prev, [activeTestNodeId]: option.id }));
    setSimHistory((prev) => [...prev, { sender: 'visitor', text: option.label }]);

    const directTarget = option.targetNodeId;
    const matchingEdge = workflow.edges.find(
      (e) => e.source === activeTestNodeId && e.sourceHandle === option.id
    );
    const targetId = directTarget || matchingEdge?.target;

    if (matchingEdge) setActiveEdgeId(matchingEdge.id);

    if (targetId) {
      setTimeout(() => advanceSimulator(targetId), 400);
    } else {
      setCurrentTestError({
        nodeId: activeTestNodeId,
        message: `Bouton « ${option.label} » non relié (Impasse).`
      });
      setSimHistory((prev) => [
        ...prev,
        {
          sender: 'bot',
          text: `IMPASSE : Le bouton « ${option.label} » n'est relié à aucun bloc.`,
          isError: true
        }
      ]);
    }
  }

  // Dimensions compactes et nettes des blocs
  const nodeWidth = 200;
  const nodeHeight = 85;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink-950 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-white select-none overflow-hidden animate-fade-in font-sans">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        onChange={handleImportFile}
        className="hidden"
      />

      {/* ── BARRE D'OUTILS SUPÉRIEURE ÉPURÉE ────────────────────────────────── */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-ink-900/90 px-3 py-1.5 backdrop-blur-md z-30 sm:px-3.5">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Retour"
            className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-2xs font-semibold text-white/90 hover:bg-white/10 hover:text-white transition sm:px-2.5"
          >
            <Icon name="arrow-left" className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Retour</span>
          </button>

          {/* Undo / Redo */}
          <div className="flex items-center rounded-lg border border-white/10 bg-white/5 p-0.5">
            <button
              type="button"
              onClick={undo}
              disabled={historyIdx === 0}
              className="px-1.5 py-0.5 text-2xs text-white/70 hover:text-white disabled:opacity-25 rounded-lg hover:bg-white/10"
              title="Annuler (Ctrl+Z)"
              aria-label="Annuler"
            >
              <Icon name="undo" className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={historyIdx >= history.length - 1}
              className="px-1.5 py-0.5 text-2xs text-white/70 hover:text-white disabled:opacity-25 rounded-lg hover:bg-white/10"
              title="Rétablir (Ctrl+Y)"
              aria-label="Rétablir"
            >
              <Icon name="redo" className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="h-3.5 w-px bg-white/10 mx-0.5" />

          <div className="flex items-center gap-1.5">
            <BotOrb size={18} glow />
            <input
              type="text"
              value={workflow.name}
              onChange={(e) => setWorkflow({ ...workflow, name: e.target.value })}
              className="bg-transparent font-display text-xs font-semibold text-white outline-none border-b border-transparent hover:border-white/30 focus:border-lagoon-400 px-1 py-0.5 max-w-[115px] sm:max-w-xs truncate"
            />
          </div>

          {/* Statut */}
          <button
            type="button"
            onClick={() => setWorkflow({ ...workflow, enabled: !workflow.enabled })}
            className={cn(
              'flex items-center gap-1 rounded-lg px-2 py-0.5 text-2xs font-medium border transition',
              workflow.enabled
                ? 'border-lagoon-500/40 bg-lagoon-500/15 text-lagoon-300'
                : 'border-sun-500/40 bg-sun-500/15 text-sun-300'
            )}
          >
            <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', workflow.enabled ? 'bg-lagoon-400' : 'bg-sun-500')} />
            <span>{workflow.enabled ? 'En ligne' : 'Brouillon'}</span>
          </button>

          {/* Diagnostic Santé */}
          <button
            type="button"
            onClick={() => setDiagnosticsOpen((o) => !o)}
            className={cn(
              'hidden md:flex items-center gap-1 rounded-lg px-2 py-0.5 text-2xs font-medium border transition',
              diagnostics.length === 0
                ? 'border-lagoon-500/30 bg-lagoon-500/10 text-lagoon-300'
                : 'border-coral-500/50 bg-coral-500/20 text-coral-300 animate-pulse'
            )}
          >
            <Icon name={diagnostics.length === 0 ? 'check' : 'alert'} className="h-3.5 w-3.5" />
            <span>{diagnostics.length === 0 ? 'Prêt' : `${diagnostics.length} à corriger`}</span>
          </button>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5">
          {/* Assistant IA */}
          <button
            type="button"
            onClick={() => setAiArchitectOpen(true)}
            aria-label="Assistant IA"
            title="Assistant IA"
            className="inline-flex items-center gap-1 rounded-lg border border-aurora-400/40 bg-aurora-500/15 px-2 py-1 text-2xs font-medium text-aurora-300 hover:bg-aurora-500/25 transition-colors sm:px-2.5"
          >
            <Icon name="sparkles" className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Assistant IA</span>
          </button>

          {/* Réorganiser */}
          <button
            type="button"
            onClick={autoLayoutTree}
            className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-2xs font-semibold text-white hover:bg-white/20 transition"
          >
            <Icon name="workflow" className="h-3.5 w-3.5" />
            <span>Réorganiser</span>
          </button>

          {/* Export / Import */}
          <button
            type="button"
            onClick={exportWorkflowJson}
            className="hidden lg:inline-flex rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-2xs text-white/70 hover:bg-white/10 hover:text-white"
            title="Sauvegarder en fichier"
            aria-label="Exporter le scénario"
          >
            <Icon name="download" className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="hidden lg:inline-flex rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-2xs text-white/70 hover:bg-white/10 hover:text-white"
            title="Importer un fichier"
            aria-label="Importer un scénario"
          >
            <Icon name="upload" className="h-3.5 w-3.5" />
          </button>

          {/* Ajouter une étape */}
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Ajouter une étape"
            title="Ajouter une étape"
            className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2 py-1 text-2xs font-semibold text-white hover:bg-white/20 transition sm:px-2.5"
          >
            <Icon name="plus" className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Étape</span>
          </button>

          {/* Tester */}
          <button
            type="button"
            onClick={startSimulator}
            aria-label="Tester le scénario"
            title="Simuler le scénario sans impacter vos clients"
            className="inline-flex items-center gap-1 rounded-lg bg-aurora-600 px-2.5 py-1 text-2xs font-medium text-white hover:bg-ink-700 transition-colors sm:px-3"
          >
            <Icon name="test" className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Tester</span>
          </button>

          {/* Enregistrer / Publier avec garde-fou si problèmes détectés */}
          <button
            type="button"
            onClick={() => {
              if (workflow.enabled && diagnostics.length > 0) {
                setDiagnosticsOpen(true);
                return;
              }
              void persist(workflow);
            }}
            disabled={saving}
            className="inline-flex items-center gap-1 rounded-lg bg-lagoon-600 px-3 py-1 text-2xs font-semibold text-white hover:bg-lagoon-700 transition"
          >
            <Icon name="check" className="h-3.5 w-3.5" />
            <span>{workflow.enabled ? 'Publier' : 'Enregistrer'}</span>
          </button>
        </div>
      </header>

      {/* Toast confirmation */}
      {saveFeedback && (
        <div
          role="alert"
          className="absolute top-14 left-1/2 -translate-x-1/2 z-50 rounded-xl border border-coral-500/50 bg-coral-600/90 px-3 py-1.5 text-xs font-semibold text-white shadow-pop backdrop-blur-md animate-slide-up"
        >
          {saveFeedback}
        </div>
      )}

      {/* ── ZONE DE CANVAS PRINCIPALE ────────────────────────────────────────── */}
      <div
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onWheel={handleWheel}
        className={cn(
          'relative flex-1 cursor-grab overflow-hidden active:cursor-grabbing',
          'bg-[radial-gradient(#ffffff12_1px,transparent_1px)] [background-size:20px_20px]'
        )}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0'
          }}
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          {/* Câbles SVG fins et élégants */}
          <svg className="absolute inset-0 w-[5000px] h-[5000px] pointer-events-none overflow-visible">
            <defs>
              <marker
                id="flow-arrow-default"
                viewBox="0 0 10 10"
                refX="6"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 8 5 L 0 9 z" fill="#2FC6D4" />
              </marker>

              <marker
                id="flow-arrow-active"
                viewBox="0 0 10 10"
                refX="6"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 8 5 L 0 9 z" fill="#0E8C7D" />
              </marker>

              <linearGradient id="cable-gradient-default" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#2FC6D4" stopOpacity="0.75" />
                <stop offset="100%" stopColor="#5BC4B5" stopOpacity="0.75" />
              </linearGradient>

              <linearGradient id="cable-gradient-active" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#0E8C7D" stopOpacity="1" />
                <stop offset="100%" stopColor="#17A593" stopOpacity="1" />
              </linearGradient>
            </defs>

            {workflow.edges.map((edge) => {
              const src = workflow.nodes.find((n) => n.id === edge.source);
              const tgt = workflow.nodes.find((n) => n.id === edge.target);
              if (!src || !tgt) return null;

              const isEdgeActive = activeEdgeId === edge.id;

              const x1 = src.position.x + nodeWidth / 2;
              const y1 = src.position.y + nodeHeight;
              const x2 = tgt.position.x + nodeWidth / 2;
              const y2 = tgt.position.y;

              const deltaY = Math.max(30, (y2 - y1) / 2);
              const pathD = `M ${x1} ${y1} C ${x1} ${y1 + deltaY}, ${x2} ${y2 - deltaY}, ${x2} ${y2}`;

              return (
                <g key={edge.id} className="pointer-events-auto group">
                  <path
                    d={pathD}
                    fill="none"
                    stroke={isEdgeActive ? 'url(#cable-gradient-active)' : 'url(#cable-gradient-default)'}
                    strokeWidth={isEdgeActive ? '3.5' : '1.8'}
                    markerEnd={isEdgeActive ? 'url(#flow-arrow-active)' : 'url(#flow-arrow-default)'}
                    className={cn(
                      'transition-all duration-200 cursor-pointer',
                      isEdgeActive && 'filter drop-shadow-[0_0_8px_#0E8C7D]',
                      !isEdgeActive && 'hover:stroke-sun-500 hover:stroke-[2.5px]'
                    )}
                  />
                  <circle
                    cx={(x1 + x2) / 2}
                    cy={(y1 + y2) / 2}
                    r={isEdgeActive ? '4' : '2'}
                    fill={isEdgeActive ? '#0E8C7D' : '#2FC6D4'}
                    className={isEdgeActive ? 'animate-ping' : 'animate-pulse'}
                  />
                </g>
              );
            })}
          </svg>

          {/* Rendu des Nœuds COMPACTS & ÉPURÉS */}
          <div className="absolute inset-0 pointer-events-auto">
            {workflow.nodes.map((node) => {
              const isSelected = selectedNodeId === node.id;
              const isTestActive = activeTestNodeId === node.id;
              const isVisited = visitedNodeIds.includes(node.id);
              const nodeIssues = diagnostics.filter((d) => d.nodeId === node.id);
              const hasIssues = nodeIssues.length > 0;
              const isError = currentTestError?.nodeId === node.id;

              return (
                <div
                  key={node.id}
                  onMouseDown={(e) => handleNodeDragStart(e, node.id)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedNodeId(node.id);
                  }}
                  style={{
                    transform: `translate3d(${node.position.x}px, ${node.position.y}px, 0)`,
                    width: `${nodeWidth}px`
                  }}
                  className={cn(
                    'flow-node absolute rounded-xl border transition-all duration-100 shadow-card backdrop-blur-md cursor-pointer select-none',
                    isTestActive && 'ring-2 ring-aurora-400 border-aurora-400 bg-ink-900 scale-[1.02] z-30 shadow-[0_0_20px_#2FC6D455]',
                    isError && 'ring-2 ring-coral-500 border-coral-500 bg-coral-600/20 z-30 animate-pulse',
                    isVisited && !isTestActive && !isError && 'border-lagoon-500/70 bg-ink-900/90',
                    isSelected && !isTestActive && !isError && 'border-lagoon-400 ring-2 ring-lagoon-400/40 bg-ink-900 scale-[1.01] z-20',
                    !isSelected && !isTestActive && !isVisited && !isError && 'border-white/10 bg-ink-900/80 hover:border-white/25 z-10'
                  )}
                >
                  {/* En-tête fin */}
                  <div
                    className={cn(
                      'flex items-center justify-between rounded-t-xl px-2.5 py-1.5 text-2xs font-semibold border-b border-white/10',
                      node.type === 'trigger' && 'bg-sun-500/15 text-sun-300',
                      node.type === 'message' && 'bg-lagoon-500/15 text-lagoon-300',
                      node.type === 'buttons' && 'bg-aurora-500/15 text-aurora-300',
                      node.type === 'condition' && 'bg-coral-500/15 text-coral-300',
                      node.type === 'action' && 'bg-aurora-500/15 text-aurora-300'
                    )}
                  >
                    <div className="flex items-center gap-1 truncate">
                      <Icon name={NODE_TYPE_META[node.type]?.icon ?? 'workflow'} className="h-3.5 w-3.5 shrink-0" />
                      <span className="shrink-0 text-2xs font-medium uppercase tracking-wider opacity-80">
                        {NODE_TYPE_META[node.type]?.label ?? node.type}
                      </span>
                      <span className="truncate font-semibold">{node.title}</span>
                    </div>

                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateNode(node.id);
                        }}
                        className="text-white/30 hover:text-aurora-300 px-0.5 text-2xs"
                        title="Dupliquer"
                        aria-label="Dupliquer le bloc"
                      >
                        <Icon name="copy" className="h-3.5 w-3.5" />
                      </button>

                      {hasIssues && (
                        <span className="rounded-full bg-coral-500/30 text-coral-300 text-2xs px-1 border border-coral-500/50">
                          <Icon name="alert" className="h-3 w-3" />
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteNode(node.id);
                        }}
                        className="text-white/30 hover:text-coral-500 px-0.5 text-2xs"
                        title="Supprimer"
                        aria-label="Supprimer le bloc"
                      >
                        <Icon name="close" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Corps épuré */}
                  <div className="p-2 text-2xs space-y-1.5 text-white/80">
                    {node.type === 'trigger' && (
                      <span className="rounded-lg bg-sun-500/15 px-1.5 py-0.5 text-2xs font-mono text-sun-300 block truncate">
                        {node.data.triggerValue || 'Intention IA'}
                      </span>
                    )}

                    {node.type === 'message' && (
                      <p className="text-2xs leading-snug text-white/85 line-clamp-2 italic">
                        « {node.data.message || 'Message…'} »
                      </p>
                    )}

                    {node.type === 'buttons' && (
                      <div className="space-y-1">
                        <p className="text-2xs text-white/60 line-clamp-1">{node.data.question}</p>
                        <div className="space-y-0.5">
                          {(node.data.options || []).map((opt) => {
                            const isOptionChosen = selectedOptionIds[node.id] === opt.id;
                            const isOptConnected =
                              opt.targetNodeId ||
                              workflow.edges.some((e) => e.source === node.id && e.sourceHandle === opt.id);

                            return (
                              <div
                                key={opt.id}
                                className={cn(
                                  'flex items-center justify-between rounded-lg px-1.5 py-0.5 text-2xs border transition-all',
                                  isOptionChosen
                                    ? 'bg-lagoon-500 text-ink-950 font-semibold border-lagoon-300'
                                    : isOptConnected
                                      ? 'bg-aurora-500/10 text-aurora-300 border-aurora-500/20'
                                      : 'bg-coral-500/15 text-coral-300 border-coral-500/30 border-dashed'
                                )}
                              >
                                <span className="truncate">{opt.label}</span>
                                <Icon name={isOptConnected ? 'arrow-right' : 'alert'} className="h-3 w-3" />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {node.type === 'condition' && (
                      <div className="rounded-lg bg-coral-500/10 p-1 text-2xs text-coral-300 border border-coral-500/20">
                        <span>Horaires : Ouvert / Fermé</span>
                      </div>
                    )}

                    {node.type === 'action' && (
                      <div className="rounded-lg bg-aurora-500/10 p-1 text-2xs text-aurora-300 border border-aurora-500/20 truncate">
                        <span>
                          {node.data.actionType === 'trigger_speed_test'
                            ? 'Test de débit internet'
                            : node.data.actionType === 'trigger_media_test'
                              ? 'Test Micro & Caméra'
                              : node.data.actionType === 'trigger_technical_diagnostic'
                                ? 'Résumé technique'
                                : node.data.actionType === 'launch_workflow'
                                  ? `Parcours : ${node.data.actionPayload || '…'}`
                                  : node.data.actionPayload || 'Action'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Connecteur bas + bouton « + » contextuel pour ajouter l'étape suivante déjà reliée */}
                  {node.type !== 'buttons' ? (
                    <div className="absolute -bottom-3 left-1/2 -translate-x-1/2 z-30">
                      <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setQuickAddParentId((curr) => (curr === node.id ? null : node.id));
                        }}
                        title="Ajouter l’étape suivante reliée à ce bloc"
                        aria-label="Ajouter l’étape suivante"
                        className={cn(
                          'flex h-6 w-6 items-center justify-center rounded-full border-2 border-ink-900 text-white shadow-card transition-colors',
                          quickAddParentId === node.id
                            ? 'bg-lagoon-500 ring-2 ring-lagoon-300/60'
                            : isVisited
                              ? 'bg-lagoon-600 hover:bg-lagoon-700'
                              : 'bg-aurora-600 hover:bg-aurora-500'
                        )}
                      >
                        <Icon name="plus" className="h-3 w-3" strokeWidth={2.5} />
                      </button>

                      {quickAddParentId === node.id && (
                        <div
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => e.stopPropagation()}
                          className="canvas-ui absolute left-1/2 top-7 z-40 w-44 -translate-x-1/2 animate-pop-in rounded-xl border border-white/15 bg-ink-900/95 p-1.5 shadow-panel backdrop-blur-xl"
                        >
                          <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/50">
                            Étape suivante
                          </p>
                          {(
                            [
                              { type: 'message', icon: 'send', label: 'Envoyer un message' },
                              { type: 'buttons', icon: 'pointer', label: 'Proposer des choix' },
                              { type: 'condition', icon: 'clock', label: 'Tester les horaires' },
                              { type: 'action', icon: 'workflow', label: 'Lancer une action' }
                            ] as const
                          ).map((item) => (
                            <button
                              key={item.type}
                              type="button"
                              onClick={() => addChildNode(node.id, item.type)}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-2xs font-medium text-white/90 hover:bg-white/10"
                            >
                              <Icon name={item.icon} className="h-3.5 w-3.5 shrink-0 text-aurora-300" />
                              <span>{item.label}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div
                      className={cn(
                        'absolute -bottom-1.5 left-1/2 -translate-x-1/2 flex items-center justify-center h-3 w-3 rounded-full border border-ink-900 ',
                        isVisited ? 'bg-lagoon-500' : 'bg-aurora-500'
                      )}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* ── CONTRÔLES ZOOM DISCRETS ─────────────────────────────────────────── */}
        <div className="canvas-ui absolute bottom-4 right-4 flex items-center gap-0.5 rounded-xl border border-white/10 bg-ink-900/90 p-1 shadow-pop backdrop-blur-md z-30 text-2xs">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
            aria-label="Zoom arrière"
            className="flex h-6 w-6 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white"
          >
            -
          </button>
          <span className="w-10 text-center font-mono font-semibold text-white/80">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))))}
            aria-label="Zoom avant"
            className="flex h-6 w-6 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white"
          >
            +
          </button>
          <div className="h-3 w-px bg-white/10 mx-0.5" />
          <button
            type="button"
            onClick={() => {
              setZoom(0.95);
              setPan({ x: 40, y: 30 });
            }}
            className="px-2 py-0.5 text-2xs font-semibold text-white/70 hover:text-white hover:bg-white/10 rounded-lg"
          >
            Centrer
          </button>
        </div>

        {/* ── MINI-MAP DISCRÈTE ───────────────────────────────────────────────── */}
        <div className="canvas-ui absolute bottom-4 left-4 h-24 w-32 rounded-xl border border-white/10 bg-ink-900/90 p-1.5 shadow-pop backdrop-blur-md z-30 overflow-hidden hidden sm:block">
          <p className="text-2xs font-semibold uppercase tracking-wider text-white/30 mb-0.5">Aperçu</p>
          <div className="relative h-full w-full">
            {workflow.nodes.map((n) => (
              <div
                key={n.id}
                style={{
                  left: `${Math.min(95, Math.max(5, (n.position.x / 1200) * 100))}%`,
                  top: `${Math.min(95, Math.max(5, (n.position.y / 900) * 100))}%`
                }}
                className={cn(
                  'absolute h-1.5 w-2.5 rounded-sm transition',
                  n.type === 'trigger' && 'bg-sun-500',
                  n.type === 'message' && 'bg-lagoon-400',
                  n.type === 'buttons' && 'bg-aurora-400',
                  n.type === 'condition' && 'bg-coral-500',
                  n.type === 'action' && 'bg-aurora-400'
                )}
              />
            ))}
          </div>
        </div>
      </div>

      {/* ── MODALE ARCHITECTE IA (PROMPT-TO-FLOW) ───────────────────────────── */}
      {aiArchitectOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/80 backdrop-blur-md p-4 animate-fade-in">
          <div className="w-full max-w-xl rounded-2xl border border-white/15 bg-ink-900 shadow-panel flex flex-col max-h-[80vh] overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/10 bg-ink-900/95 px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-aurora-600 text-white">
                  <Icon name="sparkles" className="h-3.5 w-3.5" />
                </span>
                <h3 className="font-display text-xs font-semibold text-white">Architecte IA Mistral</h3>
              </div>
              <button
                type="button"
                onClick={() => setAiArchitectOpen(false)}
                aria-label="Fermer"
                className="rounded-lg p-1 text-white/40 hover:text-white"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            {aiMessages.length <= 1 && (
              <div className="bg-ink-950/40 p-2.5 border-b border-white/10 space-y-1">
                <p className="text-2xs font-semibold text-white/40 uppercase tracking-wider">
                  Suggestions rapides :
                </p>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      handleSendAiPrompt(
                        'Je veux un scénario de qualification de devis : demander si Particulier ou Entreprise, le budget, puis taguer et alerter les commerciaux.'
                      )
                    }
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-2xs text-white/80 hover:bg-white/15 transition text-left"
                  >
                    Qualification Devis
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleSendAiPrompt(
                        'Je veux un scénario e-commerce pour les retours produits 14 jours : vérifier l’état du colis, demander le numéro de commande et orienter.'
                      )
                    }
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-2xs text-white/80 hover:bg-white/15 transition text-left"
                  >
                    Retours 14 Jours
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleSendAiPrompt(
                        'Je veux un scénario de dépannage : demander s’il s’agit d’une lenteur réseau, d’un souci micro/caméra ou d’un bug sur la page, puis déclencher le test adapté.'
                      )
                    }
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-2xs text-white/80 hover:bg-white/15 transition text-left"
                  >
                    Diagnostic débit / micro-caméra
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 text-xs">
              {aiMessages.map((msg, i) => (
                <div
                  key={i}
                  className={cn('flex flex-col gap-1', msg.role === 'user' ? 'items-end' : 'items-start')}
                >
                  <div
                    className={cn(
                      'rounded-xl px-3 py-2 max-w-[85%] leading-relaxed text-xs',
                      msg.role === 'user'
                        ? 'bg-aurora-600 text-white font-medium'
                        : 'bg-ink-800 text-white/90 border border-white/10'
                    )}
                  >
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  </div>
                </div>
              ))}

              {aiLoading && (
                <div className="flex items-center gap-2 text-2xs text-white/60 p-1">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-sun-500 border-t-transparent" />
                  <span>Conception de l'arbre décisionnel en cours...</span>
                </div>
              )}

              {aiGeneratedWf && !aiLoading && (
                <div className="rounded-xl border border-lagoon-500/40 bg-lagoon-700/25 p-3 space-y-2 animate-slide-up">
                  <div className="flex items-center justify-between">
                    <h4 className="font-display text-xs font-semibold text-white">{aiGeneratedWf.name}</h4>
                    <span className="text-2xs text-lagoon-300">
                      {aiGeneratedWf.nodes.length} blocs · {aiGeneratedWf.edges.length} liens
                    </span>
                  </div>
                  <p className="text-2xs text-white/70 line-clamp-2">{aiGeneratedWf.description}</p>
                  <button
                    type="button"
                    onClick={applyGeneratedWorkflow}
                    className="w-full rounded-lg bg-lagoon-500 py-2 text-xs font-semibold text-ink-950 transition-colors hover:bg-lagoon-400"
                  >
                    Déployer sur le Canvas & Tester en Direct &rarr;
                  </button>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendAiPrompt();
              }}
              className="border-t border-white/10 bg-ink-900/95 p-2.5 flex items-center gap-1.5"
            >
              <input
                type="text"
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                placeholder="Décrivez votre scénario..."
                disabled={aiLoading}
                className="flex-1 rounded-lg border border-white/15 bg-ink-800 px-3 py-2 text-xs text-white outline-none focus:border-lagoon-400"
              />
              <button
                type="submit"
                disabled={aiLoading || !aiInput.trim()}
                className="rounded-lg bg-aurora-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-ink-700 disabled:opacity-40"
              >
                Envoyer
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ── TIROIR PROPRIÉTÉS DU BLOC SÉLECTIONNÉ ────────────────────────────── */}
      {selectedNode && (
        <div className="fixed inset-x-0 bottom-0 top-auto z-40 max-h-[62dvh] space-y-3 overflow-y-auto rounded-t-2xl border-t border-white/10 bg-ink-900/95 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-xs shadow-panel backdrop-blur-xl animate-slide-up sm:absolute sm:inset-x-auto sm:bottom-0 sm:right-0 sm:top-12 sm:max-h-none sm:w-80 sm:rounded-none sm:border-l sm:border-t-0 sm:pb-4 sm:animate-slide-left">
          <div className="flex items-center justify-between border-b border-white/10 pb-2">
            <h3 className="text-xs font-semibold text-white">Propriétés du bloc</h3>
            <button
              type="button"
              onClick={() => setSelectedNodeId(null)}
              aria-label="Fermer les propriétés"
              className="rounded-lg p-1 text-white/40 hover:text-white"
            >
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-2.5">
            <div>
              <label className="text-2xs font-semibold text-white/80 block mb-1">Titre</label>
              <input
                type="text"
                value={selectedNode.title}
                onChange={(e) => updateSelectedNode({ title: e.target.value })}
                className="w-full rounded-lg border border-white/15 bg-ink-800 px-2.5 py-1.5 text-xs text-white outline-none focus:border-lagoon-400"
              />
            </div>

            {selectedNode.type === 'message' && (
              <div>
                <label className="text-2xs font-semibold text-white/80 block mb-1">Message</label>
                <textarea
                  rows={4}
                  value={selectedNode.data.message || ''}
                  onChange={(e) => updateSelectedData({ message: e.target.value })}
                  placeholder="Texte..."
                  className="w-full rounded-lg border border-white/15 bg-ink-800 p-2.5 text-xs text-white outline-none focus:border-lagoon-400 leading-relaxed font-sans"
                />
              </div>
            )}

            {selectedNode.type === 'buttons' && (
              <div className="space-y-2.5">
                <div>
                  <label className="text-2xs font-semibold text-white/80 block mb-1">Question</label>
                  <input
                    type="text"
                    value={selectedNode.data.question || ''}
                    onChange={(e) => updateSelectedData({ question: e.target.value })}
                    className="w-full rounded-lg border border-white/15 bg-ink-800 px-2.5 py-1.5 text-xs text-white outline-none focus:border-lagoon-400"
                  />
                </div>

                <div>
                  <label className="text-2xs font-semibold text-white/80 block mb-1">
                    Boutons de choix
                  </label>
                  <div className="space-y-1.5">
                    {(selectedNode.data.options || []).map((opt, idx) => (
                      <div key={opt.id} className="rounded-lg border border-white/10 bg-ink-800/80 p-2 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={opt.label}
                            onChange={(e) => {
                              const newOpts = [...(selectedNode.data.options || [])];
                              newOpts[idx] = { ...opt, label: e.target.value };
                              updateSelectedData({ options: newOpts });
                            }}
                            className="flex-1 rounded-lg border border-white/15 bg-ink-900 px-2 py-0.5 text-xs text-white"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const newOpts = (selectedNode.data.options || []).filter((_, i) => i !== idx);
                              updateSelectedData({ options: newOpts });
                            }}
                            aria-label="Supprimer ce choix"
                            className="text-white/40 hover:text-coral-500 text-xs px-0.5"
                          >
                            <Icon name="close" className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1 text-2xs text-white/60">
                          <span>Vers :</span>
                          <select
                            value={opt.targetNodeId || ''}
                            onChange={(e) => {
                              const targetId = e.target.value;
                              const newOpts = [...(selectedNode.data.options || [])];
                              newOpts[idx] = { ...opt, targetNodeId: targetId || null };
                              updateSelectedData({ options: newOpts });

                              setWorkflow((prev) => {
                                const filteredEdges = prev.edges.filter(
                                  (ed) => !(ed.source === selectedNode.id && ed.sourceHandle === opt.id)
                                );
                                if (targetId) {
                                  filteredEdges.push({
                                    id: `edge_${selectedNode.id}_${opt.id}_${Date.now()}`,
                                    source: selectedNode.id,
                                    sourceHandle: opt.id,
                                    target: targetId
                                  });
                                }
                                return { ...prev, edges: filteredEdges };
                              });
                            }}
                            className="flex-1 rounded-lg border border-white/15 bg-ink-900 px-1.5 py-0.5 text-2xs text-aurora-300 truncate"
                          >
                            <option value="">-- Non connecté --</option>
                            {workflow.nodes
                              .filter((n) => n.id !== selectedNode.id)
                              .map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.title}
                                </option>
                              ))}
                          </select>
                        </div>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={() => {
                        const newOpts = [
                          ...(selectedNode.data.options || []),
                          { id: `opt_${Date.now()}`, label: `Choix ${(selectedNode.data.options || []).length + 1}` }
                        ];
                        updateSelectedData({ options: newOpts });
                      }}
                      className="w-full rounded-lg border border-dashed border-white/20 py-1 text-2xs font-semibold text-white/70 hover:text-white transition"
                    >
                      + Ajouter un choix
                    </button>
                  </div>
                </div>
              </div>
            )}

            {selectedNode.type === 'condition' && (
              <div className="space-y-2.5">
                <div className="rounded-lg border border-coral-500/20 bg-coral-500/10 p-2.5 space-y-2">
                  <label className="text-2xs font-semibold text-coral-300 block">
                    Si Ouvert (Horaires d&apos;ouverture) :
                  </label>
                  <select
                    value={
                      workflow.edges.find(
                        (ed) => ed.source === selectedNode.id && (ed.sourceHandle === 'open' || ed.sourceHandle === 'true')
                      )?.target || ''
                    }
                    onChange={(e) => {
                      const targetId = e.target.value;
                      setWorkflow((prev) => {
                        const filtered = prev.edges.filter(
                          (ed) => !(ed.source === selectedNode.id && (ed.sourceHandle === 'open' || ed.sourceHandle === 'true'))
                        );
                        if (targetId) {
                          filtered.push({
                            id: `edge_${selectedNode.id}_open_${Date.now()}`,
                            source: selectedNode.id,
                            sourceHandle: 'true',
                            label: 'Ouvert',
                            target: targetId
                          });
                        }
                        return { ...prev, edges: filtered };
                      });
                    }}
                    className="w-full rounded-lg border border-white/15 bg-ink-900 px-2 py-1 text-2xs text-lagoon-300"
                  >
                    <option value="">-- Fin du flux / Non connecté --</option>
                    {workflow.nodes
                      .filter((n) => n.id !== selectedNode.id)
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="rounded-lg border border-coral-500/20 bg-coral-500/10 p-2.5 space-y-2">
                  <label className="text-2xs font-semibold text-coral-300 block">
                    Si Fermé (Nuit / Week-end) :
                  </label>
                  <select
                    value={
                      workflow.edges.find(
                        (ed) => ed.source === selectedNode.id && (ed.sourceHandle === 'closed' || ed.sourceHandle === 'false')
                      )?.target || ''
                    }
                    onChange={(e) => {
                      const targetId = e.target.value;
                      setWorkflow((prev) => {
                        const filtered = prev.edges.filter(
                          (ed) => !(ed.source === selectedNode.id && (ed.sourceHandle === 'closed' || ed.sourceHandle === 'false'))
                        );
                        if (targetId) {
                          filtered.push({
                            id: `edge_${selectedNode.id}_closed_${Date.now()}`,
                            source: selectedNode.id,
                            sourceHandle: 'false',
                            label: 'Fermé',
                            target: targetId
                          });
                        }
                        return { ...prev, edges: filtered };
                      });
                    }}
                    className="w-full rounded-lg border border-white/15 bg-ink-900 px-2 py-1 text-2xs text-sun-300"
                  >
                    <option value="">-- Fin du flux / Non connecté --</option>
                    {workflow.nodes
                      .filter((n) => n.id !== selectedNode.id)
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                  </select>
                </div>
              </div>
            )}

            {selectedNode.type === 'action' && (
              <div className="space-y-2">
                <div>
                  <label className="text-2xs font-semibold text-white/80 block mb-1">Action</label>
                  <select
                    value={selectedNode.data.actionType || 'add_tag'}
                    onChange={(e) => updateSelectedData({ actionType: e.target.value as any })}
                    className="w-full rounded-lg border border-white/15 bg-ink-800 px-2 py-1.5 text-xs text-white"
                  >
                    <option value="add_tag">Taguer</option>
                    <option value="assign_agent">Assigner conseiller</option>
                    <option value="add_internal_note">Note interne</option>
                    <option value="suggest_call">Proposer appel</option>
                    <option value="trigger_speed_test">Lancer le test de débit internet</option>
                    <option value="trigger_media_test">Lancer le test Micro &amp; Caméra</option>
                    <option value="trigger_technical_diagnostic">Demander le résumé technique</option>
                    <option value="launch_workflow">Lancer un autre parcours</option>
                    <option value="send_webhook">Webhook</option>
                    <option value="resolve_conversation">Clôturer</option>
                  </select>
                </div>

                <div>
                  <label className="text-2xs font-semibold text-white/80 block mb-1">
                    {selectedNode.data.actionType === 'trigger_speed_test' ||
                    selectedNode.data.actionType === 'trigger_media_test' ||
                    selectedNode.data.actionType === 'trigger_technical_diagnostic'
                      ? 'Message d’accompagnement (optionnel)'
                      : selectedNode.data.actionType === 'launch_workflow'
                        ? 'Nom exact ou identifiant du parcours cible'
                        : 'Valeur'}
                  </label>
                  <input
                    type="text"
                    value={selectedNode.data.actionPayload || ''}
                    onChange={(e) => updateSelectedData({ actionPayload: e.target.value })}
                    placeholder={
                      selectedNode.data.actionType === 'trigger_speed_test' ||
                      selectedNode.data.actionType === 'trigger_media_test' ||
                      selectedNode.data.actionType === 'trigger_technical_diagnostic'
                        ? 'Ex. Je lance un test rapide pour analyser votre situation…'
                        : selectedNode.data.actionType === 'launch_workflow'
                          ? 'Nom ou ID du parcours cible'
                          : 'Nom du tag, texte...'
                    }
                    className="w-full rounded-lg border border-white/15 bg-ink-800 px-2.5 py-1.5 text-xs text-white"
                  />
                  {selectedNode.data.actionType === 'launch_workflow' && (
                    <p className="mt-1.5 text-[11px] leading-snug text-aurora-300">
                      Exécute un autre scénario actif de cet assistant (profondeur max 3, protection anti-boucle).
                    </p>
                  )}
                  {(selectedNode.data.actionType === 'trigger_speed_test' ||
                    selectedNode.data.actionType === 'trigger_media_test' ||
                    selectedNode.data.actionType === 'trigger_technical_diagnostic') && (
                    <p className="mt-1.5 text-[11px] leading-snug text-aurora-300">
                      Dès que le visiteur envoie le résultat, le bot IA l’analyse automatiquement et poursuit la réponse.
                    </p>
                  )}
                </div>
              </div>
            )}

            {(selectedNode.type === 'trigger' || selectedNode.type === 'message' || selectedNode.type === 'action') && (
              <div className="pt-2 border-t border-white/10">
                <label className="text-2xs font-semibold text-white/80 block mb-1">
                  Étape suivante (Vers le bloc)
                </label>
                <select
                  value={workflow.edges.find((ed) => ed.source === selectedNode.id)?.target || ''}
                  onChange={(e) => {
                    const targetId = e.target.value;
                    setWorkflow((prev) => {
                      const filtered = prev.edges.filter((ed) => ed.source !== selectedNode.id);
                      if (targetId) {
                        filtered.push({
                          id: `edge_${selectedNode.id}_${targetId}_${Date.now()}`,
                          source: selectedNode.id,
                          target: targetId
                        });
                      }
                      return { ...prev, edges: filtered };
                    });
                  }}
                  className="w-full rounded-lg border border-white/15 bg-ink-800 px-2.5 py-1.5 text-xs text-aurora-300 outline-none focus:border-lagoon-400"
                >
                  <option value="">-- Fin du scénario (Non connecté) --</option>
                  {workflow.nodes
                    .filter((n) => n.id !== selectedNode.id)
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── MODALE PALETTE BLOCS ────────────────────────────────────────────── */}
      {paletteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/70 backdrop-blur-xs p-4 animate-fade-in">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-ink-900 p-4 shadow-panel space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="text-xs font-semibold text-white">Ajouter un bloc</h3>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                aria-label="Fermer"
                className="rounded-lg p-1 text-white/40 hover:text-white"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-1.5">
              <button
                type="button"
                onClick={() => addNode('message')}
                className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800/80 p-2.5 text-left hover:border-lagoon-400/50 hover:bg-lagoon-500/10 transition"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-lagoon-500/20 text-sm">
                  <Icon name="send" className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-white">Message Bot</h4>
                  <p className="text-2xs text-white/50">Envoie une réponse textuelle.</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => addNode('buttons')}
                className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800/80 p-2.5 text-left hover:border-aurora-400/50 hover:bg-aurora-500/10 transition"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-aurora-500/20 text-sm">
                  <Icon name="pointer" className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-white">Question & Choix</h4>
                  <p className="text-2xs text-white/50">Boutons cliquables pour aiguiller.</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => addNode('condition')}
                className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800/80 p-2.5 text-left hover:border-coral-500/50 hover:bg-coral-500/10 transition"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-coral-500/20 text-sm">
                  <Icon name="clock" className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-white">Condition Horaires</h4>
                  <p className="text-2xs text-white/50">Ouvert vs Nuit / Week-end.</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => addNode('action')}
                className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-ink-800/80 p-2.5 text-left hover:border-aurora-400/50 hover:bg-aurora-500/10 transition"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-aurora-500/20 text-sm">
                  <Icon name="workflow" className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-white">Action Métier</h4>
                  <p className="text-2xs text-white/50">Taguer, assigner, note interne.</p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODALE DIAGNOSTICS & CHECKLIST DE PUBLICATION ───────────────────── */}
      {diagnosticsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-950/70 backdrop-blur-xs p-4 animate-fade-in">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-ink-900 p-5 shadow-panel space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <span className={cn(diagnostics.length === 0 ? 'text-lagoon-400' : 'text-sun-500')}>
                  <Icon name={diagnostics.length === 0 ? 'check' : 'alert'} className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-display text-xs font-semibold text-white">Vérification du Workflow</h3>
                  <p className="text-2xs text-white/50">Checklist de cohérence avant publication</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDiagnosticsOpen(false)}
                aria-label="Fermer"
                className="rounded-lg p-1 text-white/40 hover:text-white"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="rounded-xl border border-white/10 bg-ink-800/60 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white/80">Déclencheur d’entrée</span>
                  <span className={workflow.nodes.some((n) => n.type === 'trigger') ? 'text-lagoon-400 font-semibold' : 'text-coral-500 font-semibold'}>
                    {workflow.nodes.some((n) => n.type === 'trigger') ? 'Configuré' : 'Manquant'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white/80">Continuité des branches</span>
                  <span className={diagnostics.length === 0 ? 'text-lagoon-400 font-semibold' : 'text-sun-500 font-semibold'}>
                    {diagnostics.length === 0 ? '100% Relié' : `${diagnostics.length} point(s) d’attention`}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white/80">Contenu des messages</span>
                  <span className={workflow.nodes.filter(n => n.type === 'message').every(n => !!n.data.message?.trim()) ? 'text-lagoon-400 font-semibold' : 'text-coral-500 font-semibold'}>
                    {workflow.nodes.filter(n => n.type === 'message').every(n => !!n.data.message?.trim()) ? 'Validé' : 'Message vide'}
                  </span>
                </div>
              </div>

              {diagnostics.length > 0 ? (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  <p className="text-2xs font-semibold text-white/70">Points à corriger :</p>
                  {diagnostics.map((d, idx) => (
                    <div
                      key={idx}
                      onClick={() => {
                        focusOnNode(d.nodeId);
                        setDiagnosticsOpen(false);
                      }}
                      className="cursor-pointer rounded-lg border border-coral-500/30 bg-coral-500/10 p-2 text-2xs text-coral-300 hover:bg-coral-500/20 transition flex items-center justify-between"
                    >
                      <div className="truncate">
                        <span className="font-semibold">[{d.nodeTitle}]</span> : {d.message}
                      </div>
                      <span className="text-2xs text-coral-300 ml-2 shrink-0">Voir &rarr;</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-lagoon-500/30 bg-lagoon-500/10 p-3 text-center text-lagoon-200 text-xs">
                  Le workflow est complet, parfaitement équilibré et prêt à être activé en production !
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setDiagnosticsOpen(false)}
                className="rounded-xl border border-white/20 px-3 py-1.5 text-xs text-white/70 hover:text-white"
              >
                Fermer
              </button>
              {diagnostics.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const draft = { ...workflow, enabled: false };
                    setWorkflow(draft);
                    setDiagnosticsOpen(false);
                    void persist(draft);
                  }}
                  className="rounded-xl border border-sun-500/40 bg-sun-500/15 px-3 py-1.5 text-xs font-semibold text-sun-300 hover:bg-sun-500/25 transition"
                >
                  Sauver en brouillon
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setWorkflow({ ...workflow, enabled: true });
                  setDiagnosticsOpen(false);
                  void persist({ ...workflow, enabled: true });
                }}
                disabled={!workflow.nodes.some((n) => n.type === 'trigger')}
                className="rounded-xl bg-lagoon-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-lagoon-700 transition disabled:opacity-50"
              >
                {diagnostics.length > 0 ? 'Publier quand même →' : 'Publier le scénario →'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SIMULATEUR TEST COMPACT ─────────────────────────────────────────── */}
      {simulatorOpen && (
        <div className="fixed inset-x-3 top-14 z-50 flex max-h-[78vh] flex-col space-y-2 rounded-2xl border border-white/15 bg-ink-900/95 p-3 text-xs shadow-panel backdrop-blur-xl animate-slide-up sm:inset-x-auto sm:right-4 sm:w-80">
          <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
            <div className="flex items-center gap-1.5">
              <span className="flex h-5 w-5 items-center justify-center rounded-lg bg-aurora-600 text-white">
                <Icon name="test" className="h-3 w-3" />
              </span>
              <h3 className="text-xs font-semibold text-white">Test en Direct</h3>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={startSimulator}
                className="text-2xs text-aurora-400 hover:underline"
              >
                Relancer
              </button>
              <button
                type="button"
                onClick={() => {
                  setSimulatorOpen(false);
                  setActiveTestNodeId(null);
                  setActiveEdgeId(null);
                  setCurrentTestError(null);
                }}
                aria-label="Fermer le test"
                className="rounded-lg p-0.5 text-white/40 hover:text-white"
              >
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-white/10 bg-ink-800/70 p-1.5 text-2xs flex items-center justify-between">
            <span className="text-white/60 font-semibold">Mode :</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setSimHoursMode('open');
                  setTimeout(startSimulator, 50);
                }}
                className={cn(
                  'rounded-lg px-1.5 py-0.5 text-2xs font-semibold transition',
                  simHoursMode === 'open'
                    ? 'bg-lagoon-500 text-ink-950'
                    : 'bg-ink-700 text-white/60 hover:text-white'
                )}
              >
                Jour
              </button>
              <button
                type="button"
                onClick={() => {
                  setSimHoursMode('closed');
                  setTimeout(startSimulator, 50);
                }}
                className={cn(
                  'rounded-lg px-1.5 py-0.5 text-2xs font-semibold transition',
                  simHoursMode === 'closed'
                    ? 'bg-coral-500 text-white'
                    : 'bg-ink-700 text-white/60 hover:text-white'
                )}
              >
                Nuit
              </button>
            </div>
          </div>

          {currentTestError && (
            <div className="rounded-lg border border-coral-500/50 bg-coral-500/20 p-2 text-2xs text-coral-300 flex items-start gap-1.5">
              <Icon name="alert" className="h-3.5 w-3.5 shrink-0" />
              <span>{currentTestError.message}</span>
            </div>
          )}

          <div className="flex-1 overflow-y-auto space-y-2 p-0.5 text-2xs">
            {simHistory.map((item, idx) => (
              <div key={idx} className={cn('flex flex-col gap-0.5', item.sender === 'visitor' ? 'items-end' : 'items-start')}>
                <div
                  className={cn(
                    'rounded-xl px-2.5 py-1.5 max-w-[90%] leading-relaxed',
                    item.sender === 'visitor'
                      ? 'bg-aurora-600 text-white font-medium'
                      : item.isError
                        ? 'bg-coral-600/25 border border-coral-500 text-coral-300'
                        : 'bg-ink-800 text-white/90 border border-white/10'
                  )}
                >
                  <p className="whitespace-pre-wrap">{item.text}</p>
                </div>

                {item.options && item.options.length > 0 && (
                  <div className="flex flex-col gap-1 w-full pt-0.5">
                    {item.options.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSimChoice(opt)}
                        className="w-full rounded-lg border border-aurora-500/30 bg-aurora-500/10 py-1.5 px-2.5 text-2xs font-medium text-aurora-300 hover:bg-aurora-500/25 transition text-left flex items-center justify-between"
                      >
                        <span>{opt.label}</span>
                        <Icon name="arrow-right" className="h-3 w-3 text-aurora-400" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
