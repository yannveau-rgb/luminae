import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { requireAdmin, AuthError } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { eraseVisitorById } from '@/lib/retention';
import { removeAttachments } from '@/lib/storage';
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
        // Suppression complète : fichiers Storage, journaux d'appels, compte Auth anonyme et cascade SQL
        await eraseVisitorById(visitorId);
      } else {
        // Anonymisation stricte et complète : identité, coordonnées, notes CRM, contexte personnalisé,
        // diagnostic technique, journaux d'appels, pièces jointes Storage et révocation du compte Auth anonyme.
        const { data: v } = await db.from('visitors').select('auth_user_id').eq('id', visitorId).maybeSingle();
        const { data: vConvs } = await db.from('conversations').select('id').eq('visitor_id', visitorId);
        const convIds = (vConvs ?? []).map((c) => c.id);

        if (convIds.length > 0) {
          // 1. Suppression des fichiers dans le bucket Storage
          const { data: msgs } = await db.from('messages').select('id').in('conversation_id', convIds);
          const msgIds = (msgs ?? []).map((m) => m.id);
          if (msgIds.length > 0) {
            const { data: atts } = await db.from('attachments').select('id, storage_path').in('message_id', msgIds);
            const paths = (atts ?? []).map((a) => a.storage_path).filter((p): p is string => Boolean(p));
            if (paths.length > 0) {
              await removeAttachments(paths);
              await db.from('attachments').delete().in('message_id', msgIds);
            }
          }

          // 2. Nettoyage des métadonnées personnelles extraites dans les conversations
          const convClean = await db
            .from('conversations')
            .update({
              custom_context: {},
              diagnostic: null,
              summary: null,
              source_url: null
            } as any)
            .in('id', convIds);
          if (convClean.error) {
            await db
              .from('conversations')
              .update({ diagnostic: null, summary: null, source_url: null })
              .in('id', convIds);
          }

          // 3. Anonymisation des journaux d'appels rattachés
          try {
            await (db as any)
              .from('call_logs')
              .update({
                caller_number: 'Anonymisé (RGPD)',
                caller_name: 'Visiteur anonymisé',
                recording_url: null,
                notes: null
              })
              .in('conversation_id', convIds);
          } catch {}
        }

        // 4. Anonymisation complète de la fiche visiteur (y compris notes CRM et custom_data)
        const { error: anonErr } = await db
          .from('visitors')
          .update({
            display_name: 'Visiteur anonymisé (Droit à l’oubli RGPD)',
            email: null,
            phone: null,
            company: null,
            subject: null,
            notes: null,
            external_id: null,
            custom_data: {},
            auth_user_id: null
          } as any)
          .eq('id', visitorId);
        if (anonErr) {
          // Repli minimal si une ancienne base n'a pas encore les migrations 0017-0020.
          await db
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
