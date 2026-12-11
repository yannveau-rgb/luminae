import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { classifyConversationIntent, INTENT_DEFINITIONS } from '@/lib/intent-classifier';
import { fetchAll } from '@/lib/supabase/fetch-all';
import {
  aggregateBreakdownByKey,
  calendarWindows,
  parisDay,
  summarizeWorkflowExecutions,
  type ScopedMetricItem,
  type WorkflowExecRow
} from '@/lib/support-metrics';
import { isUuid } from '@/lib/utils';

export const maxDuration = 30;

const ALLOWED_DAYS = [7, 30, 90, 365] as const;
const dayKey = (iso: string) => parisDay(iso);

/**
 * GET /api/admin/stats?days=7|30|90|365&brandId=&botId=
 * Statistiques à 3 niveaux (Vue globale / Par marque / Par bot) :
 * volumes, messages (visiteur/bot/conseiller), résolution, workflows et ventilation cliquable.
 */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();

    const url = new URL(req.url);
    const daysParam = Number(url.searchParams.get('days'));
    const days = (ALLOWED_DAYS as readonly number[]).includes(daysParam) ? daysParam : 30;
    const rawBrandId = url.searchParams.get('brandId');
    const rawBotId = url.searchParams.get('botId');
    const filterBot = rawBotId && isUuid(rawBotId) ? rawBotId : null;
    const filterBrand = !filterBot && rawBrandId && isUuid(rawBrandId) ? rawBrandId : null;
    const level: 'global' | 'brand' | 'bot' = filterBot ? 'bot' : filterBrand ? 'brand' : 'global';

    const now = new Date();
    const { current, previous } = calendarWindows(days, now);
    const fromIso = current.from.toISOString();
    const prevFromIso = previous.from.toISOString();

    const [convos, prevConvos, allBrandsRes, allBotsRes, allSitesRes, execRows] = await Promise.all([
      fetchAll<{
        id: string;
        brand_id: string;
        bot_id: string;
        site_id: string | null;
        created_at: string;
        escalated_at: string | null;
        resolved_at: string | null;
        source_url: string | null;
        status: string;
      }>((a, b) => {
        let q = db
          .from('conversations')
          .select('id, brand_id, bot_id, site_id, created_at, escalated_at, resolved_at, source_url, status')
          .gte('created_at', fromIso)
          .order('id')
          .range(a, b);
        if (filterBot) q = q.eq('bot_id', filterBot);
        else if (filterBrand) q = q.eq('brand_id', filterBrand);
        return q;
      }),
      fetchAll<{ id: string; escalated_at: string | null }>((a, b) => {
        let q = db
          .from('conversations')
          .select('id, escalated_at')
          .gte('created_at', prevFromIso)
          .lt('created_at', fromIso)
          .order('id')
          .range(a, b);
        if (filterBot) q = q.eq('bot_id', filterBot);
        else if (filterBrand) q = q.eq('brand_id', filterBrand);
        return q;
      }),
      db.from('brands').select('id, name, primary_color, status').neq('status', 'archived').order('created_at'),
      db.from('bots').select('id, brand_id, name, display_name, status, accent_color').neq('status', 'archived').order('created_at'),
      db.from('brand_sites').select('id, brand_id, bot_id, name, domain'),
      fetchAll<WorkflowExecRow>((a, b) => {
        let q = db
          .from('workflow_executions')
          .select('id, workflow_id, workflow_name, workflow_kind, bot_id, brand_id, outcome, actions_count, executed_at')
          .gte('executed_at', fromIso)
          .order('id')
          .range(a, b);
        if (filterBot) q = q.eq('bot_id', filterBot);
        else if (filterBrand) q = q.eq('brand_id', filterBrand);
        return q;
      })
    ]);

    const rows = convos ?? [];
    const convIds = rows.map((c) => c.id);
    const convIdSet = new Set(convIds);

    // Si on est filtré par marque/bot, on inclut aussi les conversations mises à jour récemment
    // pour compter les messages & feedbacks reçus sur la fenêtre même si le fil a démarré avant.
    let scopeConvIdSet = convIdSet;
    if (filterBot || filterBrand) {
      let activeQ = db.from('conversations').select('id').gte('updated_at', fromIso).limit(2000);
      if (filterBot) activeQ = activeQ.eq('bot_id', filterBot);
      else if (filterBrand) activeQ = activeQ.eq('brand_id', filterBrand);
      const { data: activeRows } = await activeQ;
      scopeConvIdSet = new Set([...convIdSet, ...(activeRows ?? []).map((r) => r.id)]);
    }

    const [allFeedback, allMessages] = await Promise.all([
      fetchAll<{ id: string; value: string; message_id: string; created_at: string }>((a, b) =>
        db
          .from('message_feedback')
          .select('id, value, message_id, created_at')
          .gte('created_at', fromIso)
          .order('id')
          .range(a, b)
      ),
      fetchAll<{ id: string; conversation_id: string; content: string | null; sender: string; internal_note: boolean; created_at: string }>((a, b) =>
        db
          .from('messages')
          .select('id, conversation_id, content, sender, internal_note, created_at')
          .is('deleted_at', null)
          .gte('created_at', fromIso)
          .order('id')
          .range(a, b)
      )
    ]);

    const messages = allMessages.filter(
      (m) => m.sender !== 'system' && !m.internal_note && (!filterBot && !filterBrand ? true : scopeConvIdSet.has(m.conversation_id))
    );
    messages.sort((x, y) => x.created_at.localeCompare(y.created_at));

    const msgConvMap = new Map<string, string>();
    const msgCountByConv = new Map<string, number>();
    const msgCountByDay = new Map<string, number>();
    let messagesVisitor = 0;
    let messagesBot = 0;
    let messagesAgent = 0;

    for (const m of messages) {
      msgConvMap.set(m.id, m.conversation_id);
      msgCountByConv.set(m.conversation_id, (msgCountByConv.get(m.conversation_id) ?? 0) + 1);
      msgCountByDay.set(dayKey(m.created_at), (msgCountByDay.get(dayKey(m.created_at)) ?? 0) + 1);
      if (m.sender === 'visitor') messagesVisitor++;
      else if (m.sender === 'bot') messagesBot++;
      else if (m.sender === 'agent') messagesAgent++;
    }

    // Associer feedbacks aux messages même si un feedback vise un message plus ancien
    const missingFbMsgIds = allFeedback
      .map((f) => f.message_id)
      .filter((mid) => !msgConvMap.has(mid));
    if (missingFbMsgIds.length > 0 && (filterBot || filterBrand)) {
      const { data: fbMsgs } = await db
        .from('messages')
        .select('id, conversation_id')
        .in('id', missingFbMsgIds.slice(0, 500));
      for (const m of fbMsgs ?? []) {
        msgConvMap.set(m.id, m.conversation_id);
      }
    }

    const feedback =
      filterBot || filterBrand
        ? allFeedback.filter((f) => {
            const cid = msgConvMap.get(f.message_id);
            return cid ? scopeConvIdSet.has(cid) : false;
          })
        : allFeedback;

    const escalated = rows.filter((c) => c.escalated_at).length;
    const botOnly = rows.length - escalated;
    const resolved = rows.filter((c) => c.resolved_at).length;
    const unresolved = Math.max(0, rows.length - resolved);
    const feedbackUp = feedback.filter((f) => f.value === 'up').length;
    const feedbackDown = feedback.filter((f) => f.value === 'down').length;

    const prevRows = prevConvos ?? [];
    const prevEscalated = prevRows.filter((c) => c.escalated_at).length;

    const firstMsgMap = new Map<string, string>();
    for (const m of messages) {
      if (m.sender === 'visitor' && !firstMsgMap.has(m.conversation_id)) {
        firstMsgMap.set(m.conversation_id, m.content ?? '');
      }
    }

    const intentCounts = new Map<
      string,
      { count: number; botOnly: number; escalated: number; resolved: number }
    >();
    Object.keys(INTENT_DEFINITIONS).forEach((k) => {
      intentCounts.set(k, { count: 0, botOnly: 0, escalated: 0, resolved: 0 });
    });

    for (const c of rows) {
      const firstMsg = firstMsgMap.get(c.id) ?? '';
      const intent = classifyConversationIntent(firstMsg, c.source_url);
      const cur = intentCounts.get(intent.id) ?? { count: 0, botOnly: 0, escalated: 0, resolved: 0 };
      cur.count += 1;
      if (c.escalated_at) cur.escalated += 1;
      else cur.botOnly += 1;
      if (c.resolved_at) cur.resolved += 1;
      intentCounts.set(intent.id, cur);
    }

    const totalConvs = rows.length || 1;
    const intentsList = Array.from(intentCounts.entries())
      .map(([id, data]) => {
        const def = INTENT_DEFINITIONS[id] ?? INTENT_DEFINITIONS.general_inquiry;
        const percentage = Math.round((data.count / totalConvs) * 100);
        const botRate = data.count > 0 ? Math.round((data.botOnly / data.count) * 100) : 0;
        return {
          id,
          label: def.label,
          category: def.category,
          icon: def.icon,
          colorClass: def.colorClass,
          badgeClass: def.badgeClass,
          count: data.count,
          percentage,
          botOnlyCount: data.botOnly,
          escalatedCount: data.escalated,
          botResolutionRate: botRate
        };
      })
      .filter((i) => i.count > 0 || rows.length === 0)
      .sort((a, b) => b.count - a.count);

    // Synthèse workflows (déclenchements + évolution)
    const workflowSummary = summarizeWorkflowExecutions(execRows ?? [], current);
    const wfTriggersByConv = new Map<string, number>();
    const wfTriggersByDay = new Map<string, number>();
    for (const ex of execRows ?? []) {
      const cid = (ex as any).conversation_id as string | undefined;
      if (cid) wfTriggersByConv.set(cid, (wfTriggersByConv.get(cid) ?? 0) + 1);
      wfTriggersByDay.set(dayKey(ex.executed_at), (wfTriggersByDay.get(dayKey(ex.executed_at)) ?? 0) + 1);
    }

    const dailyMap = new Map<string, { count: number; resolved: number; escalated: number }>();
    for (const c of rows) {
      const d = dayKey(c.created_at);
      const cur = dailyMap.get(d) ?? { count: 0, resolved: 0, escalated: 0 };
      cur.count += 1;
      if (c.resolved_at) cur.resolved += 1;
      if (c.escalated_at) cur.escalated += 1;
      dailyMap.set(d, cur);
    }

    const daily: Array<{
      date: string;
      count: number;
      resolved: number;
      escalated: number;
      messages: number;
      workflow_triggers: number;
    }> = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      const key = dayKey(d.toISOString());
      if (daily.some((p) => p.date === key)) continue;
      const c = dailyMap.get(key) ?? { count: 0, resolved: 0, escalated: 0 };
      daily.push({
        date: key,
        count: c.count,
        resolved: c.resolved,
        escalated: c.escalated,
        messages: msgCountByDay.get(key) ?? 0,
        workflow_triggers: wfTriggersByDay.get(key) ?? 0
      });
    }

    // Top causes / tags support
    const tagCounts = new Map<string, number>();
    try {
      let tagQuery = db
        .from('conversations')
        .select('tags')
        .gte('created_at', fromIso)
        .limit(1000);
      if (filterBot) tagQuery = tagQuery.eq('bot_id', filterBot);
      else if (filterBrand) tagQuery = tagQuery.eq('brand_id', filterBrand);
      const { data: taggedConvs } = await tagQuery;
      for (const tc of taggedConvs ?? []) {
        const list = Array.isArray(tc.tags) ? tc.tags : [];
        for (const t of list) {
          if (typeof t === 'string' && t.trim()) {
            tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
          }
        }
      }
    } catch {}
    const topTags = Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count, percentage: Math.round((count / totalConvs) * 100) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    // Statistiques Hotline & Appels téléphoniques
    let callsStats = {
      total: 0,
      answered: 0,
      missed: 0,
      answerRate: 0,
      avgDurationSec: 0,
      avgWaitSec: 0,
      byAgent: [] as Array<{ agentName: string; count: number; totalDurationSec: number; avgDurationSec: number }>,
      recent: [] as Array<{
        id: string;
        provider: string;
        direction: string;
        status: string;
        caller: string;
        agentName: string;
        durationSec: number;
        waitSec: number;
        startedAt: string;
      }>
    };

    try {
      let callQ = db
        .from('call_logs')
        .select('id, provider, direction, status, caller_number, caller_name, agent_name, duration_seconds, wait_seconds, started_at')
        .gte('started_at', fromIso)
        .order('started_at', { ascending: false })
        .limit(500);
      if (filterBot) callQ = callQ.eq('bot_id', filterBot);
      else if (filterBrand) callQ = callQ.eq('brand_id', filterBrand);

      const { data: callRows, error: callErr } = await callQ;
      if (!callErr && Array.isArray(callRows)) {
        const totalCalls = callRows.length;
        const answeredCalls = callRows.filter((c) => c.status === 'answered');
        const missedCalls = callRows.filter((c) => c.status !== 'answered');
        const totalDur = answeredCalls.reduce((acc, c) => acc + (Number(c.duration_seconds) || 0), 0);
        const totalWait = callRows.reduce((acc, c) => acc + (Number(c.wait_seconds) || 0), 0);

        const agentMap = new Map<string, { count: number; totalDurationSec: number }>();
        for (const c of answeredCalls) {
          const name = (c.agent_name || 'Non attribué').trim();
          const cur = agentMap.get(name) ?? { count: 0, totalDurationSec: 0 };
          cur.count += 1;
          cur.totalDurationSec += Number(c.duration_seconds) || 0;
          agentMap.set(name, cur);
        }

        callsStats = {
          total: totalCalls,
          answered: answeredCalls.length,
          missed: missedCalls.length,
          answerRate: totalCalls > 0 ? Math.round((answeredCalls.length / totalCalls) * 100) : 0,
          avgDurationSec: answeredCalls.length > 0 ? Math.round(totalDur / answeredCalls.length) : 0,
          avgWaitSec: totalCalls > 0 ? Math.round(totalWait / totalCalls) : 0,
          byAgent: Array.from(agentMap.entries())
            .map(([agentName, v]) => ({
              agentName,
              count: v.count,
              totalDurationSec: v.totalDurationSec,
              avgDurationSec: v.count > 0 ? Math.round(v.totalDurationSec / v.count) : 0
            }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 10),
          recent: callRows.slice(0, 15).map((c) => ({
            id: c.id,
            provider: c.provider || 'hotline',
            direction: c.direction || 'inbound',
            status: c.status || 'answered',
            caller: c.caller_name || c.caller_number || 'Numéro masqué',
            agentName: c.agent_name || '—',
            durationSec: Number(c.duration_seconds) || 0,
            waitSec: Number(c.wait_seconds) || 0,
            startedAt: c.started_at
          }))
        };
      }
    } catch {}

    // Ventilation 3 niveaux (Global -> Marques ; Marque -> Bots ; Bot -> Sites)
    const metricItems: ScopedMetricItem[] = rows.map((c) => ({
      id: c.id,
      brandId: c.brand_id,
      botId: c.bot_id,
      escalatedAt: c.escalated_at,
      resolvedAt: c.resolved_at,
      messagesCount: msgCountByConv.get(c.id) ?? 0,
      workflowTriggers: wfTriggersByConv.get(c.id) ?? 0
    }));

    const brandsList = allBrandsRes.data ?? [];
    const botsList = allBotsRes.data ?? [];
    const sitesList = allSitesRes.data ?? [];

    let breakdown: Array<{
      id: string;
      kind: 'brand' | 'bot' | 'site';
      name: string;
      subtitle?: string;
      color?: string;
      botsCount?: number;
      conversations: number;
      messages: number;
      resolved: number;
      unresolved: number;
      escalated: number;
      botOnly: number;
      resolutionRate: number | null;
      botAutonomyRate: number | null;
      workflowTriggers: number;
    }> = [];

    if (level === 'global') {
      const aggMap = new Map(aggregateBreakdownByKey(metricItems, (x) => x.brandId).map((r) => [r.key, r]));
      const wfByBrand = new Map<string, number>();
      for (const ex of execRows ?? []) wfByBrand.set(ex.brand_id, (wfByBrand.get(ex.brand_id) ?? 0) + 1);
      const msgByBrand = new Map<string, number>();
      const convBrandMap = new Map(rows.map((c) => [c.id, c.brand_id]));
      for (const m of messages) {
        const bid = convBrandMap.get(m.conversation_id);
        if (bid) msgByBrand.set(bid, (msgByBrand.get(bid) ?? 0) + 1);
      }

      breakdown = brandsList
        .map((br) => {
          const r = aggMap.get(br.id);
          const botsOfBrand = botsList.filter((bt) => bt.brand_id === br.id).length;
          return {
            id: br.id,
            kind: 'brand' as const,
            name: br.name,
            color: br.primary_color || '#0B7A6E',
            botsCount: botsOfBrand,
            conversations: r?.conversations ?? 0,
            messages: msgByBrand.get(br.id) ?? r?.messages ?? 0,
            resolved: r?.resolved ?? 0,
            unresolved: r?.unresolved ?? 0,
            escalated: r?.escalated ?? 0,
            botOnly: r?.botOnly ?? 0,
            resolutionRate: r?.resolutionRate ?? null,
            botAutonomyRate: r?.botAutonomyRate ?? null,
            workflowTriggers: wfByBrand.get(br.id) ?? r?.workflowTriggers ?? 0
          };
        })
        .sort((a, b) => b.conversations - a.conversations || a.name.localeCompare(b.name, 'fr'));
    } else if (level === 'brand' && filterBrand) {
      const aggMap = new Map(aggregateBreakdownByKey(metricItems, (x) => x.botId).map((r) => [r.key, r]));
      const wfByBot = new Map<string, number>();
      for (const ex of execRows ?? []) wfByBot.set(ex.bot_id, (wfByBot.get(ex.bot_id) ?? 0) + 1);

      breakdown = botsList
        .filter((bt) => bt.brand_id === filterBrand)
        .map((bt) => {
          const r = aggMap.get(bt.id);
          return {
            id: bt.id,
            kind: 'bot' as const,
            name: bt.display_name || bt.name,
            subtitle: bt.name,
            color: bt.accent_color || '#0B7A6E',
            conversations: r?.conversations ?? 0,
            messages: r?.messages ?? 0,
            resolved: r?.resolved ?? 0,
            unresolved: r?.unresolved ?? 0,
            escalated: r?.escalated ?? 0,
            botOnly: r?.botOnly ?? 0,
            resolutionRate: r?.resolutionRate ?? null,
            botAutonomyRate: r?.botAutonomyRate ?? null,
            workflowTriggers: wfByBot.get(bt.id) ?? r?.workflowTriggers ?? 0
          };
        })
        .sort((a, b) => b.conversations - a.conversations || a.name.localeCompare(b.name, 'fr'));
    } else if (level === 'bot' && filterBot) {
      const convSiteMap = new Map<string, ScopedMetricItem[]>();
      for (let i = 0; i < rows.length; i++) {
        const key = rows[i].site_id ?? 'direct';
        const arr = convSiteMap.get(key) ?? [];
        arr.push(metricItems[i]);
        convSiteMap.set(key, arr);
      }
      const sitesById = new Map(sitesList.map((s) => [s.id, s]));
      const aggBySite = new Map(
        aggregateBreakdownByKey(
          rows.map((r, i) => ({ ...metricItems[i], brandId: r.site_id ?? 'direct' })),
          (x) => x.brandId
        ).map((row) => [row.key, row])
      );
      const relevantSiteIds = Array.from(
        new Set([
          ...sitesList.filter((s) => s.bot_id === filterBot).map((s) => s.id),
          ...Array.from(convSiteMap.keys())
        ])
      );
      breakdown = relevantSiteIds
        .map((sid) => {
          const site = sitesById.get(sid);
          const r = aggBySite.get(sid);
          return {
            id: sid,
            kind: 'site' as const,
            name: site ? site.name : 'Widget direct / Aperçu',
            subtitle: site?.domain,
            conversations: r?.conversations ?? 0,
            messages: r?.messages ?? 0,
            resolved: r?.resolved ?? 0,
            unresolved: r?.unresolved ?? 0,
            escalated: r?.escalated ?? 0,
            botOnly: r?.botOnly ?? 0,
            resolutionRate: r?.resolutionRate ?? null,
            botAutonomyRate: r?.botAutonomyRate ?? null,
            workflowTriggers: r?.workflowTriggers ?? 0
          };
        })
        .sort((a, b) => b.conversations - a.conversations);
    }

    return NextResponse.json({
      level,
      scope: { brandId: filterBrand, botId: filterBot },
      range: { days, from: fromIso, to: now.toISOString() },
      totals: {
        conversations: rows.length,
        bot_only: botOnly,
        escalated,
        resolved,
        unresolved,
        resolution_rate: rows.length > 0 ? Math.round((resolved / rows.length) * 100) : null,
        bot_autonomy_rate: rows.length > 0 ? Math.round((botOnly / rows.length) * 100) : null,
        messages_total: messages.length,
        messages_visitor: messagesVisitor,
        messages_bot: messagesBot,
        messages_agent: messagesAgent,
        workflow_triggers: workflowSummary.total,
        feedback_up: feedbackUp,
        feedback_down: feedbackDown
      },
      previous: { conversations: prevRows.length, escalated: prevEscalated },
      daily,
      intents: intentsList,
      topTags,
      calls: callsStats,
      workflows: workflowSummary,
      breakdown
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/stats]', err);
    return NextResponse.json({ error: 'Impossible de charger les statistiques.' }, { status: 500 });
  }
}
