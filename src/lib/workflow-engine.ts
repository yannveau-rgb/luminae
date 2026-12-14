/** Moteur d'évaluation et d'exécution des workflows intelligents Luminae (cloisonné par bot). */

import { supabaseAdmin } from '@/lib/supabase/admin';
import type { WorkflowRule } from './workflow-types';
import { type VisualWorkflow, type FlowNode, conditionEdge } from './visual-workflow';
import { classifyConversationIntent } from './intent-classifier';
import { teamAvailability } from './business-hours';
import { safeFetch } from './ssrf';
import { interpolateProfileText } from './profiles';
import { isEntityVisibleInRuntime } from './revisions-pure';
import { canChainWorkflow, resolveChainedWorkflow } from './workflow-chaining-pure';

export type DiagnosticTriggerKind = 'speed_test' | 'media_test' | 'technical_diagnostic';

export interface WorkflowContext {
  conversationId: string;
  botId: string;
  brandId: string;
  visitorMessage: string;
  sourceUrl?: string | null;
  isOffline?: boolean;
  visitorName?: string | null;
  metadata?: Record<string, unknown> | null;
  deviceContext?: {
    os?: string | null;
    browser?: string | null;
    device?: string | null;
    pageUrl?: string | null;
    language?: string | null;
  } | null;
}

