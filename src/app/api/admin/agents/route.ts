import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';
import type { Database, Json } from '@/lib/supabase/database.types';

type AgentUpdate = Database['public']['Tables']['agents']['Update'];

/** GET /api/admin/agents — équipe (admin uniquement) avec accès marques. */
export async function GET() {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();
    const [{ data: agents }, { data: agentBrands }] = await Promise.all([
      db
        .from('agents')
        .select('id, email, full_name, role, avatar_url, silent_mode, notification_prefs, brand_access_scope, created_at')
        .order('created_at', { ascending: true }),
      db.from('agent_brands').select('agent_id, brand_id')
    ]);
    const brandMap = new Map<string, string[]>();
    for (const row of agentBrands ?? []) {
      const list = brandMap.get(row.agent_id) ?? [];
      list.push(row.brand_id);
      brandMap.set(row.agent_id, list);
    }
    const items = (agents ?? []).map((a) => ({
      ...a,
      brand_access_scope: a.brand_access_scope ?? 'all',
      brand_ids: brandMap.get(a.id) ?? []
    }));
    return NextResponse.json({ agents: items });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: 'Impossible de charger l’équipe.' }, { status: 500 });
  }
}

/** POST /api/admin/agents — création d'un membre (agent ou admin). */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const { email, password, full_name, role, brand_access_scope, brand_ids } = body as {
      email?: string;
      password?: string;
      full_name?: string;
      role?: string;
      brand_access_scope?: string;
      brand_ids?: unknown;
    };

    const cleanEmail = email?.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return NextResponse.json({ error: 'Adresse e-mail invalide.' }, { status: 400 });
    }
    if (!password || password.length < 8) {
      return NextResponse.json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' }, { status: 400 });
    }
    const cleanRole = role === 'admin' ? 'admin' : 'agent';
    const cleanName = full_name?.trim().slice(0, 80) || null;

    const adminClient = supabaseAdmin();

    // Vérifier d'abord que l'agent n'existe pas déjà dans public.agents
    const { data: existingAgent } = await adminClient
      .from('agents')
      .select('id')
      .eq('email', cleanEmail)
      .maybeSingle();
    if (existingAgent) {
      return NextResponse.json({ error: 'Un agent avec cette adresse e-mail existe déjà.' }, { status: 409 });
    }

    let authUserId: string | null = null;

    const { data: createdAuth, error: createAuthErr } = await adminClient.auth.admin.createUser({
      email: cleanEmail,
      password,
      email_confirm: true,
      user_metadata: { full_name: cleanName }
    });

    if (createAuthErr) {
      // Si le compte auth existe déjà, parcours paginé (car les sessions anonymes visiteurs créent des lignes dans auth.users)
      let foundId: string | null = null;
      for (let page = 1; page <= 10; page++) {
        const { data: userList } = await adminClient.auth.admin.listUsers({ page, perPage: 500 });
        const users = userList?.users ?? [];
        const match = users.find((u) => u.email?.toLowerCase() === cleanEmail);
        if (match) {
          foundId = match.id;
          break;
        }
        if (users.length < 500) break;
      }

      if (foundId) {
        authUserId = foundId;
        await adminClient.auth.admin.updateUserById(foundId, {
          password,
          email_confirm: true,
          user_metadata: { full_name: cleanName }
        });
      } else {
        return NextResponse.json({ error: createAuthErr.message }, { status: 400 });
      }
    } else {
      authUserId = createdAuth.user.id;
    }

    const cleanScope =
      cleanRole === 'admin' ? 'all' : brand_access_scope === 'restricted' ? 'restricted' : 'all';
    const cleanBrandIds = Array.isArray(brand_ids)
      ? Array.from(new Set(brand_ids.filter((b): b is string => typeof b === 'string' && isUuid(b))))
      : [];

    const { data: agent, error: insertErr } = await adminClient
      .from('agents')
      .insert({
        auth_user_id: authUserId,
        email: cleanEmail,
        full_name: cleanName,
        role: cleanRole,
        brand_access_scope: cleanScope
      })
      .select('id, email, full_name, role, avatar_url, silent_mode, notification_prefs, brand_access_scope, created_at')
      .single();

    if (insertErr) {
      if (insertErr.code === '23505') {
        return NextResponse.json({ error: 'Un agent avec cette adresse e-mail existe déjà.' }, { status: 409 });
      }
      throw new Error(insertErr.message);
    }

    if (cleanScope === 'restricted' && cleanBrandIds.length > 0 && agent) {
      await adminClient
        .from('agent_brands')
        .insert(cleanBrandIds.map((bid) => ({ agent_id: agent.id, brand_id: bid })));
    }

    return NextResponse.json({ agent: { ...agent, brand_ids: cleanScope === 'restricted' ? cleanBrandIds : [] } }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/agents] POST error:', err);
    return NextResponse.json({ error: 'Impossible de créer le membre.' }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/agents — édition d'un membre : nom, mode silencieux,
 * préférences de notification, rôle.
 */
export async function PATCH(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const admin = await requireAgent('admin');
    const body = await req.json().catch(() => ({}));
    const { id, full_name, silent_mode, notification_prefs, role, brand_access_scope, brand_ids } = body as {
      id?: string;
      full_name?: string;
      silent_mode?: boolean;
      notification_prefs?: Record<string, boolean>;
      role?: string;
      brand_access_scope?: string;
      brand_ids?: unknown;
    };
    if (!id) return NextResponse.json({ error: 'Agent manquant.' }, { status: 400 });

    const patch: AgentUpdate = {};
    if (typeof full_name === 'string') patch.full_name = full_name.trim().slice(0, 80) || null;
    if (typeof silent_mode === 'boolean') patch.silent_mode = silent_mode;
    if (notification_prefs && typeof notification_prefs === 'object') {
      const prefs: Record<string, boolean> = {};
      for (const key of [
        'assigned',
        'new_message',
        'mention',
        'visitor_message',
        'escalation',
        'browser',
        'sound',
        'mute_when_offline'
      ]) {
        if (key in notification_prefs || ['assigned', 'new_message', 'mention'].includes(key)) {
          prefs[key] = notification_prefs[key] !== false;
        }
      }
      if ('new_message' in prefs) {
        prefs.visitor_message = prefs.new_message;
      }
      patch.notification_prefs = prefs as unknown as Json;
    }
    if (role === 'admin' || role === 'agent') {
      if (id === admin.id && role !== 'admin') {
        return NextResponse.json({ error: 'Vous ne pouvez pas vous retirer le rôle admin.' }, { status: 400 });
      }
      patch.role = role;
      if (role === 'admin') patch.brand_access_scope = 'all';
    }
    if ((brand_access_scope === 'all' || brand_access_scope === 'restricted') && patch.role !== 'admin') {
      patch.brand_access_scope = brand_access_scope;
    }

    const db = supabaseAdmin();
    const { data: agent, error } = await db
      .from('agents')
      .update(patch)
      .eq('id', id)
      .select('id, email, full_name, role, avatar_url, silent_mode, notification_prefs, brand_access_scope, created_at')
      .single();
    if (error) throw new Error(error.message);

    if (Array.isArray(brand_ids) || patch.brand_access_scope === 'all') {
      await db.from('agent_brands').delete().eq('agent_id', id);
      const validIds = Array.isArray(brand_ids)
        ? Array.from(new Set(brand_ids.filter((b): b is string => typeof b === 'string' && isUuid(b))))
        : [];
      if (agent.brand_access_scope === 'restricted' && validIds.length > 0) {
        await db.from('agent_brands').insert(validIds.map((bid) => ({ agent_id: id, brand_id: bid })));
      }
    }

    const { data: currentLinks } = await db.from('agent_brands').select('brand_id').eq('agent_id', id);
    return NextResponse.json({
      agent: {
        ...agent,
        brand_ids: (currentLinks ?? []).map((r) => r.brand_id)
      }
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/agents] PATCH error:', err);
    return NextResponse.json({ error: 'La mise à jour a échoué.' }, { status: 500 });
  }
}

/** DELETE /api/admin/agents — suppression d'un membre de l'équipe et de son compte. */
export async function DELETE(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const admin = await requireAgent('admin');
    const { searchParams } = new URL(req.url);
    const body = await req.json().catch(() => ({}));
    const id = searchParams.get('id') || (body as { id?: string }).id;

    if (!id) return NextResponse.json({ error: 'Agent manquant.' }, { status: 400 });

    if (id === admin.id) {
      return NextResponse.json({ error: 'Vous ne pouvez pas supprimer votre propre compte.' }, { status: 400 });
    }

    const adminClient = supabaseAdmin();
    const { data: targetAgent, error: fetchErr } = await adminClient
      .from('agents')
      .select('id, email, role, auth_user_id')
      .eq('id', id)
      .single();

    if (fetchErr || !targetAgent) {
      return NextResponse.json({ error: 'Membre introuvable.' }, { status: 404 });
    }

    // Empêcher la suppression du dernier administrateur
    if (targetAgent.role === 'admin') {
      const { count } = await adminClient
        .from('agents')
        .select('*', { count: 'exact', head: true })
        .eq('role', 'admin');
      if ((count ?? 0) <= 1) {
        return NextResponse.json(
          { error: 'Impossible de supprimer le dernier administrateur de la plateforme.' },
          { status: 400 }
        );
      }
    }

    // 1. Suppression dans public.agents
    const { error: delErr } = await adminClient.from('agents').delete().eq('id', id);
    if (delErr) throw new Error(delErr.message);

    // 2. Suppression dans auth.users si lié
    if (targetAgent.auth_user_id) {
      await adminClient.auth.admin.deleteUser(targetAgent.auth_user_id).catch((e) => {
        console.warn('[admin/agents] suppression auth ignorée ou déjà effectuée:', e);
      });
    }

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/agents] DELETE error:', err);
    return NextResponse.json({ error: 'La suppression a échoué.' }, { status: 500 });
  }
}