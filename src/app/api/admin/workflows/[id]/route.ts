import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  invalidateMultiBrandCache,
  loadBotsCatalogMap,
  syncResourceBotLinks,
  type BotScopeSummary
} from '@/lib/multi-brand';
import { validateVisualWorkflow } from '@/lib/workflow-schema';
import { normalizePublishStatus, recordConfigRevision } from '@/lib/revisions';
import type { VisualWorkflow } from '@/lib/visual-workflow';
import type { Database, Json } from '@/lib/supabase/database.types';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/** GET /api/admin/workflows/[id] — détail d'un workflow et de sa portée multi-bots. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAgent('admin');
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant workflow invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const [{ data: wf }, { data: links }, catalogMap] = await Promise.all([
      db.from('workflows').select('*').eq('id', id).maybeSingle(),
      db.from('workflow_bots').select('bot_id').eq('workflow_id', id),
      loadBotsCatalogMap()
    ]);

    if (!wf) return NextResponse.json({ error: 'Workflow introuvable.' }, { status: 404 });

    const scope: 'global' | 'scoped' = wf.scope === 'global' ? 'global' : 'scoped';
    const botIds = scope === 'global' ? [] : (links ?? []).map((l) => l.bot_id);
    const bots = botIds.map((bid) => catalogMap.get(bid)).filter((b): b is BotScopeSummary => Boolean(b));

    return NextResponse.json({
      workflow: {
        ...wf,
        scope,
        bot_ids: botIds,
        bots
      }
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'Impossible de charger ce workflow.' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/workflows/[id]
 * Mise à jour dynamique d'un workflow (un seul exemplaire partagé répercuté à tous les bots liés).
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant workflow invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const [{ data: current }, { data: existingLinks }] = await Promise.all([
      db.from('workflows').select('*').eq('id', id).maybeSingle(),
      db.from('workflow_bots').select('bot_id').eq('workflow_id', id)
    ]);
    if (!current) return NextResponse.json({ error: 'Workflow introuvable.' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const patch: Database['public']['Tables']['workflows']['Update'] = { updated_by: admin.id };

    if (typeof body.name === 'string' && body.name.trim()) {
      patch.name = body.name.trim().slice(0, 120);
    }
    if (typeof body.description === 'string') {
      patch.description = body.description.trim().slice(0, 400);
    }
    if (typeof body.enabled === 'boolean') {
      patch.enabled = body.enabled;
    }

    let revAction: 'save_draft' | 'publish' | 'unpublish' | 'update' = 'update';
    if (body.publish_status === 'draft' || body.publish_status === 'published') {
      const nextStatus = normalizePublishStatus(body.publish_status, 'published');
      patch.publish_status = nextStatus;
      if (nextStatus === 'published') {
        patch.published_at = new Date().toISOString();
        patch.published_by = admin.id;
        revAction = 'publish';
      } else {
        revAction = current.publish_status === 'published' ? 'unpublish' : 'save_draft';
      }
    } else if (typeof body.enabled === 'boolean') {
      patch.publish_status = body.enabled ? 'published' : 'draft';
      if (body.enabled) {
        patch.published_at = new Date().toISOString();
        patch.published_by = admin.id;
        revAction = 'publish';
      } else {
        revAction = 'unpublish';
      }
    }

    const nextScope: 'global' | 'scoped' =
      body.scope === 'global'
        ? 'global'
        : body.scope === 'scoped'
          ? 'scoped'
          : current.scope === 'global'
            ? 'global'
            : 'scoped';
    if (body.scope === 'global' || body.scope === 'scoped') {
      patch.scope = nextScope;
    }

    if (body.definition && typeof body.definition === 'object') {
      patch.definition = body.definition as Json;
    }

    const nextEnabled = patch.enabled !== undefined ? patch.enabled : current.enabled;
    const nextDef = (patch.definition ?? current.definition) as Record<string, unknown>;
    if (current.kind === 'visual' && nextEnabled) {
      const check = validateVisualWorkflow({
        ...(nextDef as unknown as VisualWorkflow),
        id: current.id,
        name: (patch.name ?? current.name) as string,
        description: (patch.description ?? current.description) as string,
        enabled: true
      });
      if (!check.canPublish) {
        const msg = check.issues
          .filter((i) => i.severity === 'error')
          .map((i) => `${i.element}: ${i.message}`)
          .join(' · ');
        return NextResponse.json({ error: msg || 'Ce scénario visuel contient des erreurs bloquantes.' }, { status: 400 });
      }
    }

    let updated = current;
    if (Object.keys(patch).length > 0) {
      const res = await db.from('workflows').update(patch).eq('id', id).select('*').single();
      if (res.error || !res.data) throw new Error(res.error?.message ?? 'Mise à jour échouée');
      updated = res.data;
    }

    let finalBotIds = (existingLinks ?? []).map((l) => l.bot_id);
    if (body.scope !== undefined || body.bot_ids !== undefined) {
      const requested = Array.isArray(body.bot_ids) ? body.bot_ids : finalBotIds;
      finalBotIds = await syncResourceBotLinks('workflow_bots', 'workflow_id', id, nextScope, requested);
    }

    const catalogMap = await loadBotsCatalogMap();
    const bots = finalBotIds.map((bid) => catalogMap.get(bid)).filter((b): b is BotScopeSummary => Boolean(b));

    invalidateMultiBrandCache();
    await recordConfigRevision({
      entityType: 'workflow',
      entityId: updated.id,
      entityName: updated.name,
      action: revAction,
      actor: admin,
      summary:
        revAction === 'publish'
          ? 'Parcours publié'
          : revAction === 'unpublish'
            ? 'Parcours repassé en brouillon'
            : revAction === 'save_draft'
              ? 'Brouillon de parcours enregistré'
              : 'Parcours modifié',
      snapshot: { name: updated.name, enabled: updated.enabled, publish_status: updated.publish_status, scope: nextScope }
    });
    return NextResponse.json({
      workflow: {
        ...updated,
        scope: nextScope,
        bot_ids: finalBotIds,
        bots
      }
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/workflows/[id] PATCH]', err);
    return NextResponse.json({ error: 'La mise à jour du workflow a échoué.' }, { status: 500 });
  }
}

/** DELETE /api/admin/workflows/[id] — supprime le workflow et ses liaisons bots. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant workflow invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const { data: existing } = await db.from('workflows').select('id, name').eq('id', id).maybeSingle();
    const { error } = await db.from('workflows').delete().eq('id', id);
    if (error) throw new Error(error.message);

    if (existing) {
      await recordConfigRevision({
        entityType: 'workflow',
        entityId: existing.id,
        entityName: existing.name,
        action: 'delete',
        actor: admin,
        summary: 'Parcours supprimé'
      });
    }

    invalidateMultiBrandCache();
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/workflows/[id] DELETE]', err);
    return NextResponse.json({ error: 'La suppression du workflow a échoué.' }, { status: 500 });
  }
}