export interface WorkflowExecutionResult {
  matchedRules: WorkflowRule[];
  botReplies: string[];
  internalNotes: string[];
  tags: string[];
  suggestCall: boolean;
  diagnosticsToTrigger: DiagnosticTriggerKind[];
  assignedAgentId?: string | null;
  resolved?: boolean;
  workflowId?: string;
  workflowName?: string;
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
      .select('id, kind, name, description, enabled, publish_status, scope, definition')
      .eq('enabled', true)
      .eq('scope', 'global'),
    db.from('workflow_bots').select('workflow_id').eq('bot_id', botId)
  ]);

  const linkedIds = (links ?? []).map((l) => l.workflow_id);
  let scopedWfs: any[] = [];
  if (linkedIds.length > 0) {
    const { data } = await db
      .from('workflows')
      .select('id, kind, name, description, enabled, publish_status, scope, definition')
      .eq('enabled', true)
      .in('id', linkedIds);
    scopedWfs = data ?? [];
  }

  const byId = new Map<string, ScopedWorkflowRow>();
  for (const row of [...(globalWfs ?? []), ...scopedWfs]) {
    if (!isEntityVisibleInRuntime((row as any).publish_status, false)) continue;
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
  webhookUrls: string[],
  render: (raw: string) => string,
  chainedTargets?: string[]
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
      const rendered = render(node.data.message);
      if (rendered) {
        result.botReplies.push(rendered);
        actionsCount++;
      }
    } else if (node.type === 'buttons') {
      const opts = (node.data.options ?? []).map((o) => `• ${o.label}`).join('\n');
      const question = node.data.question ? render(node.data.question) : '';
      const prompt = [question, opts].filter(Boolean).join('\n');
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
        const renderedNote = render(payload);
        if (renderedNote) {
          result.internalNotes.push(renderedNote);
          actionsCount++;
        }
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
        const renderedReply = render(payload);
        if (renderedReply) result.botReplies.push(renderedReply);
        actionsCount++;
      } else if (actType === 'trigger_media_test') {
        if (!result.diagnosticsToTrigger.includes('media_test')) {
          result.diagnosticsToTrigger.push('media_test');
        }
        const renderedReply = render(payload);
        if (renderedReply) result.botReplies.push(renderedReply);
        actionsCount++;
      } else if (actType === 'trigger_technical_diagnostic') {
        if (!result.diagnosticsToTrigger.includes('technical_diagnostic')) {
          result.diagnosticsToTrigger.push('technical_diagnostic');
        }
        const renderedReply = render(payload);
        if (renderedReply) result.botReplies.push(renderedReply);
        actionsCount++;
      } else if (actType === 'launch_workflow' && payload.trim()) {
        if (chainedTargets) {
          chainedTargets.push(payload.trim());
        }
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

function executeChainedVisualTargets(
  targets: string[],
  visualRows: Array<{ id: string; name: string; definition: unknown }>,
  visitedIds: Set<string>,
  isOffline: boolean,
  normUrl: string,
  result: WorkflowExecutionResult,
  webhookUrls: string[],
  render: (raw: string) => string,
  executionsToLog: ExecutionLogEntry[] | null
): void {
  for (const targetRef of targets) {
    const targetRow = resolveChainedWorkflow(visualRows, targetRef);
    if (!targetRow || !canChainWorkflow(visitedIds, targetRow.id)) continue;

    const targetVwf = targetRow.definition as VisualWorkflow | null;
    if (!targetVwf || !Array.isArray(targetVwf.nodes) || !Array.isArray(targetVwf.edges)) continue;

    const triggerNode = targetVwf.nodes.find((n) => n.type === 'trigger');
    const firstEdge = triggerNode ? targetVwf.edges.find((e) => e.source === triggerNode.id) : null;
    if (!triggerNode || !firstEdge?.target) continue;

    const nextVisited = new Set(visitedIds);
    nextVisited.add(targetRow.id);

    const nestedTargets: string[] = [];
    const prevWebhooks = webhookUrls.length;
    const actionsCount = traverseVisualFlow(
      targetVwf,
      firstEdge.target,
      isOffline,
      normUrl,
      result,
      webhookUrls,
      render,
      nestedTargets
    );

    if (executionsToLog) {
      executionsToLog.push({
        workflowId: targetRow.id,
        name: targetRow.name,
        kind: 'visual',
        triggerType: 'chained_launch',
        outcome: determineOutcome(result, webhookUrls.length > prevWebhooks),
        actionsCount
      });
    }

    if (nestedTargets.length > 0) {
      executeChainedVisualTargets(
        nestedTargets,
        visualRows,
        nextVisited,
        isOffline,
        normUrl,
        result,
        webhookUrls,
        render,
        executionsToLog
      );
    }
  }
}

type ExecutionLogEntry = {
  workflowId: string;
  name: string;
  kind: 'linear' | 'visual';
  triggerType: string | null;
  outcome: 'resolved' | 'escalated' | 'replied' | 'webhook' | 'tagged';
  actionsCount: number;
};

async function resolveWorkflowOffline(ctx: WorkflowContext): Promise<boolean> {
  if (ctx.isOffline !== undefined) return Boolean(ctx.isOffline);
  try {
    const avail = await teamAvailability(ctx.brandId);
    return !avail.open || avail.availableAgents.length === 0;
  } catch {
    return false;
  }
}

function createTemplateRenderer(ctx: WorkflowContext): (raw: string) => string {
  return (raw: string) =>
    interpolateProfileText(raw, {
      name: ctx.visitorName,
      metadata: ctx.metadata,
      deviceContext: ctx.deviceContext ?? { pageUrl: ctx.sourceUrl }
    });
}

async function finalizeWorkflowExecutions(
  ctx: WorkflowContext,
  executionsToLog: ExecutionLogEntry[],
  webhookUrls: string[]
): Promise<void> {
  const db = supabaseAdmin();
  const nowIso = new Date().toISOString();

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
}

function emptyWorkflowResult(): WorkflowExecutionResult {
  return {
    matchedRules: [],
    botReplies: [],
    internalNotes: [],
    tags: [],
    suggestCall: false,
    diagnosticsToTrigger: []
  };
}

/**
 * Teste uniquement si le message visiteur correspond à un clic sur un bouton
 * d'un scénario visuel actif du bot.
 */
export async function evaluateVisualButtonReply(
  ctx: WorkflowContext
): Promise<{ matched: boolean; result: WorkflowExecutionResult }> {
  const result = emptyWorkflowResult();
  if (!ctx.botId || !ctx.brandId) return { matched: false, result };

  const scopedRows = await getActiveWorkflowsForBot(ctx.botId);
  const visualRows = scopedRows.filter((r) => r.kind === 'visual');
  if (visualRows.length === 0) return { matched: false, result };

  const normMsg = (ctx.visitorMessage || '').toLowerCase().trim();
  if (!normMsg) return { matched: false, result };

  const isOffline = await resolveWorkflowOffline(ctx);
  const normUrl = (ctx.sourceUrl || '').toLowerCase();
  const render = createTemplateRenderer(ctx);
  const webhookUrls: string[] = [];
  const executionsToLog: ExecutionLogEntry[] = [];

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
          const chainedTargets: string[] = [];
          const actionsCount = traverseVisualFlow(
            vwf,
            matchedOpt.targetNodeId,
            isOffline,
            normUrl,
            result,
            webhookUrls,
            render,
            chainedTargets
          );
          result.workflowId = row.id;
          result.workflowName = row.name;
          executionsToLog.push({
            workflowId: row.id,
            name: row.name,
            kind: 'visual',
            triggerType: 'button_click',
            outcome: determineOutcome(result, webhookUrls.length > prevWebhooks),
            actionsCount
          });
          if (chainedTargets.length > 0) {
            executeChainedVisualTargets(
              chainedTargets,
              visualRows,
              new Set([row.id]),
              isOffline,
              normUrl,
              result,
              webhookUrls,
              render,
              executionsToLog
            );
          }
          await finalizeWorkflowExecutions(ctx, executionsToLog, webhookUrls);
          return { matched: true, result };
        }
      }
    }
  }

  return { matched: false, result };
}

