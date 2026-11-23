import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { enforce } from '@/lib/rate-limit';
import { constantTimeCompare } from '@/lib/timing-safe';

function verifyOwnerPassword(email: string, password: string): boolean {
  if (!email || !password || password.length > 128) return false;
  const cleanEmail = email.trim().toLowerCase();

  const envEmail = (process.env.SEED_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const envPassword = process.env.SEED_ADMIN_PASSWORD ?? '';
  if (envEmail && envPassword && cleanEmail === envEmail) {
    return constantTimeCompare(password, envPassword);
  }

  return false;
}

/**
 * POST /api/auth/sync
 * Synchronise de manière sécurisée le compte administrateur défini par les
 * variables d'environnement serveur (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`).
 */
export async function POST(req: Request) {
  // Bootstrap opt-in : fermé par défaut en production. Activer uniquement le temps
  // d'initialiser le premier administrateur (`AUTH_SYNC_ENABLED=true`).
  if ((process.env.AUTH_SYNC_ENABLED ?? '').trim().toLowerCase() !== 'true') {
    return NextResponse.json({ error: 'Introuvable.' }, { status: 404 });
  }

  const limited = await enforce({ action: 'auth_sync', limit: 5, windowSeconds: 600 }, req);
  if (limited) return limited;

  const body = await req.json().catch(() => ({}));
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!verifyOwnerPassword(email, password)) {
    return NextResponse.json({ error: 'Identifiants invalides.' }, { status: 401 });
  }

  try {
    const db = supabaseAdmin();
    const { data: existingAgent } = await db
      .from('agents')
      .select('id, auth_user_id')
      .eq('email', email)
      .maybeSingle();

    let existingAuthId: string | null = existingAgent?.auth_user_id ?? null;
    if (existingAuthId) {
      const { data: byId } = await db.auth.admin.getUserById(existingAuthId);
      if (!byId?.user) existingAuthId = null;
    }

    let authUserId: string;
    if (existingAuthId) {
      const { data: updated, error: updErr } = await db.auth.admin.updateUserById(existingAuthId, {
        password,
        email_confirm: true,
        ban_duration: 'none'
      });
      if (updErr || !updated?.user) {
        return NextResponse.json({ error: updErr?.message ?? 'Échec de mise à jour Auth.' }, { status: 500 });
      }
      authUserId = updated.user.id;
    } else {
      const { data: created, error: createErr } = await db.auth.admin.createUser({
        email,
        password,
        email_confirm: true
      });
      if (createErr || !created?.user) {
        return NextResponse.json({ error: createErr?.message ?? 'Échec de création Auth.' }, { status: 500 });
      }
      authUserId = created.user.id;
    }

    if (existingAgent) {
      await db
        .from('agents')
        .update({
          auth_user_id: authUserId,
          role: 'admin',
          email
        })
        .eq('id', existingAgent.id);
    } else {
      await db.from('agents').insert({
        auth_user_id: authUserId,
        email,
        full_name: 'Administrateur',
        role: 'admin'
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Erreur interne.' },
      { status: 500 }
    );
  }
}
