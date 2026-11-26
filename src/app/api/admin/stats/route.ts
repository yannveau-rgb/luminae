import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { classifyConversationIntent, INTENT_DEFINITIONS } from '@/lib/intent-classifier';
import { fetchAll } from '@/lib/supabase/fetch-all';
import { parisDay } from '@/lib/support-metrics';

export const maxDuration = 30;

const ALLOWED_DAYS = [7, 30, 90, 365] as const;

/** Jour calendaire à Paris, comme le cockpit (et non la date UTC). */
const dayKey = (iso: string) => parisDay(iso);

/** GET /api/admin/stats?days=7|30|90|365 — volumes, répartition bot/escaladées, intentions analysées. */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();

    const url = new URL(req.url);
    const daysParam = Number(url.searchParams.get('days'));
    const days = (ALLOWED_DAYS as readonly number[]).includes(daysParam) ? daysParam : 30;

    const now = new Date();
    const from = new Date(now.getTime() - days * 86400000);
    const prevFrom = new Date(from.getTime() - days * 86400000);

    // Lecture paginée : PostgREST tronque sans erreur au-delà de `max_rows`.
    const [convos, prevConvos, feedback, messages] = await Promise.all([
      fetchAll<{ id: string; created_at: string; escalated_at: string | null; resolved_at: string | null; source_url: string | null; status: string }>((a, b) =>
        db
          .from('conversations')
          .select('id, created_at, escalated_at, resolved_at, source_url, status')
          .gte('created_at', from.toISOString())
          .order('id')
          .range(a, b)
      ),
      fetchAll<{ id: string; escalated_at: string | null }>((a, b) =>
        db
          .from('conversations')
          .select('id, escalated_at')
          .gte('created_at', prevFrom.toISOString())
          .lt('created_at', from.toISOString())
          .order('id')
          .range(a, b)
      ),
      fetchAll<{ id: string; value: string; message_id: string; created_at: string }>((a, b) =>
        db
          .from('message_feedback')
          .select('id, value, message_id, created_at')
          .gte('created_at', from.toISOString())
          .order('id')
          .range(a, b)
      ),
      fetchAll<{ id: string; conversation_id: string; content: string | null; sender: string; created_at: string }>((a, b) =>
        db
          .from('messages')
          .select('id, conversation_id, content, sender, created_at')
          .is('deleted_at', null)
          .eq('sender', 'visitor')
          .gte('created_at', from.toISOString())
          .order('id')
          .range(a, b)
      )
    ]);
    // Paginée sur l'identifiant : on retrie par date pour trouver le premier message.
    messages.sort((x, y) => x.created_at.localeCompare(y.created_at));

    const rows = convos ?? [];
    const escalated = rows.filter((c) => c.escalated_at).length;
    const botOnly = rows.length - escalated;
    const resolved = rows.filter((c) => c.resolved_at).length;
    const feedbackUp = (feedback ?? []).filter((f) => f.value === 'up').length;
    const feedbackDown = (feedback ?? []).filter((f) => f.value === 'down').length;

    const prevRows = prevConvos ?? [];
    const prevEscalated = prevRows.filter((c) => c.escalated_at).length;

    // Premier message visiteur par conversation
    const firstMsgMap = new Map<string, string>();
    for (const m of messages ?? []) {
      if (!firstMsgMap.has(m.conversation_id)) {
        firstMsgMap.set(m.conversation_id, m.content ?? '');
      }
    }

    // Analyse & Classification des Intentions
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
      if (c.escalated_at) {
        cur.escalated += 1;
      } else {
        cur.botOnly += 1;
      }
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

    // Volume quotidien (jours sans conversation inclus, à zéro).
    const daily: { date: string; count: number }[] = [];
    const counts = new Map<string, number>();
    for (const c of rows) counts.set(dayKey(c.created_at), (counts.get(dayKey(c.created_at)) ?? 0) + 1);
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      const key = dayKey(d.toISOString());
      if (daily.some((p) => p.date === key)) continue;
      daily.push({ date: key, count: counts.get(key) ?? 0 });
    }

    // Top causes / tags support (migration 0019, dégradation gracieuse si absente)
    const tagCounts = new Map<string, number>();
    try {
      const { data: taggedConvs } = await db
        .from('conversations')
        .select('tags')
        .gte('created_at', from.toISOString())
        .limit(1000);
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

    // Statistiques Hotline & Appels téléphoniques (migration 0021, dégradation gracieuse)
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
      const { data: callRows, error: callErr } = await (db.from('call_logs' as any) as any)
        .select('id, provider, direction, status, caller_number, caller_name, agent_name, duration_seconds, wait_seconds, started_at')
        .gte('started_at', from.toISOString())
        .order('started_at', { ascending: false })
        .limit(500);

      if (!callErr && Array.isArray(callRows)) {
        const totalCalls = callRows.length;
        const answeredCalls = callRows.filter((c: any) => c.status === 'answered');
        const missedCalls = callRows.filter((c: any) => c.status !== 'answered');
        const totalDur = answeredCalls.reduce((acc: number, c: any) => acc + (Number(c.duration_seconds) || 0), 0);
        const totalWait = callRows.reduce((acc: number, c: any) => acc + (Number(c.wait_seconds) || 0), 0);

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
          recent: callRows.slice(0, 15).map((c: any) => ({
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

    return NextResponse.json({
      range: { days, from: from.toISOString(), to: now.toISOString() },
      totals: {
        conversations: rows.length,
        bot_only: botOnly,
        escalated,
        resolved,
        feedback_up: feedbackUp,
        feedback_down: feedbackDown
      },
      previous: { conversations: prevRows.length, escalated: prevEscalated },
      daily,
      intents: intentsList,
      topTags,
      calls: callsStats
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/stats]', err);
    return NextResponse.json({ error: 'Impossible de charger les statistiques.' }, { status: 500 });
  }
}
