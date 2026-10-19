import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { transcribeAudio, chatCompletion } from '@/lib/mistral';
import { buildDictationCleanupMessages } from '@/lib/ai-prompts';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';

export const maxDuration = 60;

/** Taille maximale d'un enregistrement (~2 min), bornée aussi côté client. */
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/**
 * POST /api/widget/transcribe
 * Dictée vocale du visiteur : l'enregistrement est transcrit par Mistral
 * (Voxtral, données traitées en UE), puis nettoyé par une passe LLM (ponctuation,
 * majuscules, hésitations, commandes de mise en forme). L'audio n'est jamais
 * conservé. Renvoie `{ text }`.
 *
 * Le token visiteur (émis par /api/widget/session) est exigé et doit correspondre
 * à un visiteur connu : la route déclenche deux appels IA payants, elle ne doit
 * pas devenir un service de transcription ouvert. Quota fail-closed.
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData().catch(() => null);
    const audio = form?.get('audio');
    const rawToken = form?.get('token');
    const token = typeof rawToken === 'string' ? rawToken : '';
    if (!isUuid(token) || !(audio instanceof Blob) || audio.size === 0) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    // Quota AVANT tout travail : cette route déclenche deux complétions payantes.
    const limited = await enforce(WIDGET_RULES.transcribe, req, token);
    if (limited) return limited;

    // Le token doit correspondre à un visiteur existant (pas un UUID arbitraire).
    const db = supabaseAdmin();
    const { data: visitor } = await db.from('visitors').select('id').eq('token', token).maybeSingle();
    if (!visitor) {
      return NextResponse.json({ error: 'Session introuvable.' }, { status: 404 });
    }

    if (audio.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: 'Enregistrement trop long (2 minutes maximum).' }, { status: 413 });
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
      console.warn('[widget/transcribe] nettoyage IA', e);
    }

    return NextResponse.json({ text });
  } catch (err) {
    console.error('[widget/transcribe]', err);
    return NextResponse.json({ error: 'Transcription impossible.' }, { status: 500 });
  }
}
