import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { sanitizeRuleAction, sanitizeRuleConditions } from '@/lib/bot-rules-pure';
import { normalizePublishStatus, recordConfigRevision } from '@/lib/revisions';
import { listCollectionsWithStats } from '@/lib/collections';
import { getDefaultBot, getDefaultOrganization } from '@/lib/multi-brand';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/rules?botId=<uuid>
 * Renvoie la liste ordonnée des règles « Quand -> Alors » pour un assistant,
 * ainsi que les parcours visuels, collections et assistants disponibles.
 */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();
    const { searchParams } = new URL(req.url);
    const requestedBotId = searchParams.get('botId')?.trim() ?? '';

    const [{ data: bots }, { data: brands }, collections] = await Promise.all([
      db
        .from('bots')
        .select('id, brand_id, name, display_name, status, is_default')
        .neq('status', 'archived')
        .order('is_default', { ascending: false })
        .order('created_at', { ascending: true }),
      db.from('brands').select('id, name, primary_color').neq('status', 'archived'),
      listCollectionsWithStats().catch(() => [])
    ]);

    const brandMap = new Map((brands ?? []).map((b) => [b.id, b]));
    const botList = (bots ?? []).map((bt) => ({
      id: bt.id,
      name: bt.display_name || bt.name,
      brand_id: bt.brand_id,
      brand_name: brandMap.get(bt.brand_id)?.name ?? 'Marque',
      brand_color: brandMap.get(bt.brand_id)?.primary_color || '#0B7A6E'
    }));

    let targetBotId = requestedBotId && isUuid(requestedBotId) ? requestedBotId : '';
    if (!targetBotId || !botList.some((b) => b.id === targetBotId)) {
      const def = await getDefaultBot();
      targetBotId = def?.bot.id ?? botList[0]?.id ?? '';
    }

    if (!targetBotId) {
      return NextResponse.json({
        botId: null,
        bots: botList,
        rules: [],
        workflows: [],
        collections
      });
    }

    const [{ data: rules, error: rulesErr }, { data: wfRows }, { data: wfLinks }] = await Promise.all([
      db
        .from('bot_rules')
        .select('*')
        .eq('bot_id', targetBotId)
        .order('position', { ascending: true })
        .order('created_at', { ascending: true }),
      db.from('workflows').select('id, name, kind, enabled, scope').eq('kind', 'visual').order('name', { ascending: true }),
      db.from('workflow_bots').select('workflow_id').eq('bot_id', targetBotId)
    ]);

    if (rulesErr) throw new Error(rulesErr.message);

    const linkedWfIds = new Set((wfLinks ?? []).map((l) => l.workflow_id));
    const workflows = (wfRows ?? [])
      .filter((w) => w.scope === 'global' || linkedWfIds.has(w.id))
      .map((w) => ({
        id: w.id,
        name: w.name,
        enabled: Boolean(w.enabled)
      }));

    return NextResponse.json({
      botId: targetBotId,
      bots: botList,
      rules: rules ?? [],
      workflows,
      collections: collections.map((c) => ({
        id: c.id,
        name: c.name,
        brand_name: c.brand_name,
        subscribed: c.bot_ids.includes(targetBotId)
      }))
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/rules GET]', err);
    return NextResponse.json({ error: 'Impossible de charger les règles.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/rules
 * Crée une règle dans la liste ordonnée d'un assistant.
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const botId = typeof body.bot_id === 'string' ? body.bot_id.trim() : '';
    if (!isUuid(botId)) {
      return NextResponse.json({ error: 'Assistant invalide.' }, { status: 400 });
    }
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    if (!name) {
      return NextResponse.json({ error: 'Le nom de la règle est requis.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: botRow } = await db.from('bots').select('id').eq('id', botId).maybeSingle();
    if (!botRow) {
      return NextResponse.json({ error: 'Assistant introuvable.' }, { status: 404 });
    }

    const org = await getDefaultOrganization();
    if (!org) {
      return NextResponse.json({ error: 'Organisation introuvable.' }, { status: 500 });
    }

    let position = typeof body.position === 'number' && Number.isFinite(body.position) ? Math.trunc(body.position) : -1;
    if (position < 0) {
      const { data: lastRow } = await db
        .from('bot_rules')
        .select('position')
        .eq('bot_id', botId)
        .order('position', { ascending: false })
        .limit(1)
        .maybeSingle();
      position = lastRow ? lastRow.position + 10 : 10;
    }

    const conditions = sanitizeRuleConditions(body.conditions);
    const action = sanitizeRuleAction(body.action);
    const instructions = typeof body.instructions === 'string' ? body.instructions.trim().slice(0, 2000) : '';
    const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
    const publishStatus = normalizePublishStatus(body.publish_status, 'published');
    const nowIso = new Date().toISOString();

    const { data: created, error } = await db
      .from('bot_rules')
      .insert({
        organization_id: org.id,
        bot_id: botId,
        position,
        name,
        enabled,
        publish_status: publishStatus,
        published_at: publishStatus === 'published' ? nowIso : null,
        published_by: publishStatus === 'published' ? admin.id : null,
        updated_by: admin.id,
        conditions: conditions as any,
        action: action as any,
        instructions
      })
      .select('*')
      .single();

    if (error || !created) throw new Error(error?.message ?? 'Création impossible');

    await recordConfigRevision({
      entityType: 'rule',
      entityId: created.id,
      entityName: name,
      action: publishStatus === 'draft' ? 'save_draft' : 'publish',
      actor: admin,
      summary: publishStatus === 'draft' ? 'Règle enregistrée en brouillon' : 'Règle créée et publiée',
      snapshot: { name, enabled, publish_status: publishStatus, conditions, action, instructions }
    });

    return NextResponse.json({ rule: created }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/rules POST]', err);
    return NextResponse.json({ error: 'Impossible de créer la règle.' }, { status: 500 });
  }
}

/**
 * PUT /api/admin/rules
 * Réordonne la liste de règles d'un assistant (`{ bot_id, ordered_ids }`).
 */
export async function PUT(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const botId = typeof body.bot_id === 'string' ? body.bot_id.trim() : '';
    const orderedIds = Array.isArray(body.ordered_ids)
      ? body.ordered_ids.filter((x: unknown): x is string => typeof x === 'string' && isUuid(x))
      : [];

    if (!isUuid(botId) || orderedIds.length === 0) {
      return NextResponse.json({ error: 'Paramètres de réordonnancement invalides.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    await Promise.all(
      orderedIds.map((ruleId: string, idx: number) =>
        db.from('bot_rules').update({ position: (idx + 1) * 10 }).eq('id', ruleId).eq('bot_id', botId)
      )
    );

    const { data: rules } = await db
      .from('bot_rules')
      .select('*')
      .eq('bot_id', botId)
      .order('position', { ascending: true })
      .order('created_at', { ascending: true });

    return NextResponse.json({ rules: rules ?? [] });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/rules PUT]', err);
    return NextResponse.json({ error: 'Impossible de réordonner les règles.' }, { status: 500 });
  }
}
