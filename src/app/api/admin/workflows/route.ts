import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  getDefaultBot,
  getDefaultOrganization,
  invalidateMultiBrandCache,
  loadBotsCatalogMap,
  syncResourceBotLinks,
  type BotScopeSummary
} from '@/lib/multi-brand';
import { validateVisualWorkflow } from '@/lib/workflow-schema';
import { normalizePublishStatus, recordConfigRevision } from '@/lib/revisions';
import type { VisualWorkflow } from '@/lib/visual-workflow';
import type { Json } from '@/lib/supabase/database.types';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/workflows?brandId=&botId=&kind=linear|visual&scope=global|scoped
 * Liste les workflows (linéaires et visuels) enrichis de leur portée multi-bots et statistiques.
 */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();
    const { searchParams } = new URL(req.url);
    const brandId = searchParams.get('brandId');
    const botId = searchParams.get('botId');
    const kindFilter = searchParams.get('kind');
    const scopeFilter = searchParams.get('scope');
    const exclusive = searchParams.get('exclusive') === '1';

    let query = db.from('workflows').select('*').order('updated_at', { ascending: false });
    if (kindFilter === 'linear' || kindFilter === 'visual') {
      query = query.eq('kind', kindFilter);
    }
    if (scopeFilter === 'global' || scopeFilter === 'scoped') {
      query = query.eq('scope', scopeFilter);
    }

    const [{ data: rows, error }, { data: links }, catalogMap] = await Promise.all([
      query,
      db.from('workflow_bots').select('workflow_id, bot_id'),
      loadBotsCatalogMap()
    ]);

    if (error) throw new Error(error.message);

    const botsByWorkflow = new Map<string, string[]>();
    for (const l of links ?? []) {
      const arr = botsByWorkflow.get(l.workflow_id) ?? [];
      arr.push(l.bot_id);
      botsByWorkflow.set(l.workflow_id, arr);
    }

    let items = (rows ?? []).map((w: any) => {
      const scope: 'global' | 'scoped' = w.scope === 'global' ? 'global' : 'scoped';
      const rawBotIds = scope === 'global' ? [] : (botsByWorkflow.get(w.id) ?? []);
      const bots: BotScopeSummary[] = rawBotIds
        .map((id) => catalogMap.get(id))
        .filter((b): b is BotScopeSummary => Boolean(b));
      return {
        ...w,
        scope,
        bot_ids: rawBotIds,
        bots
      };
    });

    if (botId && isUuid(botId)) {
      items = items.filter((w) =>
        exclusive ? w.scope === 'scoped' && w.bot_ids.includes(botId) : w.scope === 'global' || w.bot_ids.includes(botId)
      );
    } else if (brandId && isUuid(brandId)) {
      items = items.filter(
        (w) => w.scope === 'global' || w.bots.some((b: BotScopeSummary) => b.brand_id === brandId)
      );
    }

    return NextResponse.json({ workflows: items });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/workflows GET]', err);
    return NextResponse.json({ error: 'Impossible de charger les workflows.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/workflows
 * Crée un workflow (règle linéaire ou scénario visuel) et associe sa portée multi-bots.
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const kind: 'linear' | 'visual' = body?.kind === 'visual' ? 'visual' : 'linear';
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 120) : '';
    const description = typeof body?.description === 'string' ? body.description.trim().slice(0, 400) : '';
    const enabled = Boolean(body?.enabled);
    const publishStatus = normalizePublishStatus(body?.publish_status, enabled ? 'published' : 'draft');
    const scope: 'global' | 'scoped' = body?.scope === 'global' ? 'global' : 'scoped';
    const definition = body?.definition && typeof body.definition === 'object' ? body.definition : {};

    if (!name) {
      return NextResponse.json({ error: 'Le nom du workflow est requis.' }, { status: 400 });
    }

    if (kind === 'visual') {
      if (!Array.isArray(definition.nodes) || !Array.isArray(definition.edges)) {
        return NextResponse.json({ error: 'Structure de workflow visuel invalide.' }, { status: 400 });
      }
      if (enabled) {
        const check = validateVisualWorkflow({
          ...(definition as VisualWorkflow),
          id: 'draft',
          name,
          description,
          enabled
        });
        if (!check.canPublish) {
          const msg = check.issues
            .filter((i) => i.severity === 'error')
            .map((i) => `${i.element}: ${i.message}`)
            .join(' · ');
          return NextResponse.json({ error: msg || 'Ce scénario contient des erreurs bloquantes.' }, { status: 400 });
        }
      }
    } else if (!definition.trigger || !Array.isArray(definition.actions)) {
      return NextResponse.json({ error: 'Une règle doit définir un déclencheur et une liste d’actions.' }, { status: 400 });
    }

    const org = await getDefaultOrganization();
    if (!org) {
      return NextResponse.json({ error: 'Organisation introuvable.' }, { status: 500 });
    }

    const db = supabaseAdmin();
    const nowIso = new Date().toISOString();
    const { data: created, error } = await db
      .from('workflows')
      .insert({
        organization_id: org.id,
        kind,
        name,
        description,
        enabled,
        publish_status: publishStatus,
        published_at: publishStatus === 'published' ? nowIso : null,
        published_by: publishStatus === 'published' ? admin.id : null,
        updated_by: admin.id,
        scope,
        definition: definition as Json
      })
      .select('*')
      .single();

    if (error || !created) throw new Error(error?.message ?? 'Création échouée');

    await recordConfigRevision({
      entityType: 'workflow',
      entityId: created.id,
      entityName: created.name,
      action: publishStatus === 'draft' ? 'save_draft' : 'publish',
      actor: admin,
      summary: publishStatus === 'draft' ? 'Parcours créé en brouillon' : 'Parcours créé et publié',
      snapshot: { name: created.name, kind, enabled, publish_status: publishStatus, scope }
    });

    let targetBotIds = body?.bot_ids;
    if (scope === 'scoped' && !Array.isArray(targetBotIds)) {
      const def = await getDefaultBot();
      targetBotIds = def ? [def.bot.id] : [];
    }
    const syncedBotIds = await syncResourceBotLinks('workflow_bots', 'workflow_id', created.id, scope, targetBotIds);
    const catalogMap = await loadBotsCatalogMap();
    const bots = syncedBotIds.map((id) => catalogMap.get(id)).filter((b): b is BotScopeSummary => Boolean(b));

    invalidateMultiBrandCache();
    return NextResponse.json(
      {
        workflow: {
          ...created,
          scope,
          bot_ids: syncedBotIds,
          bots
        }
      },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/workflows POST]', err);
    return NextResponse.json({ error: 'Impossible de créer le workflow.' }, { status: 500 });
  }
}
