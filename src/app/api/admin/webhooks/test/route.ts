import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { AGENT_RULES, enforce } from '@/lib/rate-limit';
import { safeFetch } from '@/lib/ssrf';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

/** POST /api/admin/webhooks/test — Envoie un ping de test vers l'URL spécifiée avec signature HMAC. */
export async function POST(request: Request) {
  if (origineEtrangere(request)) {
    return NextResponse.json({ error: 'Origine non autorisée' }, { status: 403 });
  }
  let adminId: string;
  try {
    const admin = await requireAdmin();
    adminId = admin.id;
  } catch (err: unknown) {
    const error = err as { status?: number; message?: string };
    return NextResponse.json({ error: error.message ?? 'Accès refusé' }, { status: error.status ?? 403 });
  }

  const limited = await enforce(AGENT_RULES.adminOutbound, request, adminId);
  if (limited) return limited;

  const body = await request.json().catch(() => null);
  const { url, secret, mode } = body ?? {};

  if (!url || typeof url !== 'string' || !url.startsWith('http')) {
    return NextResponse.json({ error: 'URL de webhook invalide' }, { status: 400 });
  }

  if (mode === 'slack') {
    const isDiscord = /discord(?:app)?\.com\/api\/webhooks\//i.test(url);
    const alertText = 'Test de notification Luminae : votre connecteur Slack / Discord est bien opérationnel.';
    try {
      const response = await safeFetch(url, {
        method: 'POST',
        allowHttp: true,
        timeoutMs: 6000,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isDiscord ? { content: alertText } : { text: alertText })
      });
      return NextResponse.json({
        success: response.ok,
        status: response.status,
        statusText: response.statusText,
        error: response.ok ? undefined : `Le serveur distant a répondu avec le statut HTTP ${response.status}`
      });
    } catch (fetchErr: unknown) {
      const error = fetchErr as { message?: string };
      return NextResponse.json({
        success: false,
        error: error.message ?? 'Délai d’attente dépassé ou erreur réseau lors du test.'
      }, { status: 502 });
    }
  }

  const testPayload = {
    event: 'test.ping',
    created_at: new Date().toISOString(),
    platform: 'Luminae 2.0 (Made in France)',
    data: {
      message: 'Ping de test réussi depuis le cockpit d’administration Luminae.',
      timestamp: Date.now()
    }
  };

  const payloadString = JSON.stringify(testPayload);
  const signature = secret
    ? crypto.createHmac('sha256', secret).update(payloadString).digest('hex')
    : '';

  try {
    const response = await safeFetch(url, {
      method: 'POST',
      allowHttp: true,
      timeoutMs: 6000,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Luminae-Webhook-Bot/2.0',
        ...(signature ? { 'X-Luminae-Signature': `sha256=${signature}` } : {}),
        'X-Luminae-Event': 'test.ping'
      },
      body: payloadString
    });

    return NextResponse.json({
      success: response.ok,
      status: response.status,
      statusText: response.statusText,
      error: response.ok ? undefined : `Le serveur distant a répondu avec le statut HTTP ${response.status}`
    });
  } catch (fetchErr: unknown) {
    const error = fetchErr as { message?: string };
    return NextResponse.json({
      success: false,
      error: error.message ?? 'Délai d’attente dépassé ou erreur réseau lors du ping.'
    }, { status: 502 });
  }
}
