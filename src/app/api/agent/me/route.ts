import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';

const DEFAULT_NOTIFICATION_PREFS = {
  mute_when_offline: true,
  browser: true,
  sound: true,
  escalation: true,
  visitor_message: true,
  new_message: true,
  assigned: true,
  mention: true
};

function normalizeNotificationPrefs(raw: unknown): typeof DEFAULT_NOTIFICATION_PREFS {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const visitorMessage =
    typeof obj.visitor_message === 'boolean'
      ? obj.visitor_message
      : typeof obj.new_message === 'boolean'
        ? obj.new_message
        : DEFAULT_NOTIFICATION_PREFS.visitor_message;
  const newMessage =
    typeof obj.new_message === 'boolean' ? obj.new_message : visitorMessage;
  return {
    mute_when_offline: typeof obj.mute_when_offline === 'boolean' ? obj.mute_when_offline : DEFAULT_NOTIFICATION_PREFS.mute_when_offline,
    browser: typeof obj.browser === 'boolean' ? obj.browser : DEFAULT_NOTIFICATION_PREFS.browser,
    sound: typeof obj.sound === 'boolean' ? obj.sound : DEFAULT_NOTIFICATION_PREFS.sound,
    escalation: typeof obj.escalation === 'boolean' ? obj.escalation : DEFAULT_NOTIFICATION_PREFS.escalation,
    visitor_message: visitorMessage,
    new_message: newMessage,
    assigned: typeof obj.assigned === 'boolean' ? obj.assigned : DEFAULT_NOTIFICATION_PREFS.assigned,
    mention: typeof obj.mention === 'boolean' ? obj.mention : DEFAULT_NOTIFICATION_PREFS.mention
  };
}

/**
 * GET /api/agent/me
 * Profil de l'agent connecté (statut en ligne/hors ligne + préférences de notifications) + liste de l'équipe.
 */
export async function GET() {
  try {
    const agent = await requireAgent();
    const db = supabaseAdmin();

    const [selfRes, teamRes] = await Promise.all([
      db.from('agents').select('id, is_online, silent_mode, notification_prefs').eq('id', agent.id).maybeSingle(),
      db.from('agents').select('id, full_name, role, is_online').order('full_name')
    ]);

    let isOnline = true;
    let silentMode = false;
    let notificationPrefs = { ...DEFAULT_NOTIFICATION_PREFS };

    if (!selfRes.error && selfRes.data) {
      const d = selfRes.data as any;
      isOnline = d.is_online !== false;
      silentMode = Boolean(d.silent_mode);
      notificationPrefs = normalizeNotificationPrefs(d.notification_prefs);
    } else {
      const fbSelf = await db
        .from('agents')
        .select('id, silent_mode, notification_prefs')
        .eq('id', agent.id)
        .maybeSingle();
      if (fbSelf.data) {
        const d = fbSelf.data as any;
        silentMode = Boolean(d.silent_mode);
        notificationPrefs = normalizeNotificationPrefs(d.notification_prefs);
      }
    }

    let team: any[] = teamRes.data ?? [];
    if (teamRes.error) {
      const fb = await db.from('agents').select('id, full_name, role').order('full_name');
      team = (fb.data ?? []).map((t) => ({ ...t, is_online: true }));
    }

    return NextResponse.json({
      agent: {
        ...agent,
        is_online: isOnline,
        silent_mode: silentMode,
        notification_prefs: notificationPrefs
      },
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
 *  - basculer son statut `is_online` (En ligne / Hors ligne)
 *  - configurer ses préférences de notifications (`notification_prefs`, `silent_mode`)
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

    if (typeof body.silent_mode === 'boolean') {
      updates.silent_mode = body.silent_mode;
    }

    if (body.notification_prefs && typeof body.notification_prefs === 'object') {
      updates.notification_prefs = normalizeNotificationPrefs(body.notification_prefs);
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
        // Repli gracieux si la migration 0021 (`is_online`) n'est pas encore exécutée
        const fallbackUpdates = { ...updates };
        delete fallbackUpdates.is_online;
        delete fallbackUpdates.status_updated_at;
        if (Object.keys(fallbackUpdates).length > 0) {
          const { error: fbErr } = await db.from('agents').update(fallbackUpdates as any).eq('id', agent.id);
          if (fbErr) return NextResponse.json({ error: fbErr.message }, { status: 500 });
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
      const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
      if (!currentPassword) {
        return NextResponse.json(
          { error: 'Veuillez saisir votre mot de passe actuel pour confirmer ce changement.' },
          { status: 400 }
        );
      }
      if (!agent.auth_user_id) {
        return NextResponse.json(
          { error: 'Identifiant d’authentification introuvable pour ce compte.' },
          { status: 400 }
        );
      }
      const verifyClient = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } }
      );
      const { error: verifyErr } = await verifyClient.auth.signInWithPassword({
        email: agent.email,
        password: currentPassword
      });
      if (verifyErr) {
        return NextResponse.json(
          { error: 'Le mot de passe actuel est incorrect.' },
          { status: 403 }
        );
      }
      const { error: authErr } = await db.auth.admin.updateUserById(agent.auth_user_id, { password: pwd });
      if (authErr) {
        return NextResponse.json({ error: authErr.message }, { status: 400 });
      }
      passwordUpdated = true;
    }

    return NextResponse.json({
      ok: true,
      is_online: typeof body.is_online === 'boolean' ? body.is_online : undefined,
      silent_mode: typeof body.silent_mode === 'boolean' ? body.silent_mode : undefined,
      notification_prefs: updates.notification_prefs ?? undefined,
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