/**
 * Exécute explicitement un scénario visuel donné depuis son nœud `trigger` (utilisé par l'action `launch_workflow`).
 */
export async function executeVisualWorkflowById(
  workflowId: string,
  ctx: WorkflowContext
): Promise<WorkflowExecutionResult> {
  const result = emptyWorkflowResult();
  if (!workflowId || !ctx.botId || !ctx.brandId) return result;

  const scopedRows = await getActiveWorkflowsForBot(ctx.botId);
  const row = scopedRows.find((r) => r.id === workflowId && r.kind === 'visual');
  if (!row) return result;

  const vwf = row.definition as unknown as VisualWorkflow;
  if (!vwf || !Array.isArray(vwf.nodes) || !Array.isArray(vwf.edges)) return result;

  const triggerNode = vwf.nodes.find((n) => n.type === 'trigger');
  const firstEdge = triggerNode ? vwf.edges.find((e) => e.source === triggerNode.id) : null;
  if (!triggerNode || !firstEdge?.target) return result;

  const isOffline = await resolveWorkflowOffline(ctx);
  const normUrl = (ctx.sourceUrl || '').toLowerCase();
  const render = createTemplateRenderer(ctx);
  const webhookUrls: string[] = [];
  const executionsToLog: ExecutionLogEntry[] = [];
  const chainedTargets: string[] = [];

  const actionsCount = traverseVisualFlow(
    vwf,
    firstEdge.target,
    isOffline,
    normUrl,
    result,
    webhookUrls,
    render,
    chainedTargets
  );
  result.workflowId = row.id;
  result.workflowName = row.name;

  executionsToLog.push({
    workflowId: row.id,
    name: row.name,
    kind: 'visual',
    triggerType: 'rule_launch',
    outcome: determineOutcome(result, webhookUrls.length > 0),
    actionsCount
  });

  if (chainedTargets.length > 0) {
    const visualRows = scopedRows.filter((r) => r.kind === 'visual');
    executeChainedVisualTargets(
      chainedTargets,
      visualRows,
      new Set([row.id]),
      isOffline,
      normUrl,
      result,
      webhookUrls,
      render,
      executionsToLog
    );
  }

  await finalizeWorkflowExecutions(ctx, executionsToLog, webhookUrls);

  return result;
}

/**
 * Simule un scénario visuel en mémoire pour le banc de test (aucune écriture DB, aucun webhook).
 */
export function simulateVisualWorkflow(
  vwf: VisualWorkflow,
  params: {
    sourceUrl?: string | null;
    isOffline?: boolean;
    visitorName?: string | null;
    metadata?: Record<string, unknown> | null;
    deviceContext?: WorkflowContext['deviceContext'];
    allWorkflows?: Array<{ id: string; name: string; definition: VisualWorkflow }>;
  }
): WorkflowExecutionResult {
  const result = emptyWorkflowResult();
  if (!vwf || !Array.isArray(vwf.nodes) || !Array.isArray(vwf.edges)) return result;

  const triggerNode = vwf.nodes.find((n) => n.type === 'trigger');
  const firstEdge = triggerNode ? vwf.edges.find((e) => e.source === triggerNode.id) : null;
  if (!triggerNode || !firstEdge?.target) return result;

  const render = createTemplateRenderer({
    conversationId: 'test',
    botId: 'test',
    brandId: 'test',
    visitorMessage: '',
    sourceUrl: params.sourceUrl,
    isOffline: params.isOffline,
    visitorName: params.visitorName,
    metadata: params.metadata,
    deviceContext: params.deviceContext
  });
  const webhookUrls: string[] = [];
  const chainedTargets: string[] = [];
  const normUrl = (params.sourceUrl || '').toLowerCase();
  traverseVisualFlow(
    vwf,
    firstEdge.target,
    Boolean(params.isOffline),
    normUrl,
    result,
    webhookUrls,
    render,
    chainedTargets
  );
  if (chainedTargets.length > 0) {
    if (params.allWorkflows && params.allWorkflows.length > 0) {
      executeChainedVisualTargets(
        chainedTargets,
        params.allWorkflows,
        new Set([vwf.id || 'root']),
        Boolean(params.isOffline),
        normUrl,
        result,
        webhookUrls,
        render,
        null
      );
    } else {
      for (const target of chainedTargets) {
        result.internalNotes.push(`Enchaînement vers le parcours : ${target}`);
      }
    }
  }
  result.workflowId = vwf.id;
  result.workflowName = vwf.name;
  return result;
}

