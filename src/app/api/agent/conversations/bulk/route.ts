import { NextResponse } from 'next/server';
import { assertBrandAccess, AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { isUuid } from '@/lib/utils';
import type { Database } from '@/lib/supabase/database.types';

type ConversationUpdate = Database['public']['Tables']['conversations']['Update'];

/**
 * POST /api/agent/conversations/bulk
 * Actions groupées sur un ensemble de conversations (ex: résolution groupée, réouverture).
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));
    const { ids, action, agentId, priority } = body as {
      ids?: string[];
      action?: 'resolve' | 'reopen' | 'assign' | 'priority';
      agentId?: string | null;
      priority?: 'low' | 'normal' | 'urgent';
    };

    if (!Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json({ error: 'Liste de conversations requise.' }, { status: 400 });
    }

    const validIds = ids.filter((id): id is string => typeof id === 'string' && isUuid(id));
    if (validIds.length === 0) {
      return NextResponse.json({ error: 'Aucun identifiant valide fourni.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const { data: targetConvs } = await db
      .from('conversations')
      .select('id, brand_id')
      .in('id', validIds);
    for (const c of targetConvs ?? []) {
      await assertBrandAccess(agent, c.brand_id);
    }

    const now = new Date().toISOString();

    let patch: ConversationUpdate = {};
    if (action === 'resolve' || !action) {
      patch = { status: 'resolved', resolved_at: now, updated_at: now };
    } else if (action === 'reopen') {
      patch = { status: 'assigned', assigned_agent_id: agent.id, resolved_at: null, updated_at: now };
    } else if (action === 'assign') {
      const targetId = agentId && isUuid(agentId) ? agentId : agent.id;
      patch = { status: 'assigned', assigned_agent_id: targetId, resolved_at: null, updated_at: now };
    } else if (action === 'priority' && priority && ['low', 'normal', 'urgent'].includes(priority)) {
      patch = { priority, updated_at: now } as ConversationUpdate;
    } else {
      return NextResponse.json({ error: 'Action groupée non supportée.' }, { status: 400 });
    }

    // Mise à jour groupée en base de données
    const { error: updateErr } = await db
      .from('conversations')
      .update(patch)
      .in('id', validIds);

    if (updateErr) {
      console.error('[bulk-action] update error', updateErr);
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    // Notification broadcast en temps réel pour synchroniser tous les conseillers
    await broadcast('inbox:all', 'inbox:update', {
      ids: validIds,
      action: action ?? 'resolve',
      by_agent_id: agent.id
    });

    await Promise.allSettled(
      validIds.map((id) =>
        broadcast(`conv:${id}`, 'conversation:update', {
          id,
          status: patch.status,
          resolved_at: patch.resolved_at ?? null,
          updated_at: patch.updated_at
        })
      )
    );

    return NextResponse.json({
      success: true,
      count: validIds.length,
      action: action ?? 'resolve'
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[bulk-action]', err);
    return NextResponse.json({ error: 'Échec de l’action groupée.' }, { status: 500 });
  }
}
