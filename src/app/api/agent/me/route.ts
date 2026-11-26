import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * GET /api/agent/me
 * Profil de l'agent connecté (avec statut en ligne/hors ligne) + liste de l'équipe.
 */
export async function GET() {
  try {
    const agent = await requireAgent();
    const db = supabaseAdmin();

    const [selfRes, teamRes] = await Promise.all([
      db.from('agents').select('id, is_online').eq('id', agent.id).maybeSingle(),
      db.from('agents').select('id, full_name, role, is_online').order('full_name')
    ]);

    const isOnline = selfRes.error ? true : (selfRes.data as any)?.is_online !== false;
    let team: any[] = teamRes.data ?? [];
    if (teamRes.error) {
      const fb = await db.from('agents').select('id, full_name, role').order('full_name');
      team = (fb.data ?? []).map((t) => ({ ...t, is_online: true }));
    }

    return NextResponse.json({
      agent: { ...agent, is_online: isOnline },
      team
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/me]', err);
    return NextResponse.json({ error: 'Impossible de charger le profil.' }, { status: 500 });
  }
}

/**
 * PATCH /api/agent/me
 * Permet à tout conseiller (agent ou admin) de :
 *  - basculer son statut `is_online` (En ligne / Hors ligne — impacte le routage & la hotline)
 *  - modifier son nom affiché (`full_name`)
 *  - modifier son propre mot de passe (`password`)
 */
export async function PATCH(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAgent();
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const updates: Record<string, unknown> = {};

    if (typeof body.is_online === 'boolean') {
      updates.is_online = body.is_online;
      updates.status_updated_at = new Date().toISOString();
    }

    if (typeof body.full_name === 'string') {
      const cleanName = body.full_name.trim().slice(0, 80);
      if (cleanName.length < 2) {
        return NextResponse.json({ error: 'Le nom doit contenir au moins 2 caractères.' }, { status: 400 });
      }
      updates.full_name = cleanName;
    }

    if (Object.keys(updates).length > 0) {
      const { error } = await db.from('agents').update(updates as any).eq('id', agent.id);
      if (error) {
        // Repli si la migration 0021 (is_online) n'est pas encore exécutée
        if ('full_name' in updates && Object.keys(updates).length > 1) {
          await db.from('agents').update({ full_name: updates.full_name as string }).eq('id', agent.id);
        } else if (!('is_online' in updates)) {
          return NextResponse.json({ error: error.message }, { status: 500 });
        }
      }
    }

    let passwordUpdated = false;
    if (typeof body.password === 'string' && body.password.trim().length > 0) {
      const pwd = body.password.trim();
      if (pwd.length < 8) {
        return NextResponse.json(
          { error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' },
          { status: 400 }
        );
      }
      const { error: authErr } = await db.auth.admin.updateUserById(agent.id, { password: pwd });
      if (authErr) {
        return NextResponse.json({ error: authErr.message }, { status: 400 });
      }
      passwordUpdated = true;
    }

    return NextResponse.json({
      ok: true,
      is_online: typeof body.is_online === 'boolean' ? body.is_online : undefined,
      full_name: typeof updates.full_name === 'string' ? updates.full_name : undefined,
      password_updated: passwordUpdated
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/me PATCH]', err);
    return NextResponse.json({ error: 'Impossible de mettre à jour votre profil.' }, { status: 500 });
  }
}
