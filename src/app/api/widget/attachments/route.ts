import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { ALLOWED_MIME, uploadAttachment } from '@/lib/storage';
import { verifierSignature } from '@/lib/file-signature';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';

export const maxDuration = 60;

/** Limite de taille pour un visiteur public : 5 Mo. */
const VISITOR_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/**
 * POST /api/widget/attachments  (multipart/form-data : file, token, conversationId)
 * Téléverse une pièce jointe envoyée par un visiteur dans le bucket privé
 * (vérification MIME + signature binaire + quota fail-closed) et renvoie son descripteur.
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get('file');
    const token = (form.get('token') ?? '').toString().trim();
    const conversationId = (form.get('conversationId') ?? '').toString().trim();

    if (!isUuid(token) || !isUuid(conversationId)) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.attachment, req, token);
    if (limited) return limited;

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

    const db = supabaseAdmin();
    const { data: visitor } = await db
      .from('visitors')
      .upsert({ token, last_seen_at: new Date().toISOString() }, { onConflict: 'token' })
      .select('id')
      .single();
    if (!visitor) {
      return NextResponse.json({ error: 'Visiteur introuvable.' }, { status: 404 });
    }

    // Contrôle IDOR : si la conversation existe déjà, elle doit appartenir à ce visiteur.
    const { data: conv } = await db
      .from('conversations')
      .select('id, visitor_id')
      .eq('id', conversationId)
      .maybeSingle();
    if (conv && conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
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
