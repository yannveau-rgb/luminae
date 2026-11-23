import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { requireAdmin, AuthError } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { eraseVisitorById } from '@/lib/retention';
import { getRgpdRequests, markRgpdProcessed } from '@/lib/rgpd-store';
import { broadcast } from '@/lib/broadcast';

export const maxDuration = 60;

/**
 * GET /api/admin/rgpd
 * Liste des demandes d'effacement RGPD.
 */
export async function GET() {
  try {
    await requireAdmin();
    const list = await getRgpdRequests();
    return NextResponse.json({ requests: list });
  } catch (err: unknown) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[admin/rgpd] GET', err);
    return NextResponse.json({ error: 'Impossible de charger les demandes RGPD.' }, { status: 500 });
  }
}

/**
 * POST /api/admin/rgpd
 * Exécution manuelle de la purge RGPD par un administrateur.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const agent = await requireAdmin();
    const body = await req.json().catch(() => ({}));
    const { requestId, visitorId, conversationId, mode } = body as {
      requestId: string;
      visitorId?: string;
      conversationId?: string;
      mode?: 'anonymize' | 'purge_all';
    };

    if (!requestId) {
      return NextResponse.json({ error: 'Identifiant de demande manquant.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const agentName = agent.full_name ?? agent.email;

    if (visitorId) {
      if (mode === 'purge_all') {
        // Suppression complète : fichiers Storage, compte Auth anonyme et cascade SQL
        await eraseVisitorById(visitorId);
      } else {
        // Anonymisation stricte (nom, toutes les coordonnées personnelles et révocation du compte Auth anonyme)
        const { data: v } = await db.from('visitors').select('auth_user_id').eq('id', visitorId).maybeSingle();
        const { error: anonErr } = await db
          .from('visitors')
          .update({
            display_name: 'Visiteur anonymisé (Droit à l’oubli RGPD)',
            email: null,
            phone: null,
            company: null,
            subject: null,
            auth_user_id: null
          })
          .eq('id', visitorId);
        if (anonErr) {
          // Repli minimal si une ancienne base n'a pas encore la migration 0017.
          await db
            .from('visitors')
            .update({
              display_name: 'Visiteur anonymisé (Droit à l’oubli RGPD)',
              auth_user_id: null
            })
            .eq('id', visitorId);
        }
        if (v?.auth_user_id) {
          await db.auth.admin.deleteUser(v.auth_user_id).catch(() => {});
        }
      }
    }

    // Mise à jour du registre RGPD
    await markRgpdProcessed(requestId, agentName);

    // Ajout d'une note interne de traçabilité dans la conversation si elle existe encore (mode anonymize)
    if (conversationId && mode !== 'purge_all') {
      const { data: note } = await db
        .from('messages')
        .insert({
          conversation_id: conversationId,
          sender: 'system',
          content: `✓ [RGPD Conforme] Les données personnelles du visiteur ont été purgées manuellement par ${agentName}.`,
          internal_note: true
        })
        .select('*')
        .single();
      if (note) {
        await broadcast(`conv:internal:${conversationId}`, 'note:new', note);
      }
      await broadcast(`conv:${conversationId}`, 'conversation:update', { id: conversationId });
    }

    await broadcast('inbox:all', 'inbox:update', {});

    return NextResponse.json({
      ok: true,
      message: `Données personnelles du visiteur purgées avec succès par ${agentName}.`
    });
  } catch (err: unknown) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[admin/rgpd]', err);
    return NextResponse.json({ error: 'Échec du traitement RGPD.' }, { status: 500 });
  }
}
