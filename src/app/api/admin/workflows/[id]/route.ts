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
    await requireAgent('admin');
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant workflow invalide.' }, { status: 400 });

    const db = supabaseAdmin();
    const [{ data: current }, { data: existingLinks }] = await Promise.all([
      db.from('workflows').select('*').eq('id', id).maybeSingle(),
      db.from('workflow_bots').select('bot_id').eq('workflow_id', id)
    ]);
    if (!current) return NextResponse.json({ error: 'Workflow introuvable.' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const patch: Database['public']['Tables']['workflows']['Update'] = {};

    if (typeof body.name === 'string' && body.name.trim()) {
      patch.name = body.name.trim().slice(0, 120);
    }
    if (typeof body.description === 'string') {
      patch.description = body.description.trim().slice(0, 400);
    }
    if (typeof body.enabled === 'boolean') {
      patch.enabled = body.enabled;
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
    await requireAgent('admin');
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Identifiant workflow invalide.' }, { status: 400 });

    const { error } = await supabaseAdmin().from('workflows').delete().eq('id', id);
    if (error) throw new Error(error.message);

    invalidateMultiBrandCache();
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/workflows/[id] DELETE]', err);
    return NextResponse.json({ error: 'La suppression du workflow a échoué.' }, { status: 500 });
  }
}
