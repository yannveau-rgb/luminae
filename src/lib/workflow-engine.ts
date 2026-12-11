/** Moteur d'évaluation et d'exécution des workflows intelligents Luminae (cloisonné par bot). */

import { supabaseAdmin } from '@/lib/supabase/admin';
import type { WorkflowRule } from './workflow-types';
import { type VisualWorkflow, type FlowNode, conditionEdge } from './visual-workflow';
import { classifyConversationIntent } from './intent-classifier';
import { teamAvailability } from './business-hours';
import { safeFetch } from './ssrf';

export type DiagnosticTriggerKind = 'speed_test' | 'media_test' | 'technical_diagnostic';

interface WorkflowContext {
  conversationId: string;
  botId: string;
  brandId: string;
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
  diagnosticsToTrigger: DiagnosticTriggerKind[];
  assignedAgentId?: string | null;
  resolved?: boolean;
}

interface ScopedWorkflowRow {
  id: string;
  kind: 'linear' | 'visual';
  name: string;
  description: string;
  enabled: boolean;
  scope: 'global' | 'scoped';
  definition: Record<string, unknown>;
}

/**
 * Charge uniquement les workflows actifs autorisés pour ce bot :
 * - `scope = 'global'` (disponibles pour tous les bots), ou
 * - explicitement associés à `botId` dans `public.workflow_bots`.
 */
export async function getActiveWorkflowsForBot(botId: string): Promise<ScopedWorkflowRow[]> {
  if (!botId) return [];
  const db = supabaseAdmin();
  const [{ data: globalWfs }, { data: links }] = await Promise.all([
    db
      .from('workflows')
      .select('id, kind, name, description, enabled, scope, definition')
      .eq('enabled', true)
      .eq('scope', 'global'),
    db.from('workflow_bots').select('workflow_id').eq('bot_id', botId)
  ]);

  const linkedIds = (links ?? []).map((l) => l.workflow_id);
  let scopedWfs: any[] = [];
  if (linkedIds.length > 0) {
    const { data } = await db
      .from('workflows')
      .select('id, kind, name, description, enabled, scope, definition')
      .eq('enabled', true)
      .in('id', linkedIds);
    scopedWfs = data ?? [];
  }

  const byId = new Map<string, ScopedWorkflowRow>();
  for (const row of [...(globalWfs ?? []), ...scopedWfs]) {
    byId.set(row.id, row as unknown as ScopedWorkflowRow);
  }
  return Array.from(byId.values());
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
): number {
  const visited = new Set<string>();
  let currentId: string | null | undefined = startNodeId;
  let steps = 0;
  let actionsCount = 0;

  while (currentId && steps < 12 && !visited.has(currentId)) {
    visited.add(currentId);
    steps++;
    const node: FlowNode | undefined = vwf.nodes.find((n) => n.id === currentId);
    if (!node) break;

    if (node.type === 'message' && node.data.message) {
      result.botReplies.push(node.data.message);
      actionsCount++;
    } else if (node.type === 'buttons') {
      const opts = (node.data.options ?? []).map((o) => `• ${o.label}`).join('\n');
      const prompt = [node.data.question, opts].filter(Boolean).join('\n');
      if (prompt) {
        result.botReplies.push(prompt);
        actionsCount++;
      }
      break;
    } else if (node.type === 'action') {
      const actType = node.data.actionType;
      const payload = node.data.actionPayload ?? '';
      if (actType === 'add_tag' && payload) {
        result.tags.push(payload);
        actionsCount++;
      } else if (actType === 'add_internal_note' && payload) {
        result.internalNotes.push(payload);
        actionsCount++;
      } else if (actType === 'assign_agent') {
        result.assignedAgentId = payload || '__auto__';
        actionsCount++;
      } else if (actType === 'suggest_call') {
        result.suggestCall = true;
        actionsCount++;
      } else if (actType === 'send_webhook' && payload) {
        webhookUrls.push(payload);
        actionsCount++;
      } else if (actType === 'resolve_conversation') {
        result.resolved = true;
        actionsCount++;
      } else if (actType === 'trigger_speed_test') {
        if (!result.diagnosticsToTrigger.includes('speed_test')) {
          result.diagnosticsToTrigger.push('speed_test');
        }
        if (payload.trim()) result.botReplies.push(payload.trim());
        actionsCount++;
      } else if (actType === 'trigger_media_test') {
        if (!result.diagnosticsToTrigger.includes('media_test')) {
          result.diagnosticsToTrigger.push('media_test');
        }
        if (payload.trim()) result.botReplies.push(payload.trim());
        actionsCount++;
      } else if (actType === 'trigger_technical_diagnostic') {
        if (!result.diagnosticsToTrigger.includes('technical_diagnostic')) {
          result.diagnosticsToTrigger.push('technical_diagnostic');
        }
        if (payload.trim()) result.botReplies.push(payload.trim());
        actionsCount++;
      }
    } else if (node.type === 'condition') {
      let condPass = true;
      if (node.data.conditionType === 'business_hours') {
        condPass = !isOffline;
      } else if (node.data.conditionType === 'page_url' && node.data.conditionValue) {
        condPass = sourceUrl.includes(node.data.conditionValue.toLowerCase());
      }
      const edge = conditionEdge(vwf.edges, node.id, condPass);
      currentId = edge?.target ?? null;
      continue;
    } else if (node.type === 'end') {
      break;
    }

    const nextEdge = vwf.edges.find((e) => e.source === node.id);
    currentId = nextEdge?.target ?? null;
  }

  return actionsCount;
}

