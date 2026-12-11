import { NextResponse } from 'next/server';
import { ALLOWED_MIME, uploadAttachment } from '@/lib/storage';
import { verifierSignature } from '@/lib/file-signature';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';

export const maxDuration = 60;

/** Limite de taille pour un visiteur public : 5 Mo. */
const VISITOR_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/**
 * POST /api/widget/attachments
 * Téléverse une pièce jointe envoyée par un visiteur dans le bucket privé.
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get('file');
    const token = (form.get('token') ?? '').toString().trim();
    const conversationId = (form.get('conversationId') ?? '').toString().trim();
    const contextToken = (form.get('contextToken') ?? '').toString().trim();

    if (!isUuid(token) || !isUuid(conversationId)) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.attachment, req, token);
    if (limited) return limited;

    const auth = await authenticateWidgetAction({
      req,
      token,
      contextToken: contextToken || null,
      conversationId
    });
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Aucun fichier.' }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: 'Le fichier est vide.' }, { status: 400 });
    }
    if (file.size > VISITOR_MAX_ATTACHMENT_BYTES) {
      return NextResponse.json({ error: 'Fichier trop volumineux (max 5 Mo).' }, { status: 413 });
    }
    if (!file.type || !ALLOWED_MIME.has(file.type)) {
      return NextResponse.json({ error: 'Type de fichier non autorisé.' }, { status: 415 });
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const refus = verifierSignature(file.type, bytes);
    if (refus) {
      return NextResponse.json({ error: refus }, { status: 415 });
    }

    const descriptor = await uploadAttachment(conversationId, {
      name: file.name || 'fichier',
      type: file.type,
      bytes
    });

    return NextResponse.json({ attachment: descriptor });
  } catch (err) {
    console.error('[widget/attachments]', err);
    return NextResponse.json({ error: 'Le téléversement a échoué.' }, { status: 500 });
  }
}
