import { NextResponse } from 'next/server';
import { authenticateApiKey } from '@/lib/api-keys';
import { cleanIdentityString, sanitizeCustomMetadata } from '@/lib/profiles';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/v1/visitors/[id]
 * Met à jour les coordonnées et métadonnées d'un visiteur depuis un outil externe (CRM, ERP).
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiKey(req, 'visitors:write');
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await params;
  if (!isUuid(id)) {
    return NextResponse.json({ error: 'Identifiant visiteur invalide.' }, { status: 400 });
  }

  const db = supabaseAdmin();
  const { data: existing } = await db
    .from('visitors')
    .select('id, brand_id, custom_data')
    .eq('id', id)
    .maybeSingle();

  if (!existing || !auth.key.allowedBrandIds.includes(existing.brand_id)) {
    return NextResponse.json({ error: 'Visiteur introuvable.' }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Corps JSON invalide.' }, { status: 400 });
  }

  const update: Record<string, unknown> = {};
  if ('display_name' in body) {
    const clean = cleanIdentityString(body.display_name, 60, { stripUndefinedTokens: true });
    if (clean) update.display_name = clean;
  }
  if ('email' in body) {
    const clean = cleanIdentityString(body.email, 80).toLowerCase();
    update.email = clean || null;
  }
  if ('phone' in body) {
    const clean = cleanIdentityString(body.phone, 30);
    update.phone = clean || null;
  }
  if ('company' in body) {
    const clean = cleanIdentityString(body.company, 60);
    update.company = clean || null;
  }
  if ('external_id' in body) {
    const clean = cleanIdentityString(body.external_id, 80);
    update.external_id = clean || null;
  }
  if ('notes' in body && typeof body.notes === 'string') {
    update.notes = body.notes.trim().slice(0, 2000) || null;
  }
  if ('custom_data' in body && body.custom_data && typeof body.custom_data === 'object') {
    const prevMeta =
      (existing as any).custom_data && typeof (existing as any).custom_data === 'object'
        ? ((existing as any).custom_data as Record<string, unknown>)
        : {};
    const nextMeta = sanitizeCustomMetadata({ ...prevMeta, ...(body.custom_data as Record<string, unknown>) });
    update.custom_data = nextMeta;
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'Aucun champ valide à mettre à jour.' }, { status: 400 });
  }

  const { data: updated, error } = await db
    .from('visitors')
    .update(update as any)
    .eq('id', existing.id)
    .select('id, display_name, email, phone, company, external_id, notes, first_seen_at, last_seen_at')
    .single();

  if (error || !updated) {
    return NextResponse.json({ error: error?.message ?? 'Échec de mise à jour.' }, { status: 500 });
  }

  return NextResponse.json({ visitor: updated });
}
