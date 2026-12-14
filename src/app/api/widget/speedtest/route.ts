import { NextResponse } from 'next/server';
import { clientIp, enforce, WIDGET_RULES } from '@/lib/rate-limit';

export const runtime = 'edge';
export const preferredRegion = ['cdg1'];
export const dynamic = 'force-dynamic';

/**
 * Bloc pseudo-aléatoire incompressible de 256 Ko généré une seule fois au
 * chargement du module : évite toute boucle CPU lors des téléchargements et
 * permet de diffuser jusqu'à 12 Mo par flux via ReadableStream sans saturer la RAM.
 */
const CHUNK_BYTES = 256 * 1024;
const STATIC_CHUNK = (() => {
  const buf = new Uint8Array(CHUNK_BYTES);
  let seed = 0x9e3779b9;
  for (let i = 0; i < CHUNK_BYTES; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    buf[i] = seed >>> 24;
  }
  return buf;
})();

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 Mo max par requête POST (sous les 4,5 Mo Vercel)

/**
 * Le quota en base (WIDGET_RULES.speedtest) s'applique uniquement sur le ping
 * initial (`first=1`) : les requêtes suivantes utilisent un compteur mémoire
 * par IP sans I/O base pour préserver la précision de la latence et du débit.
 */
const memoryHits = new Map<string, { count: number; resetAt: number }>();
const MEMORY_LIMIT = 180;
const MEMORY_WINDOW_MS = 60_000;

function memoryAllow(req: Request): boolean {
  const now = Date.now();
  if (memoryHits.size > 5000) {
    for (const [k, v] of memoryHits) if (v.resetAt < now) memoryHits.delete(k);
  }
  const ip = clientIp(req);
  const entry = memoryHits.get(ip);
  if (!entry || entry.resetAt < now) {
    memoryHits.set(ip, { count: 1, resetAt: now + MEMORY_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= MEMORY_LIMIT;
}

function tooMany() {
  return NextResponse.json({ error: 'Trop de requêtes de mesure. Réessayez dans un instant.' }, { status: 429 });
}

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  'X-Content-Type-Options': 'nosniff'
} as const;

/**
 * GET /api/widget/speedtest?mode=ping | mode=download&kb=4096
 * POST /api/widget/speedtest (flux montant drainé en streaming, max 3 Mo)
 *
 * Route Edge haute fidélité sans dépendance tierce pour mesurer la latence,
 * la gigue, la perte de paquets et les débits descendant/montant réels.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get('mode') || 'ping';

  if (mode === 'ping' && searchParams.get('first') === '1') {
    const limited = await enforce(WIDGET_RULES.speedtest, req);
    if (limited) return limited;
  } else if (!memoryAllow(req)) {
    return tooMany();
  }

  if (mode === 'download') {
    const rawKb = Number(searchParams.get('kb') || '1024');
    const kb = Number.isFinite(rawKb) ? Math.min(12288, Math.max(64, Math.round(rawKb))) : 1024;
    const totalBytes = kb * 1024;

    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const remaining = totalBytes - sent;
        if (remaining <= 0) {
          controller.close();
          return;
        }
        if (remaining >= CHUNK_BYTES) {
          sent += CHUNK_BYTES;
          controller.enqueue(STATIC_CHUNK);
        } else {
          sent += remaining;
          controller.enqueue(STATIC_CHUNK.subarray(0, remaining));
        }
      }
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(totalBytes),
        'Content-Encoding': 'identity'
      }
    });
  }

  return NextResponse.json(
    { ok: true },
    {
      headers: {
        ...NO_STORE_HEADERS,
        'Server-Timing': 'edge;dur=0'
      }
    }
  );
}

export async function POST(req: Request) {
  if (!memoryAllow(req)) return tooMany();

  const contentLenHeader = Number(req.headers.get('content-length') || '0');
  if (Number.isFinite(contentLenHeader) && contentLenHeader > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: 'Charge de test trop volumineuse (max 3 Mo).' }, { status: 413 });
  }

  try {
    const t0 = performance.now();
    let bytes = 0;
    if (req.body) {
      const reader = req.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            bytes += value.byteLength;
            if (bytes > MAX_UPLOAD_BYTES) {
              await reader.cancel().catch(() => {});
              return NextResponse.json({ error: 'Charge de test trop volumineuse (max 3 Mo).' }, { status: 413 });
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const buf = await req.arrayBuffer();
      bytes = buf.byteLength;
      if (bytes > MAX_UPLOAD_BYTES) {
        return NextResponse.json({ error: 'Charge de test trop volumineuse (max 3 Mo).' }, { status: 413 });
      }
    }

    const rxMs = Math.max(1, Math.round(performance.now() - t0));
    return NextResponse.json(
      { ok: true, bytes, rxMs },
      { headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json({ error: 'Erreur de mesure montante.' }, { status: 400 });
  }
}
