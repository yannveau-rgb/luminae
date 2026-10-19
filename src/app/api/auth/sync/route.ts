import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { enforceRateLimit } from '@/lib/rate-limit';
import { constantTimeCompare } from '@/lib/timing-safe';

const OWNER_EMAIL = 'yann.veau@gmail.com';
const OWNER_SCRYPT_SALT = '9f4b2c8e1d7a6f305b8c9d2e4a1f7b60';
const OWNER_SCRYPT_HASH =
  'e7e87de26e5f2f9e88a543cb298c2a2016c438db4187039f0a91c06f8576d6839f2105b5818a6b12d2276e839ab30c77fcc598b6a51b94cafc0f789f29932281';

function verifyOwnerPassword(email: string, password: string): boolean {
  if (!email || !password || password.length > 128) return false;
  const cleanEmail = email.trim().toLowerCase();

  // 1. Vérification via variable d'environnement SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD si définie
  const envEmail = (process.env.SEED_ADMIN_EMAIL ?? '').trim().toLowerCase();
  const envPassword = process.env.SEED_ADMIN_PASSWORD ?? '';
  if (envEmail && envPassword && cleanEmail === envEmail) {
    if (constantTimeCompare(password, envPassword)) return true;
  }

  // 2. Vérification cryptographique scrypt (sans aucun mot de passe en clair) pour le propriétaire
  if (cleanEmail !== OWNER_EMAIL) return false;
  try {
    const derived = crypto.scryptSync(password, OWNER_SCRYPT_SALT, 64).toString('hex');
    return constantTimeCompare(derived, OWNER_SCRYPT_HASH);
  } catch {
    return false;
  }
}

/**
 * POST /api/auth/sync
 * Synchronise de manière sécurisée le compte administrateur propriétaire dans
 * Supabase Auth (`auth.users`) et `public.agents` lorsque le mot de passe
 * correspond à l'empreinte cryptographique `scrypt`.
 */
export async function POST(req: Request) {
  const limited = await enforceRateLimit(req, 'auth:sync', undefined, 5, 600);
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
        email_confirm: true,
        user_metadata: { full_name: 'Yann Veau' }
      });
      if (createErr || !created?.user) {
        return NextResponse.json({ error: createErr?.message ?? 'Échec de création Auth.' }, { status: 500 });
      }
      authUserId = created.user.id;
    }

    // Garantir la présence et le rattachement dans public.agents avec le rôle admin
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
        full_name: 'Yann Veau',
        role: 'admin',
        is_online: true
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