/**
 * Évalue et exécute uniquement les workflows autorisés pour `ctx.botId`.
 */
export async function evaluateWorkflows(ctx: WorkflowContext): Promise<WorkflowExecutionResult> {
  const result = emptyWorkflowResult();

  if (!ctx.botId || !ctx.brandId) {
    return result;
  }

  const scopedRows = await getActiveWorkflowsForBot(ctx.botId);
  if (scopedRows.length === 0) return result;

  const visualRows = scopedRows.filter((r) => r.kind === 'visual');
  const linearRows = scopedRows.filter((r) => r.kind === 'linear');

  const isOffline = await resolveWorkflowOffline(ctx);
  const normMsg = (ctx.visitorMessage || '').toLowerCase().trim();
  const normUrl = (ctx.sourceUrl || '').toLowerCase();
  const detectedIntent = classifyConversationIntent(ctx.visitorMessage, ctx.sourceUrl);
  const render = createTemplateRenderer(ctx);
  const webhookUrls: string[] = [];
  const executionsToLog: ExecutionLogEntry[] = [];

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
          const chainedTargets: string[] = [];
          const actionsCount = traverseVisualFlow(
            vwf,
            matchedOpt.targetNodeId,
            Boolean(isOffline),
            normUrl,
            result,
            webhookUrls,
            render,
            chainedTargets
          );
          executionsToLog.push({
            workflowId: row.id,
            name: row.name,
            kind: 'visual',
            triggerType: 'button_click',
            outcome: determineOutcome(result, webhookUrls.length > prevWebhooks),
            actionsCount
          });
          if (chainedTargets.length > 0) {
            executeChainedVisualTargets(
              chainedTargets,
              visualRows,
              new Set([row.id]),
              Boolean(isOffline),
              normUrl,
              result,
              webhookUrls,
              render,
              executionsToLog
            );
          }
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
          const chainedTargets: string[] = [];
          const actionsCount = traverseVisualFlow(
            vwf,
            firstEdge.target,
            Boolean(isOffline),
            normUrl,
            result,
            webhookUrls,
            render,
            chainedTargets
          );
          executionsToLog.push({
            workflowId: row.id,
            name: row.name,
            kind: 'visual',
            triggerType: tType ?? null,
            outcome: determineOutcome(result, webhookUrls.length > prevWebhooks),
            actionsCount
          });
          if (chainedTargets.length > 0) {
            executeChainedVisualTargets(
              chainedTargets,
              visualRows,
              new Set([row.id]),
              Boolean(isOffline),
              normUrl,
              result,
              webhookUrls,
              render,
              executionsToLog
            );
          }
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
          const renderedReply = render(act.payload);
          if (renderedReply) {
            result.botReplies.push(renderedReply);
            actionsCount++;
          }
        } else if (act.type === 'add_internal_note' && act.payload) {
          const renderedNote = render(act.payload);
          if (renderedNote) {
            result.internalNotes.push(renderedNote);
            actionsCount++;
          }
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
          const renderedReply = act.payload ? render(act.payload) : '';
          if (renderedReply && !matchedVisual) {
            result.botReplies.push(renderedReply);
          }
          actionsCount++;
        } else if (act.type === 'trigger_media_test') {
          if (!result.diagnosticsToTrigger.includes('media_test')) {
            result.diagnosticsToTrigger.push('media_test');
          }
          const renderedReply = act.payload ? render(act.payload) : '';
          if (renderedReply && !matchedVisual) {
            result.botReplies.push(renderedReply);
          }
          actionsCount++;
        } else if (act.type === 'trigger_technical_diagnostic') {
          if (!result.diagnosticsToTrigger.includes('technical_diagnostic')) {
            result.diagnosticsToTrigger.push('technical_diagnostic');
          }
          const renderedReply = act.payload ? render(act.payload) : '';
          if (renderedReply && !matchedVisual) {
            result.botReplies.push(renderedReply);
          }
          actionsCount++;
        } else if (act.type === 'launch_workflow' && act.payload?.trim()) {
          executeChainedVisualTargets(
            [act.payload.trim()],
            visualRows,
            new Set([row.id]),
            Boolean(isOffline),
            normUrl,
            result,
            webhookUrls,
            render,
            executionsToLog
          );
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

  await finalizeWorkflowExecutions(ctx, executionsToLog, webhookUrls);

  return result;
}
