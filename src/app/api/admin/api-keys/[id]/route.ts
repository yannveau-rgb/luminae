import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getDefaultOrganization } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';

/**
 * DELETE /api/admin/api-keys/[id]
 * Révoque une clé API (révocation logique immédiate via revoked_at).
 */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    await requireAdmin();
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Identifiant invalide.' }, { status: 400 });
    }
    const org = await getDefaultOrganization();
    if (!org) {
      return NextResponse.json({ error: 'Organisation introuvable.' }, { status: 404 });
    }

    const { data, error } = await supabaseAdmin()
      .from('api_keys')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', id)
      .eq('organization_id', org.id)
      .select('id, revoked_at')
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) {
      return NextResponse.json({ error: 'Clé introuvable.' }, { status: 404 });
    }

    return NextResponse.json({ ok: true, id: data.id, revoked_at: data.revoked_at });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Impossible de révoquer la clé API.' }, { status: 500 });
  }
}
