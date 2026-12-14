import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { buildIceServers } from '@/lib/turn-server';

/**
 * GET /api/agent/turn
 * Configuration ICE (STUN + TURN à identifiants éphémères) pour le conseiller.
 * Les identifiants TURN ne sont plus embarqués dans le bundle client.
 */
export async function GET() {
  try {
    await requireAgent();
    return NextResponse.json({ iceServers: buildIceServers() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/turn]', err);
    return NextResponse.json({ error: 'Configuration réseau indisponible.' }, { status: 500 });
  }
}
