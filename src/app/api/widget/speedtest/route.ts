import { NextResponse } from 'next/server';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * GET /api/widget/speedtest?mode=ping | mode=download&kb=512
 * POST /api/widget/speedtest (upload binaire borné à 512 Ko)
 *
 * Route légère de mesure de latence (ping), débit descendant et débit montant
 * directement dans la fenêtre du widget (zéro service tiers, Cache-Control: no-store).
 */
export async function GET(req: Request) {
  const limited = await enforce(WIDGET_RULES.cobrowse, req, 'speedtest');
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const mode = searchParams.get('mode') || 'ping';

  if (mode === 'download') {
    const rawKb = Number(searchParams.get('kb') || '512');
    const kb = Number.isFinite(rawKb) ? Math.min(1024, Math.max(64, Math.round(rawKb))) : 512;
    const size = kb * 1024;
    // Motif pseudo-aléatoire déterministe (incompressible par gzip/brotli pour une vraie mesure)
    const buf = new Uint8Array(size);
    let seed = 0x9e3779b9;
    for (let i = 0; i < size; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      buf[i] = seed >>> 24;
    }
    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(size),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        'Content-Encoding': 'identity'
      }
    });
  }

  return NextResponse.json(
    { ok: true, t: Date.now() },
    { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
  );
}

export async function POST(req: Request) {
  const limited = await enforce(WIDGET_RULES.cobrowse, req, 'speedtest');
  if (limited) return limited;

  try {
    const buf = await req.arrayBuffer();
    if (buf.byteLength > 1024 * 1024) {
      return NextResponse.json({ error: 'Charge de test trop volumineuse (max 1 Mo).' }, { status: 413 });
    }
    return NextResponse.json(
      { ok: true, bytes: buf.byteLength, t: Date.now() },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
    );
  } catch {
    return NextResponse.json({ error: 'Erreur de mesure montante.' }, { status: 400 });
  }
}