function determineOutcome(result: WorkflowExecutionResult, hadWebhooks: boolean): 'resolved' | 'escalated' | 'replied' | 'webhook' | 'tagged' {
  if (result.resolved) return 'resolved';
  if (result.assignedAgentId) return 'escalated';
  if (result.botReplies.length > 0 || result.diagnosticsToTrigger.length > 0) return 'replied';
  if (hadWebhooks) return 'webhook';
  return 'tagged';
}

/**
 * Évalue et exécute uniquement les workflows autorisés pour `ctx.botId`.
 */
export async function evaluateWorkflows(ctx: WorkflowContext): Promise<WorkflowExecutionResult> {
  const result: WorkflowExecutionResult = {
    matchedRules: [],
    botReplies: [],
    internalNotes: [],
    tags: [],
    suggestCall: false,
    diagnosticsToTrigger: []
  };

  if (!ctx.botId || !ctx.brandId) {
    return result;
  }

  const scopedRows = await getActiveWorkflowsForBot(ctx.botId);
  if (scopedRows.length === 0) return result;

  const visualRows = scopedRows.filter((r) => r.kind === 'visual');
  const linearRows = scopedRows.filter((r) => r.kind === 'linear');

  let isOffline = ctx.isOffline;
  if (isOffline === undefined) {
    try {
      const avail = await teamAvailability(ctx.brandId);
      isOffline = !avail.open || avail.availableAgents.length === 0;
    } catch {
      isOffline = false;
    }
  }

  const normMsg = (ctx.visitorMessage || '').toLowerCase().trim();
  const normUrl = (ctx.sourceUrl || '').toLowerCase();
  const detectedIntent = classifyConversationIntent(ctx.visitorMessage, ctx.sourceUrl);
  const webhookUrls: string[] = [];
  const nowIso = new Date().toISOString();
  const db = supabaseAdmin();
  const executionsToLog: Array<{
    workflowId: string;
    name: string;
    kind: 'linear' | 'visual';
    triggerType: string | null;
    outcome: 'resolved' | 'escalated' | 'replied' | 'webhook' | 'tagged';
    actionsCount: number;
  }> = [];

  // 1) Évaluation des workflows visuels (Studio FlowCanvas) du périmètre du bot
  let matchedVisual = false;

  for (const row of visualRows) {
    const vwf = row.definition as unknown as VisualWorkflow;
    if (!vwf || !Array.isArray(vwf.nodes)) continue;

    for (const node of vwf.nodes) {
      if (node.type === 'buttons' && Array.isArray(node.data?.options)) {
        const matchedOpt = node.data.options.find(
          (opt) => opt.targetNodeId && opt.label.toLowerCase().trim() === normMsg
        );
        if (matchedOpt?.targetNodeId) {
          const prevWebhooks = webhookUrls.length;
          const actionsCount = traverseVisualFlow(
            vwf,
            matchedOpt.targetNodeId,
            Boolean(isOffline),
            normUrl,
            result,
            webhookUrls
          );
          executionsToLog.push({
            workflowId: row.id,
            name: row.name,
            kind: 'visual',
            triggerType: 'button_click',
            outcome: determineOutcome(result, webhookUrls.length > prevWebhooks),
            actionsCount
          });
          matchedVisual = true;
          break;
        }
      }
    }
    if (matchedVisual) break;
  }

  if (!matchedVisual) {
    for (const row of visualRows) {
      const vwf = row.definition as unknown as VisualWorkflow;
      if (!vwf || !Array.isArray(vwf.nodes) || !Array.isArray(vwf.edges)) continue;
      const triggerNode = vwf.nodes.find((n) => n.type === 'trigger');
      if (!triggerNode) continue;
      const tType = triggerNode.data.triggerType;
      const tVal = (triggerNode.data.triggerValue || '').toLowerCase().trim();
      const kws = triggerNode.data.keywords ?? [];

      let trigMatch = false;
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
          const prevWebhooks = webhookUrls.length;
          const actionsCount = traverseVisualFlow(
            vwf,
            firstEdge.target,
            Boolean(isOffline),
            normUrl,
            result,
            webhookUrls
          );
          executionsToLog.push({
            workflowId: row.id,
            name: row.name,
            kind: 'visual',
            triggerType: tType ?? null,
            outcome: determineOutcome(result, webhookUrls.length > prevWebhooks),
            actionsCount
          });
          matchedVisual = true;
          break;
        }
      }
    }
  }

  // 2) Évaluation des règles linéaires rapides du périmètre du bot
  for (const row of linearRows) {
    const wf = row.definition as unknown as WorkflowRule;
    if (!wf || !Array.isArray(wf.actions)) continue;

    let matched = false;
    if (wf.trigger === 'message_received') {
      matched = true;
    } else if (wf.trigger === 'intent_detected') {
      if (wf.trigger_value && detectedIntent.id === wf.trigger_value) {
        matched = true;
      }
    } else if (wf.trigger === 'after_hours') {
      if (isOffline) matched = true;
    } else if (wf.trigger === 'page_visited') {
      if (wf.trigger_value && normUrl.includes(wf.trigger_value.toLowerCase().trim())) {
        matched = true;
      }
    }

    if (matched && wf.conditions) {
      if (wf.conditions.keywords && wf.conditions.keywords.length > 0) {
        const hasKw = wf.conditions.keywords.some((kw) => normMsg.includes(kw.toLowerCase().trim()));
        if (!hasKw && wf.trigger !== 'intent_detected') matched = false;
      }
      if (matched && wf.conditions.url_contains) {
        if (!normUrl.includes(wf.conditions.url_contains.toLowerCase().trim())) matched = false;
      }
      if (matched && wf.conditions.is_offline !== undefined) {
        if (wf.conditions.is_offline !== isOffline) matched = false;
      }
    }

    if (matched) {
      result.matchedRules.push({ ...wf, id: row.id, name: row.name });
      const prevWebhooks = webhookUrls.length;
      let actionsCount = 0;

      for (const act of wf.actions) {
        if (act.type === 'send_message' && act.payload && !matchedVisual) {
          result.botReplies.push(act.payload);
          actionsCount++;
        } else if (act.type === 'add_internal_note' && act.payload) {
          result.internalNotes.push(act.payload);
          actionsCount++;
        } else if (act.type === 'add_tag' && act.payload) {
          result.tags.push(act.payload);
          actionsCount++;
        } else if (act.type === 'suggest_call') {
          result.suggestCall = true;
          actionsCount++;
        } else if (act.type === 'assign_agent' && act.payload) {
          result.assignedAgentId = act.payload;
          actionsCount++;
        } else if (act.type === 'send_webhook' && act.payload) {
          webhookUrls.push(act.payload);
          actionsCount++;
        } else if (act.type === 'trigger_speed_test') {
          if (!result.diagnosticsToTrigger.includes('speed_test')) {
            result.diagnosticsToTrigger.push('speed_test');
          }
          if (act.payload?.trim() && !matchedVisual) {
            result.botReplies.push(act.payload.trim());
          }
          actionsCount++;
        } else if (act.type === 'trigger_media_test') {
          if (!result.diagnosticsToTrigger.includes('media_test')) {
            result.diagnosticsToTrigger.push('media_test');
          }
          if (act.payload?.trim() && !matchedVisual) {
            result.botReplies.push(act.payload.trim());
          }
          actionsCount++;
        } else if (act.type === 'trigger_technical_diagnostic') {
          if (!result.diagnosticsToTrigger.includes('technical_diagnostic')) {
            result.diagnosticsToTrigger.push('technical_diagnostic');
          }
          if (act.payload?.trim() && !matchedVisual) {
            result.botReplies.push(act.payload.trim());
          }
          actionsCount++;
        }
      }

      executionsToLog.push({
        workflowId: row.id,
        name: row.name,
        kind: 'linear',
        triggerType: wf.trigger,
        outcome: determineOutcome(result, webhookUrls.length > prevWebhooks),
        actionsCount
      });
    }
  }

  // Enregistrement atomique de chaque exécution (journalisation + compteur) sans race condition
  for (const exec of executionsToLog) {
    await db
      .rpc('record_workflow_execution', {
        p_workflow_id: exec.workflowId,
        p_workflow_name: exec.name,
        p_workflow_kind: exec.kind,
        p_bot_id: ctx.botId,
        p_brand_id: ctx.brandId,
        p_conversation_id: ctx.conversationId,
        p_trigger_type: exec.triggerType,
        p_outcome: exec.outcome,
        p_actions_count: exec.actionsCount
      })
      .then(() => {}, (err) => console.warn('[workflow-engine] log execution:', err));
  }

  // Exécuter les webhooks d'action via safeFetch (anti-SSRF)
  for (const url of webhookUrls) {
    safeFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'workflow.action',
        conversationId: ctx.conversationId,
        botId: ctx.botId,
        brandId: ctx.brandId,
        visitorMessage: ctx.visitorMessage,
        sourceUrl: ctx.sourceUrl,
        timestamp: nowIso
      }),
      timeoutMs: 5000
    }).catch(() => {});
  }

  return result;
}
