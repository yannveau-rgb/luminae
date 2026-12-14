import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { sanitizeRuleAction, sanitizeRuleConditions } from '@/lib/bot-rules-pure';
import { normalizePublishStatus, recordConfigRevision } from '@/lib/revisions';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/admin/rules/[id]
 * Met à jour une règle « Quand -> Alors ».
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const id = (await params).id;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Identifiant de règle invalide.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: existing } = await db.from('bot_rules').select('*').eq('id', id).maybeSingle();
    if (!existing) return NextResponse.json({ error: 'Règle introuvable.' }, { status: 404 });

    const body = await req.json().catch(() => ({}));
    const patch: Record<string, unknown> = { updated_by: admin.id };

    if (typeof body.name === 'string') {
      const cleanName = body.name.trim().slice(0, 80);
      if (!cleanName) return NextResponse.json({ error: 'Le nom de la règle est requis.' }, { status: 400 });
      patch.name = cleanName;
    }
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    if (typeof body.position === 'number' && Number.isFinite(body.position)) {
      patch.position = Math.trunc(body.position);
    }
    if (body.conditions !== undefined) patch.conditions = sanitizeRuleConditions(body.conditions);
    if (body.action !== undefined) patch.action = sanitizeRuleAction(body.action);
    if (typeof body.instructions === 'string') patch.instructions = body.instructions.trim().slice(0, 2000);

    let revAction: 'save_draft' | 'publish' | 'unpublish' | 'update' = 'update';
    if (body.publish_status === 'draft' || body.publish_status === 'published') {
      const nextStatus = normalizePublishStatus(body.publish_status, 'published');
      patch.publish_status = nextStatus;
      if (nextStatus === 'published') {
        patch.published_at = new Date().toISOString();
        patch.published_by = admin.id;
        revAction = 'publish';
      } else {
        revAction = existing.publish_status === 'published' ? 'unpublish' : 'save_draft';
      }
    }

    const { data: updated, error } = await db
      .from('bot_rules')
      .update(patch as any)
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!updated) return NextResponse.json({ error: 'Règle introuvable.' }, { status: 404 });

    await recordConfigRevision({
      entityType: 'rule',
      entityId: updated.id,
      entityName: updated.name,
      action: revAction,
      actor: admin,
      summary:
        revAction === 'publish'
          ? 'Règle publiée'
          : revAction === 'save_draft'
            ? 'Brouillon mis à jour'
            : revAction === 'unpublish'
              ? 'Règle repassée en brouillon'
              : 'Règle modifiée',
      snapshot: {
        name: updated.name,
        enabled: updated.enabled,
        publish_status: updated.publish_status,
        conditions: updated.conditions,
        action: updated.action,
        instructions: updated.instructions
      }
    });

    return NextResponse.json({ rule: updated });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/rules PATCH]', err);
    return NextResponse.json({ error: 'Impossible de mettre à jour la règle.' }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/rules/[id]
 * Supprime une règle.
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const admin = await requireAgent('admin');
    const id = (await params).id;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Identifiant de règle invalide.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: existing } = await db.from('bot_rules').select('id, name').eq('id', id).maybeSingle();
    const { error } = await db.from('bot_rules').delete().eq('id', id);
    if (error) throw new Error(error.message);

    if (existing) {
      await recordConfigRevision({
        entityType: 'rule',
        entityId: existing.id,
        entityName: existing.name,
        action: 'delete',
        actor: admin,
        summary: 'Règle supprimée'
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/rules DELETE]', err);
    return NextResponse.json({ error: 'Impossible de supprimer la règle.' }, { status: 500 });
  }
}
