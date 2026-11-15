import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  agentPerformance,
  averageDuration,
  compare,
  dailySeries,
  firstResponseDurations,
  resolutionDurations,
  summarizeBotVotes,
  summarizeCsat,
  withoutHumanCount,
  type AgentMsgRow,
  type ConvRow,
  type Window
} from '@/lib/support-metrics';

export const dynamic = 'force-dynamic';

const ALLOWED_DAYS = [7, 30, 90] as const;
const PAGE = 1000;

/** Une conversation laissée au bot plus longtemps que ça est considérée comme
 *  abandonnée : elle ne gonfle pas le compteur « avec le bot maintenant ». */
const BOT_ACTIVE_HOURS = 24;

/**
 * Lit toutes les lignes, page par page. PostgREST plafonne chaque réponse
 * (`max_rows`, 1 000 par défaut) et tronque SANS erreur : sans pagination, les
 * indicateurs seraient faux dès la 1 001ᵉ conversation.
 */
async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await page(offset, offset + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/**
 * GET /api/admin/stats/cockpit?days=7|30|90
 * Indicateurs de la Vue d'ensemble, période courante et période précédente de
 * même durée. Toutes les formules sont dans `@/lib/support-metrics`.
 */
export async function GET(req: Request) {
  try {
    await requireAdmin();
    const db = supabaseAdmin();

    const daysParam = Number(new URL(req.url).searchParams.get('days'));
    const days = (ALLOWED_DAYS as readonly number[]).includes(daysParam) ? daysParam : 30;
    const now = new Date();
    const current: Window = { from: new Date(now.getTime() - days * 86400000), to: now };
    const previous: Window = { from: new Date(current.from.getTime() - days * 86400000), to: current.from };
    const since = previous.from.toISOString();
    const convCols = 'id, created_at, escalated_at, resolved_at, assigned_agent_id, status';

    // Une conversation compte si elle a été ouverte, escaladée OU résolue dans
    // l'une des deux périodes : trois lectures fusionnées par identifiant (pas de
    // filtre `.or()` interpolé, cf. constat S-10).
    const [created, resolved, escalated, agentMsgs, feedback, agents, waiting, assigned, botActive] = await Promise.all([
      fetchAll<ConvRow>((a, b) =>
        db.from('conversations').select(convCols).gte('created_at', since).order('id').range(a, b)
      ),
      fetchAll<ConvRow>((a, b) =>
        db.from('conversations').select(convCols).gte('resolved_at', since).order('id').range(a, b)
      ),
      fetchAll<ConvRow>((a, b) =>
        db.from('conversations').select(convCols).gte('escalated_at', since).order('id').range(a, b)
      ),
      fetchAll<AgentMsgRow>((a, b) =>
        db
          .from('messages')
          .select('conversation_id, agent_id, created_at')
          .eq('sender', 'agent')
          .eq('internal_note', false)
          .is('deleted_at', null)
          .gte('created_at', since)
          .order('id')
          .range(a, b)
      ),
      fetchAll<{ value: string; created_at: string }>((a, b) =>
        db.from('message_feedback').select('value, created_at').gte('created_at', since).order('id').range(a, b)
      ),
      db.from('agents').select('id, full_name, email').order('full_name'),
      db.from('conversations').select('id', { count: 'exact', head: true }).eq('status', 'waiting'),
      db.from('conversations').select('id', { count: 'exact', head: true }).eq('status', 'assigned'),
      db
        .from('conversations')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'bot')
        .gte('updated_at', new Date(now.getTime() - BOT_ACTIVE_HOURS * 3600000).toISOString())
    ]);
    for (const r of [agents, waiting, assigned, botActive]) if (r.error) throw new Error(r.error.message);

    const convs = [...new Map([...created, ...resolved, ...escalated].map((c) => [c.id, c])).values()];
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

    return NextResponse.json({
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
        escalated: compare(count('escalated_at', current), count('escalated_at', previous))
      },
      delays: {
        firstResponse: { current: averageDuration(frCurrent), previous: averageDuration(frPrevious) },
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
      agents: agentPerformance(agents.data ?? [], agentMsgs, convs, frCurrent, current),
      daily: dailySeries(convs, current)
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/stats/cockpit]', err);
    return NextResponse.json({ error: 'Impossible de calculer les indicateurs.' }, { status: 500 });
  }
}
