import { NextResponse } from 'next/server';
import { AuthError, getAllowedBrandIds, requireAgent } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { extractDiagnosticReceipts } from '@/lib/support-helpers';
import { htmlToText, isUuid } from '@/lib/utils';

/**
 * GET /api/agent/inbox?resolved=1&brandId=&botId=
 * Liste des conversations cloisonnées aux marques autorisées de l'agent,
 * enrichies des métadonnées marque/bot + listes des marques/bots autorisés pour les filtres.
 */
export async function GET(req: Request) {
  try {
    const agent = await requireAgent();
    const { searchParams } = new URL(req.url);
    const includeResolved = searchParams.get('resolved') === '1';
    const rawBrandId = searchParams.get('brandId');
    const rawBotId = searchParams.get('botId');
    const filterBrandId = rawBrandId && isUuid(rawBrandId) ? rawBrandId : null;
    const filterBotId = rawBotId && isUuid(rawBotId) ? rawBotId : null;

    const allowedBrandIds = await getAllowedBrandIds(agent);
    if (allowedBrandIds !== null && allowedBrandIds.length === 0) {
      return NextResponse.json({ conversations: [], brands: [], bots: [] });
    }
    if (filterBrandId && allowedBrandIds !== null && !allowedBrandIds.includes(filterBrandId)) {
      return NextResponse.json({ error: 'Accès refusé à cette marque.' }, { status: 403 });
    }

    const db = supabaseAdmin();

    // Réveille automatiquement les conversations dont l'échéance de mise en pause est dépassée.
    const nowIso = new Date().toISOString();
    await db
      .from('conversations')
      .update({ snoozed_until: null, updated_at: nowIso })
      .not('snoozed_until', 'is', null)
      .lte('snoozed_until', nowIso);

    // Charger le catalogue marques/bots dans le périmètre de l'agent pour les filtres & badges.
    let brandsQ = db.from('brands').select('id, name, primary_color').neq('status', 'archived').order('created_at');
    let botsQ = db.from('bots').select('id, brand_id, name, display_name, accent_color').neq('status', 'archived').order('created_at');
    if (allowedBrandIds !== null) {
      brandsQ = brandsQ.in('id', allowedBrandIds);
      botsQ = botsQ.in('brand_id', allowedBrandIds);
    }

    let query = db.from('conversations').select('*').order('updated_at', { ascending: false }).limit(200);
    if (!includeResolved) query = query.neq('status', 'resolved');
    if (allowedBrandIds !== null) query = query.in('brand_id', allowedBrandIds);
    if (filterBotId) query = query.eq('bot_id', filterBotId);
    else if (filterBrandId) query = query.eq('brand_id', filterBrandId);

    const [{ data: convs, error }, { data: brandsRows }, { data: botsRows }] = await Promise.all([
      query,
      brandsQ,
      botsQ
    ]);
    if (error) throw new Error(error.message);

    const brandMap = new Map((brandsRows ?? []).map((b) => [b.id, b]));
    const botMap = new Map((botsRows ?? []).map((bt) => [bt.id, bt]));

    const conversations = convs ?? [];
    if (conversations.length === 0) {
      return NextResponse.json({
        conversations: [],
        brands: brandsRows ?? [],
        bots: botsRows ?? []
      });
    }

    const visitorIds = [...new Set(conversations.map((c) => c.visitor_id))];
    const convIds = conversations.map((c) => c.id);

    const [{ data: visitors }, { data: msgs }] = await Promise.all([
      db.from('visitors').select('id, display_name, email, company').in('id', visitorIds),
      db
        .from('messages')
        .select('conversation_id, content, content_html, sender, agent_id, internal_note, created_at')
        .in('conversation_id', convIds)
        .is('deleted_at', null)
        .neq('internal_note', true)
        .neq('sender', 'system')
        .order('created_at', { ascending: false })
        .limit(Math.max(1000, convIds.length * 10))
    ]);

    const visitorMap = new Map(
      (visitors ?? []).map((v: any) => [
        v.id,
        { display_name: v.display_name ?? null, email: v.email ?? null, company: v.company ?? null }
      ])
    );

    const lastMessage = new Map<string, (typeof msgs extends (infer T)[] | null ? T : never)>();
    for (const m of msgs ?? []) {
      if (m.internal_note || m.sender === 'system') continue;
      if (!lastMessage.has(m.conversation_id)) lastMessage.set(m.conversation_id, m);
    }

    const missingConvIds = convIds.filter((id) => !lastMessage.has(id)).slice(0, 40);
    if (missingConvIds.length > 0) {
      const recovered = await Promise.all(
        missingConvIds.map((cid) =>
          db
            .from('messages')
            .select('conversation_id, content, content_html, sender, agent_id, internal_note, created_at')
            .eq('conversation_id', cid)
            .is('deleted_at', null)
            .neq('internal_note', true)
            .neq('sender', 'system')
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
        )
      );
      for (const r of recovered) {
        if (r.data && !lastMessage.has(r.data.conversation_id)) {
          lastMessage.set(r.data.conversation_id, r.data as any);
        }
      }
    }

    const allAgentIds = [
      ...new Set([
        ...(conversations.map((c) => c.assigned_agent_id).filter(Boolean) as string[]),
        ...(Array.from(lastMessage.values())
          .map((m) => m.agent_id)
          .filter(Boolean) as string[])
      ])
    ];
    const { data: agentRows } =
      allAgentIds.length > 0 ? await db.from('agents').select('id, full_name').in('id', allAgentIds) : { data: [] };
    const agentName = new Map((agentRows ?? []).map((a) => [a.id, a.full_name]));

    const items = conversations.map((c) => {
      const last = lastMessage.get(c.id) ?? null;
      const vInfo = visitorMap.get(c.visitor_id);
      const brand = brandMap.get(c.brand_id);
      const bot = botMap.get(c.bot_id);
      const { diagnostic: cleanDiag } = extractDiagnosticReceipts(c.diagnostic as Record<string, unknown> | null);
      return {
        ...c,
        diagnostic: cleanDiag,
        brand_name: brand?.name ?? null,
        brand_color: brand?.primary_color ?? null,
        bot_name: bot ? bot.display_name || bot.name : null,
        visitor_name: vInfo?.display_name ?? null,
        visitor_email: vInfo?.email ?? null,
        visitor_company: vInfo?.company ?? null,
        assigned_name: c.assigned_agent_id ? agentName.get(c.assigned_agent_id) ?? null : null,
        last_message: last
          ? {
              sender: last.sender,
              agent_id: last.agent_id ?? null,
              agent_name: last.agent_id ? agentName.get(last.agent_id) ?? null : null,
              content: (last.content_html ? htmlToText(last.content_html) : last.content).slice(0, 160),
              created_at: last.created_at
            }
          : null
      };
    });

    return NextResponse.json({
      conversations: items,
      brands: brandsRows ?? [],
      bots: botsRows ?? []
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/inbox]', err);
    return NextResponse.json({ error: 'Impossible de charger la boîte de réception.' }, { status: 500 });
  }
}
