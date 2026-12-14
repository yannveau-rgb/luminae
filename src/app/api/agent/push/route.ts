import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { validateSafeUrl } from '@/lib/ssrf';
import {
  getVapidPublicKey,
  isWebPushConfigured,
  sendWebPush,
  validateSubscriptionKeys
} from '@/lib/web-push';

function isMissingPushTableError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = (err.message ?? '').toLowerCase();
  return err.code === '42P01' || err.code === 'PGRST205' || msg.includes('push_subscriptions');
}

/**
 * GET /api/agent/push
 * Indique si Web Push VAPID est configuré sur le serveur, expose la clé publique
 * et retourne le nombre d'appareils enregistrés pour l'agent connecté.
 */
export async function GET() {
  try {
    const agent = await requireAgent();
    const configured = isWebPushConfigured();
    const publicKey = getVapidPublicKey();

    const db = supabaseAdmin();
    const { count, error } = await db
      .from('push_subscriptions')
      .select('id', { count: 'exact', head: true })
      .eq('agent_id', agent.id);

    if (error) {
      if (isMissingPushTableError(error)) {
        return NextResponse.json({
          configured,
          publicKey,
          deviceCount: 0,
          migrationPending: true
        });
      }
      throw new Error(error.message);
    }

    return NextResponse.json({
      configured,
      publicKey,
      deviceCount: count ?? 0,
      migrationPending: false
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/push GET]', err);
    return NextResponse.json({ error: 'Impossible de vérifier le statut Web Push.' }, { status: 500 });
  }
}

/**
 * POST /api/agent/push
 * - `{ action: 'test', endpoint? }` : envoie une vraie notification Push serveur de test.
 * - `{ endpoint, keys: { p256dh, auth } }` : enregistre ou met à jour l'abonnement de cet appareil.
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }

  try {
    const agent = await requireAgent();
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const db = supabaseAdmin();

    if (body.action === 'test') {
      if (!isWebPushConfigured()) {
        return NextResponse.json(
          { error: 'Clés VAPID non configurées sur le serveur (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY).' },
          { status: 503 }
        );
      }

      const filterEndpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
      let query = db
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth')
        .eq('agent_id', agent.id);
      if (filterEndpoint) {
        query = query.eq('endpoint', filterEndpoint);
      }
      const { data: subs, error: subErr } = await query;
      if (subErr) {
        if (isMissingPushTableError(subErr)) {
          return NextResponse.json(
            { error: 'La table push_subscriptions n’est pas encore migrée en base (0026).' },
            { status: 503 }
          );
        }
        throw new Error(subErr.message);
      }

      if (!subs || subs.length === 0) {
        return NextResponse.json(
          { error: 'Aucun appareil abonné au push pour ce compte.' },
          { status: 404 }
        );
      }

      const results = await Promise.all(
        subs.map((sub) =>
          sendWebPush(
            { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
            {
              title: 'Luminae · Test push mobile',
              body: 'Les alertes en arrière-plan et écran verrouillé sont opérationnelles sur cet appareil.',
              url: '/inbox',
              tag: 'luminae-push-test'
            }
          ).then((res) => ({ sub, res }))
        )
      );

      const goneIds = results.filter((r) => r.res.gone).map((r) => r.sub.id);
      if (goneIds.length > 0) {
        await db.from('push_subscriptions').delete().in('id', goneIds);
      }

      const sent = results.filter((r) => r.res.ok).length;
      const failed = results.length - sent;
      const firstError = results.find((r) => !r.res.ok)?.res.error;

      return NextResponse.json({
        ok: sent > 0,
        sent,
        failed,
        goneCleaned: goneIds.length,
        error: sent === 0 ? firstError || 'Échec de l’envoi push.' : undefined
      });
    }

    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
    const keys =
      body.keys && typeof body.keys === 'object' && !Array.isArray(body.keys)
        ? (body.keys as Record<string, unknown>)
        : {};
    const p256dh = typeof keys.p256dh === 'string' ? keys.p256dh.trim() : '';
    const auth = typeof keys.auth === 'string' ? keys.auth.trim() : '';

    if (!endpoint || !p256dh || !auth) {
      return NextResponse.json({ error: 'Abonnement push incomplet.' }, { status: 400 });
    }
    if (!validateSubscriptionKeys(p256dh, auth)) {
      return NextResponse.json({ error: 'Clés de chiffrement push invalides.' }, { status: 400 });
    }

    const urlCheck = await validateSafeUrl(endpoint, { allowHttp: false });
    if (!urlCheck.safe) {
      return NextResponse.json({ error: urlCheck.reason || 'Endpoint push refusé.' }, { status: 400 });
    }

    const ua = (req.headers.get('user-agent') ?? '').slice(0, 240) || null;
    const nowIso = new Date().toISOString();

    const { error } = await db.from('push_subscriptions').upsert(
      {
        agent_id: agent.id,
        endpoint,
        p256dh,
        auth,
        user_agent: ua,
        updated_at: nowIso
      },
      { onConflict: 'endpoint' }
    );

    if (error) {
      if (isMissingPushTableError(error)) {
        return NextResponse.json(
          { error: 'Migration push_subscriptions (0026) manquante en base.' },
          { status: 503 }
        );
      }
      throw new Error(error.message);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/push POST]', err);
    return NextResponse.json({ error: 'Impossible d’enregistrer l’abonnement push.' }, { status: 500 });
  }
}

/**
 * DELETE /api/agent/push
 * Supprime un abonnement Web Push (ou tous les appareils de l'agent si aucun endpoint fourni).
 */
export async function DELETE(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }

  try {
    const agent = await requireAgent();
    const body = (await req.json().catch(() => ({}))) as { endpoint?: string };
    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';

    const db = supabaseAdmin();
    let query = db.from('push_subscriptions').delete().eq('agent_id', agent.id);
    if (endpoint) {
      query = query.eq('endpoint', endpoint);
    }
    const { error } = await query;
    if (error && !isMissingPushTableError(error)) {
      throw new Error(error.message);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/push DELETE]', err);
    return NextResponse.json({ error: 'Impossible de supprimer l’abonnement push.' }, { status: 500 });
  }
}
