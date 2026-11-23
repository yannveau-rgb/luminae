/** Moteur d'évaluation et d'exécution des workflows intelligents Luminae. */

import { supabaseAdmin } from '@/lib/supabase/admin';
import { type WorkflowRule, WORKFLOW_TEMPLATES } from './workflow-types';
import { type VisualWorkflow, type FlowNode } from './visual-workflow';
import { classifyConversationIntent } from './intent-classifier';
import { teamAvailability } from './business-hours';
import { safeFetch } from './ssrf';
import type { Json } from './supabase/database.types';

interface WorkflowContext {
  conversationId: string;
  visitorMessage: string;
  sourceUrl?: string | null;
  isOffline?: boolean;
}

interface WorkflowExecutionResult {
  matchedRules: WorkflowRule[];
  botReplies: string[];
  internalNotes: string[];
  tags: string[];
  suggestCall: boolean;
  assignedAgentId?: string | null;
  resolved?: boolean;
}

/**
 * Charge les règles de workflow depuis bot_settings ou utilise les modèles par défaut.
 */
export async function getActiveWorkflows(): Promise<WorkflowRule[]> {
  try {
    const db = supabaseAdmin();
    const { data: row } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
    const store = (row?.suggestions && typeof row.suggestions === 'object' && !Array.isArray(row.suggestions))
      ? (row.suggestions as Record<string, unknown>)
      : {};

    if (Array.isArray(store.workflows) && store.workflows.length > 0) {
      return store.workflows as WorkflowRule[];
    }
  } catch (err) {
    console.warn('[workflow-engine] Impossible de charger les workflows:', err);
  }
  return WORKFLOW_TEMPLATES;
}

/**
 * Évalue un arbre de workflow visuel (FlowCanvas) à partir d'un nœud donné,
 * jusqu'au prochain nœud interactif (`buttons`) ou de fin (`end`).
 */
function traverseVisualFlow(
  vwf: VisualWorkflow,
  startNodeId: string,
  isOffline: boolean,
  sourceUrl: string,
  result: WorkflowExecutionResult,
  webhookUrls: string[]
) {
  const visited = new Set<string>();
  let currentId: string | null | undefined = startNodeId;
  let steps = 0;

  while (currentId && steps < 12 && !visited.has(currentId)) {
    visited.add(currentId);
    steps++;
    const node: FlowNode | undefined = vwf.nodes.find((n) => n.id === currentId);
    if (!node) break;

    if (node.type === 'message' && node.data.message) {
      result.botReplies.push(node.data.message);
    } else if (node.type === 'buttons') {
      const opts = (node.data.options ?? []).map((o) => `• ${o.label}`).join('\n');
      const prompt = [node.data.question, opts].filter(Boolean).join('\n');
      if (prompt) result.botReplies.push(prompt);
      // On s'arrête sur le nœud de choix en attendant la réponse du visiteur
      break;
    } else if (node.type === 'action') {
      const actType = node.data.actionType;
      const payload = node.data.actionPayload ?? '';
      if (actType === 'add_tag' && payload) {
        result.tags.push(payload);
      } else if (actType === 'add_internal_note' && payload) {
        result.internalNotes.push(payload);
      } else if (actType === 'assign_agent') {
        result.assignedAgentId = payload || '__auto__';
      } else if (actType === 'suggest_call') {
        result.suggestCall = true;
      } else if (actType === 'send_webhook' && payload) {
        webhookUrls.push(payload);
      } else if (actType === 'resolve_conversation') {
        result.resolved = true;
      }
    } else if (node.type === 'condition') {
      let condPass = true;
      if (node.data.conditionType === 'business_hours') {
        condPass = !isOffline;
      } else if (node.data.conditionType === 'page_url' && node.data.conditionValue) {
        condPass = sourceUrl.includes(node.data.conditionValue.toLowerCase());
      }
      const handle = condPass ? 'true' : 'false';
      const edge = vwf.edges.find((e) => e.source === node.id && e.sourceHandle === handle)
        ?? vwf.edges.find((e) => e.source === node.id);
      currentId = edge?.target ?? null;
      continue;
    } else if (node.type === 'end') {
      break;
    }

    const nextEdge = vwf.edges.find((e) => e.source === node.id);
    currentId = nextEdge?.target ?? null;
  }
}

