import { NextResponse } from 'next/server';
import { requireAgent, AuthError } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { transcribeAudio, chatCompletion } from '@/lib/mistral';
import { buildDictationCleanupMessages } from '@/lib/ai-prompts';
import { enforce, AGENT_RULES } from '@/lib/rate-limit';

export const maxDuration = 60;

/**
 * Taille maximale d'un enregistrement. Aligné sur la limite de corps des
 * fonctions serverless (~4,5 Mo sur Vercel) — la dictée est de toute façon
 * bornée à 2 minutes côté client. Protège aussi la mémoire et le coût Mistral.
 */
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/**
 * POST /api/agent/transcribe
 * Dictée vocale « gérée par IA » : l'enregistrement est transcrit par Mistral
 * (Voxtral, données traitées en UE), puis nettoyé par une passe LLM (ponctuation,
 * majuscules, hésitations, commandes de mise en forme). L'audio n'est jamais
 * conservé. Renvoie `{ text }`.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    await requireAgent();

    const limited = await enforce(AGENT_RULES.transcribe, req);
    if (limited) return limited;

    const form = await req.formData().catch(() => null);
    const audio = form?.get('audio');
    if (!(audio instanceof Blob) || audio.size === 0) {
      return NextResponse.json({ error: 'Aucun enregistrement reçu.' }, { status: 400 });
    }
    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: 'Enregistrement trop volumineux (4 Mo maximum).' }, { status: 413 });
    }

    const type = (audio.type || '').toLowerCase();
    if (!type.startsWith('audio/') && type !== 'video/webm') {
      return NextResponse.json({ error: 'Format audio non pris en charge.' }, { status: 415 });
    }
    const filename = type.includes('mp4') ? 'dictee.mp4' : type.includes('ogg') ? 'dictee.ogg' : 'dictee.webm';

    const raw = await transcribeAudio(audio, filename);
    if (!raw) {
      // Silence ou parole inaudible : pas une erreur, juste aucun texte.
      return NextResponse.json({ text: '' });
    }

    // Nettoyage IA (best-effort). En cas d'échec, on renvoie la transcription brute.
    let text = raw;
    try {
      const cleaned = await chatCompletion(buildDictationCleanupMessages(raw), {
        temperature: 0.1,
        maxTokens: 700
      });
      if (cleaned) text = cleaned;
    } catch (e) {
      console.warn('[agent/transcribe] nettoyage IA', e);
    }

    return NextResponse.json({ text });
  } catch (err: unknown) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/transcribe]', err);
    return NextResponse.json({ error: 'Transcription impossible.' }, { status: 500 });
  }
}
