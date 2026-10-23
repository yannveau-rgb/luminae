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
  // Bootstrap : une fois le premier administrateur créé, cette route n'a plus
  // de raison d'accepter des identifiants. `AUTH_SYNC_ENABLED=false` la ferme
  // sans redéploiement de code (SEC-N4). Valeur par défaut : ouverte, pour ne
  // pas casser une installation neuve.
  if ((process.env.AUTH_SYNC_ENABLED ?? '').trim().toLowerCase() === 'false') {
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
    const { data: usersList, error: listErr } = await db.auth.admin.listUsers({
      page: 1,
      perPage: 500
    });
    if (listErr) {
      return NextResponse.json({ error: 'Erreur de lecture Supabase Auth.' }, { status: 500 });
    }

    const existingAuthUser = (usersList?.users ?? []).find(
      (u) => (u.email ?? '').trim().toLowerCase() === email
    );

    let authUserId: string;
    if (existingAuthUser) {
      const { data: updated, error: updErr } = await db.auth.admin.updateUserById(existingAuthUser.id, {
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

    const { data: existingAgent } = await db
      .from('agents')
      .select('id')
      .ilike('email', email)
      .maybeSingle();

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
