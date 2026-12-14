import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { fetchAll } from '@/lib/supabase/fetch-all';
import {
  agentPerformance,
  aggregateBreakdownByKey,
  averageDuration,
  calendarWindows,
  compare,
  dailySeries,
  firstResponseDurations,
  resolutionDurations,
  summarizeBotVotes,
  summarizeCsat,
  summarizeWorkflowExecutions,
  unansweredEscalations,
  withoutHumanCount,
  type AgentMsgRow,
  type ConvRow,
  type ScopedMetricItem,
  type Window,
  type WorkflowExecRow
} from '@/lib/support-metrics';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const ALLOWED_DAYS = [7, 30, 90] as const;
const BOT_ACTIVE_HOURS = 24;

type ScopedConvRow = ConvRow & { brand_id: string; bot_id: string };

/**
 * GET /api/admin/stats/cockpit?days=7|30|90&brandId=&botId=
 * Indicateurs de la Vue d'ensemble à 3 niveaux (Global / Marque / Bot).
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const db = supabaseAdmin();

    const { searchParams } = new URL(req.url);
    const daysParam = Number(searchParams.get('days'));
    const days = (ALLOWED_DAYS as readonly number[]).includes(daysParam) ? daysParam : 30;
    const rawBrandId = searchParams.get('brandId');
    const rawBotId = searchParams.get('botId');
    const filterBot = rawBotId && isUuid(rawBotId) ? rawBotId : null;
    const filterBrand = !filterBot && rawBrandId && isUuid(rawBrandId) ? rawBrandId : null;
    const level: 'global' | 'brand' | 'bot' = filterBot ? 'bot' : filterBrand ? 'brand' : 'global';

    const now = new Date();
    const { current, previous } = calendarWindows(days, now);
    const since = previous.from.toISOString();
    const convCols = 'id, brand_id, bot_id, created_at, escalated_at, resolved_at, assigned_agent_id, status';

    const applyScope = <T extends { eq: (col: string, val: string) => T }>(q: T): T => {
      if (filterBot) return q.eq('bot_id', filterBot);
      if (filterBrand) return q.eq('brand_id', filterBrand);
      return q;
    };

    const [created, resolved, escalated, allAgentMsgs, allFeedback, agents, waiting, assigned, botActive, execRows] =
      await Promise.all([
        fetchAll<ScopedConvRow>((a, b) =>
          applyScope(db.from('conversations').select(convCols).gte('created_at', since).order('id').range(a, b))
        ),
        fetchAll<ScopedConvRow>((a, b) =>
          applyScope(db.from('conversations').select(convCols).gte('resolved_at', since).order('id').range(a, b))
        ),
        fetchAll<ScopedConvRow>((a, b) =>
          applyScope(db.from('conversations').select(convCols).gte('escalated_at', since).order('id').range(a, b))
        ),
        fetchAll<AgentMsgRow>((a, b) =>
          db
            .from('messages')
            .select('id, conversation_id, agent_id, created_at')
            .eq('sender', 'agent')
            .eq('internal_note', false)
            .is('deleted_at', null)
            .gte('created_at', since)
            .order('id')
            .range(a, b)
        ),
        fetchAll<{ id: string; message_id: string; value: string; created_at: string }>((a, b) =>
          db
            .from('message_feedback')
            .select('id, message_id, value, created_at')
            .gte('created_at', since)
            .order('id')
            .range(a, b)
        ),
        db.from('agents').select('id, full_name, email').order('full_name'),
        applyScope(db.from('conversations').select('id', { count: 'exact', head: true }).eq('status', 'waiting')),
        applyScope(db.from('conversations').select('id', { count: 'exact', head: true }).eq('status', 'assigned')),
        applyScope(
          db
            .from('conversations')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'bot')
            .gte('updated_at', new Date(now.getTime() - BOT_ACTIVE_HOURS * 3600000).toISOString())
        ),
        fetchAll<WorkflowExecRow>((a, b) =>
          applyScope(
            db
              .from('workflow_executions')
              .select('id, workflow_id, workflow_name, workflow_kind, bot_id, brand_id, outcome, actions_count, executed_at')
              .gte('executed_at', since)
              .order('id')
              .range(a, b)
          )
        )
      ]);
    for (const r of [agents, waiting, assigned, botActive]) if (r.error) throw new Error(r.error.message);

    const convs = [...new Map([...created, ...resolved, ...escalated].map((c) => [c.id, c])).values()];
    const convIdSet = new Set(convs.map((c) => c.id));

    const agentMsgs =
      filterBot || filterBrand
        ? allAgentMsgs.filter((m) => convIdSet.has(m.conversation_id))
        : allAgentMsgs;

    let feedback = allFeedback;
    if (filterBot || filterBrand) {
      const msgIds = allFeedback.map((f) => f.message_id).filter(Boolean);
      const allowedMsgIds = new Set<string>();
      if (msgIds.length > 0) {
        const { data: fbMsgs } = await db
          .from('messages')
          .select('id, conversation_id')
          .in('id', msgIds.slice(0, 500));
        for (const m of fbMsgs ?? []) {
          if (convIdSet.has(m.conversation_id)) allowedMsgIds.add(m.id);
        }
      }
      feedback = allFeedback.filter((f) => allowedMsgIds.has(f.message_id));
    }

    const inPeriod = (iso: string, w: Window) => {
      const t = new Date(iso).getTime();
      return t >= w.from.getTime() && t < w.to.getTime();
    };
    const count = (field: 'created_at' | 'resolved_at' | 'escalated_at', w: Window) =>
      convs.filter((c) => c[field] && inPeriod(c[field] as string, w)).length;

    const frCurrent = firstResponseDurations(convs, agentMsgs, current);
    const frPrevious = firstResponseDurations(convs, agentMsgs, previous);
    const fbCurrent = feedback.filter((f) => inPeriod(f.created_at, current)).map((f) => f.value);
    const fbPrevious = feedback.filter((f) => inPeriod(f.created_at, previous)).map((f) => f.value);

    const wfCurrent = summarizeWorkflowExecutions(execRows, current);
    const wfPrevious = summarizeWorkflowExecutions(execRows, previous);

    // Ventilation par marque / bot sur la période courante
    let breakdown: Array<{
      id: string;
      kind: 'brand' | 'bot';
      name: string;
      color?: string;
      conversations: number;
      resolved: number;
      escalated: number;
      resolutionRate: number | null;
      workflowTriggers: number;
    }> = [];

    if (level === 'global' || level === 'brand') {
      const [{ data: brandsList }, { data: botsList }] = await Promise.all([
        db.from('brands').select('id, name, primary_color').neq('status', 'archived').order('created_at'),
        db.from('bots').select('id, brand_id, name, display_name, accent_color').neq('status', 'archived').order('created_at')
      ]);

      const currentConvs = convs.filter((c) => inPeriod(c.created_at, current));
      const wfByKey = new Map<string, number>();
      for (const ex of execRows) {
        if (!inPeriod(ex.executed_at, current)) continue;
        const k = level === 'global' ? ex.brand_id : ex.bot_id;
        wfByKey.set(k, (wfByKey.get(k) ?? 0) + 1);
      }

      const items: ScopedMetricItem[] = currentConvs.map((c) => ({
        id: c.id,
        brandId: c.brand_id,
        botId: c.bot_id,
        escalatedAt: c.escalated_at,
        resolvedAt: c.resolved_at,
        messagesCount: 0,
        workflowTriggers: 0
      }));

      if (level === 'global') {
        const agg = new Map(aggregateBreakdownByKey(items, (x) => x.brandId).map((r) => [r.key, r]));
        breakdown = (brandsList ?? []).map((b) => {
          const r = agg.get(b.id);
          return {
            id: b.id,
            kind: 'brand' as const,
            name: b.name,
            color: b.primary_color || '#0B7A6E',
            conversations: r?.conversations ?? 0,
            resolved: r?.resolved ?? 0,
            escalated: r?.escalated ?? 0,
            resolutionRate: r?.resolutionRate ?? null,
            workflowTriggers: wfByKey.get(b.id) ?? 0
          };
        });
      } else if (filterBrand) {
        const agg = new Map(aggregateBreakdownByKey(items, (x) => x.botId).map((r) => [r.key, r]));
        breakdown = (botsList ?? [])
          .filter((bt) => bt.brand_id === filterBrand)
          .map((bt) => {
            const r = agg.get(bt.id);
            return {
              id: bt.id,
              kind: 'bot' as const,
              name: bt.display_name || bt.name,
              color: bt.accent_color || '#0B7A6E',
              conversations: r?.conversations ?? 0,
              resolved: r?.resolved ?? 0,
              escalated: r?.escalated ?? 0,
              resolutionRate: r?.resolutionRate ?? null,
              workflowTriggers: wfByKey.get(bt.id) ?? 0
            };
          });
      }
    }

    return NextResponse.json({
      level,
      scope: { brandId: filterBrand, botId: filterBot },
      range: { days, from: current.from.toISOString(), to: now.toISOString() },
      now: {
        waiting: waiting.count ?? 0,
        assigned: assigned.count ?? 0,
        botActive: botActive.count ?? 0,
        botActiveHours: BOT_ACTIVE_HOURS
      },
      volumes: {
        incoming: compare(count('created_at', current), count('created_at', previous)),
        resolved: compare(count('resolved_at', current), count('resolved_at', previous)),
        escalated: compare(count('escalated_at', current), count('escalated_at', previous)),
        workflows: compare(wfCurrent.total, wfPrevious.total)
      },
      delays: {
        firstResponse: {
          current: averageDuration(frCurrent),
          previous: averageDuration(frPrevious),
          unanswered: unansweredEscalations(convs, agentMsgs, current)
        },
        resolution: {
          current: averageDuration(resolutionDurations(convs, current)),
          previous: averageDuration(resolutionDurations(convs, previous))
        }
      },
      bot: {
        withoutHuman: withoutHumanCount(convs, agentMsgs, current),
        withoutHumanPrevious: withoutHumanCount(convs, agentMsgs, previous),
        votes: summarizeBotVotes(fbCurrent)
      },
      csat: { current: summarizeCsat(fbCurrent), previous: summarizeCsat(fbPrevious) },
      workflows: wfCurrent,
      agents: agentPerformance(agents.data ?? [], agentMsgs, convs, frCurrent, current),
      daily: dailySeries(convs, current),
      breakdown
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/stats/cockpit]', err);
    return NextResponse.json({ error: 'Impossible de calculer les indicateurs.' }, { status: 500 });
  }
}
