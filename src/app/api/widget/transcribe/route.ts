import { NextResponse } from 'next/server';
import { transcribeAudio, chatCompletion } from '@/lib/mistral';
import { buildDictationCleanupMessages } from '@/lib/ai-prompts';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';

export const maxDuration = 60;

/** Taille maximale d'un enregistrement (~2 min), bornée aussi côté client. */
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/**
 * POST /api/widget/transcribe
 * Dictée vocale du visiteur (authentifiée sur le bot du visiteur via X-Luminae-Context).
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData().catch(() => null);
    const audio = form?.get('audio');
    const rawToken = form?.get('token');
    const token = typeof rawToken === 'string' ? rawToken : '';
    const contextToken = typeof form?.get('contextToken') === 'string' ? (form.get('contextToken') as string) : null;
    if (!isUuid(token) || !(audio instanceof Blob) || audio.size === 0) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    // Quota AVANT tout travail : cette route déclenche deux complétions payantes.
    const limited = await enforce(WIDGET_RULES.transcribe, req, token);
    if (limited) return limited;

    const auth = await authenticateWidgetAction({ req, token, contextToken });
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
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
      return NextResponse.json({ text: '' });
    }

    let text = raw;
    try {
      const cleaned = await chatCompletion(buildDictationCleanupMessages(raw), {
        temperature: 0.1,
        maxTokens: 700,
        botId: auth.ctx.botId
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