/**
 * Évalue et exécute les workflows correspondants au contexte d'un message visiteur.
 */
export async function evaluateWorkflows(ctx: WorkflowContext): Promise<WorkflowExecutionResult> {
  const result: WorkflowExecutionResult = {
    matchedRules: [],
    botReplies: [],
    internalNotes: [],
    tags: [],
    suggestCall: false
  };

  const db = supabaseAdmin();
  const { data: row } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
  const store = (row?.suggestions && typeof row.suggestions === 'object' && !Array.isArray(row.suggestions))
    ? { ...(row.suggestions as Record<string, unknown>) }
    : {};

  // Ne pas injecter automatiquement les templates de démonstration au runtime :
  // seuls les workflows explicitement enregistrés et activés par l'admin s'exécutent.
  const workflows: WorkflowRule[] = Array.isArray(store.workflows)
    ? (store.workflows as WorkflowRule[])
    : [];
  const visualWorkflows: VisualWorkflow[] = Array.isArray(store.visualWorkflows)
    ? (store.visualWorkflows as VisualWorkflow[])
    : [];

  let isOffline = ctx.isOffline;
  if (isOffline === undefined) {
    try {
      const avail = await teamAvailability();
      isOffline = !avail.open || avail.availableAgents.length === 0;
    } catch {
      isOffline = false;
    }
  }

  const normMsg = (ctx.visitorMessage || '').toLowerCase().trim();
  const normUrl = (ctx.sourceUrl || '').toLowerCase();
  const detectedIntent = classifyConversationIntent(ctx.visitorMessage, ctx.sourceUrl);
  const webhookUrls: string[] = [];
  let storeUpdated = false;
  const nowIso = new Date().toISOString();

  // 1) Évaluation des workflows visuels (Studio FlowCanvas) :
  //    a) Vérifier si le message correspond au clic d'un bouton de choix d'un workflow visuel actif
  //    b) Sinon vérifier le nœud trigger d'entrée
  const enabledVisual = visualWorkflows.filter((vwf) => vwf.enabled);
  let matchedVisual = false;

  for (const vwf of enabledVisual) {
    // a) Clic sur une option de nœud 'buttons'
    for (const node of vwf.nodes) {
      if (node.type === 'buttons' && Array.isArray(node.data.options)) {
        const matchedOpt = node.data.options.find(
          (opt) => opt.targetNodeId && opt.label.toLowerCase().trim() === normMsg
        );
        if (matchedOpt?.targetNodeId) {
          traverseVisualFlow(vwf, matchedOpt.targetNodeId, Boolean(isOffline), normUrl, result, webhookUrls);
          vwf.execution_count = (vwf.execution_count || 0) + 1;
          vwf.last_executed_at = nowIso;
          storeUpdated = true;
          matchedVisual = true;
          break;
        }
      }
    }
    if (matchedVisual) break;
  }

  if (!matchedVisual) {
    for (const vwf of enabledVisual) {
      const triggerNode = vwf.nodes.find((n) => n.type === 'trigger');
      if (!triggerNode) continue;
      const tType = triggerNode.data.triggerType;
      const tVal = (triggerNode.data.triggerValue || '').toLowerCase().trim();
      const kws = triggerNode.data.keywords ?? [];

      let trigMatch = false;
      // `general_inquiry` est le repli par défaut de `classifyConversationIntent` :
      // ne jamais le déclencher sans correspondance explicite sur les mots-clés
      // (sinon un ancien workflow CSAT déjà enregistré en base capture toutes les questions).
      if (tType === 'intent_detected' && tVal && tVal !== 'general_inquiry' && detectedIntent.id === tVal) {
        trigMatch = true;
      } else if (tType === 'after_hours' && isOffline) {
        trigMatch = true;
      } else if (tType === 'page_visited' && tVal && normUrl.includes(tVal)) {
        trigMatch = true;
      } else if (tType === 'message_received') {
        trigMatch = true;
      }

      if (kws.length > 0) {
        const hasKw = kws.some((kw) => normMsg.includes(kw.toLowerCase().trim()));
        if (hasKw) trigMatch = true;
        else if (tType === 'message_received' || tVal === 'general_inquiry') trigMatch = false;
      }

      if (trigMatch) {
        const firstEdge = vwf.edges.find((e) => e.source === triggerNode.id);
        if (firstEdge?.target) {
          traverseVisualFlow(vwf, firstEdge.target, Boolean(isOffline), normUrl, result, webhookUrls);
          vwf.execution_count = (vwf.execution_count || 0) + 1;
          vwf.last_executed_at = nowIso;
          storeUpdated = true;
          matchedVisual = true;
          break;
        }
      }
    }
  }

  // 2) Évaluation des règles linéaires rapides
  const enabledWorkflows = workflows.filter((w) => w.enabled);
  for (const wf of enabledWorkflows) {
    let matched = false;

    if (wf.trigger === 'message_received') {
      matched = true;
    } else if (wf.trigger === 'intent_detected') {
      if (wf.trigger_value && detectedIntent.id === wf.trigger_value) {
        matched = true;
      }
    } else if (wf.trigger === 'after_hours') {
      if (isOffline) {
        matched = true;
      }
    } else if (wf.trigger === 'page_visited') {
      if (wf.trigger_value && normUrl.includes(wf.trigger_value.toLowerCase().trim())) {
        matched = true;
      }
    }

    if (matched && wf.conditions) {
      if (wf.conditions.keywords && wf.conditions.keywords.length > 0) {
        const hasKw = wf.conditions.keywords.some((kw) => normMsg.includes(kw.toLowerCase().trim()));
        if (!hasKw && wf.trigger !== 'intent_detected') {
          matched = false;
        }
      }

      if (matched && wf.conditions.url_contains) {
        if (!normUrl.includes(wf.conditions.url_contains.toLowerCase().trim())) {
          matched = false;
        }
      }

      if (matched && wf.conditions.is_offline !== undefined) {
        if (wf.conditions.is_offline !== isOffline) {
          matched = false;
        }
      }
    }

    if (matched) {
      result.matchedRules.push(wf);
      wf.execution_count = (wf.execution_count || 0) + 1;
      wf.last_executed_at = nowIso;
      storeUpdated = true;

      for (const act of wf.actions) {
        if (act.type === 'send_message' && act.payload && !matchedVisual) {
          result.botReplies.push(act.payload);
        } else if (act.type === 'add_internal_note' && act.payload) {
          result.internalNotes.push(act.payload);
        } else if (act.type === 'add_tag' && act.payload) {
          result.tags.push(act.payload);
        } else if (act.type === 'suggest_call') {
          result.suggestCall = true;
        } else if (act.type === 'assign_agent' && act.payload) {
          result.assignedAgentId = act.payload;
        } else if (act.type === 'send_webhook' && act.payload) {
          webhookUrls.push(act.payload);
        }
      }
    }
  }

  // Persister les compteurs d'exécution mis à jour sans bloquer en cas d'erreur
  if (storeUpdated) {
    store.workflows = workflows;
    store.visualWorkflows = visualWorkflows;
    await db
      .from('bot_settings')
      .update({ suggestions: store as unknown as Json })
      .eq('id', 1)
      .then(() => {}, () => {});
  }

  // Exécuter les webhooks d'action via safeFetch (anti-SSRF)
  for (const url of webhookUrls) {
    safeFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'workflow.action',
        conversationId: ctx.conversationId,
        visitorMessage: ctx.visitorMessage,
        sourceUrl: ctx.sourceUrl,
        timestamp: nowIso
      }),
      timeoutMs: 5000
    }).catch(() => {});
  }

  return result;
}

