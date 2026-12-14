import { NextResponse } from 'next/server';
import { AuthError, requireAdmin } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { MAX_ATTACHMENT_BYTES } from '@/lib/storage';
import { verifierSignature } from '@/lib/file-signature';
import { CANNED_MEDIA_MIME } from '@/lib/canned-format';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const maxDuration = 60;

const BUCKET = 'attachments';
const ARTICLE_SIGNED_TTL = 60 * 60 * 24 * 365; // 1 an pour les médias d'articles

/**
 * POST /api/admin/articles/media (multipart/form-data : file)
 * Téléverse une image, un GIF ou une vidéo destinée à illustrer un article
 * d'aide (`articles/{adminId}/...`) et retourne son URL signée prête à insérer en Markdown.
 */
export async function POST(req: Request) {
  try {
    if (origineEtrangere(req)) {
      return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
    }
    const admin = await requireAdmin();
    const form = await req.formData();
    const file = form.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Aucun fichier.' }, { status: 400 });
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return NextResponse.json({ error: 'Fichier trop volumineux (max 10 Mo).' }, { status: 413 });
    }
    const mime = (file.type || '').toLowerCase();
    if (!mime || !CANNED_MEDIA_MIME.has(mime)) {
      return NextResponse.json(
        { error: 'Format non pris en charge (acceptés : PNG, JPG, GIF, WebP, MP4, WebM).' },
        { status: 415 }
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const refus = verifierSignature(mime, bytes);
    if (refus) {
      return NextResponse.json({ error: refus }, { status: 415 });
    }

    const safeName = (file.name || 'media').replace(/[^\w.\-]/g, '_').slice(-80) || 'media';
    const rand = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const storagePath = `articles/${admin.id}/${rand}-${safeName}`;

    const storage = supabaseAdmin().storage.from(BUCKET);
    const { error: upErr } = await storage.upload(storagePath, bytes, { contentType: mime, upsert: false });
    if (upErr) throw new Error(upErr.message);

    const { data: signed } = await storage.createSignedUrl(storagePath, ARTICLE_SIGNED_TTL);

    return NextResponse.json({
      media: {
        storage_path: storagePath,
        file_name: safeName,
        mime_type: mime,
        kind: mime.startsWith('video/') ? 'video' : 'image',
        size_bytes: bytes.byteLength,
        url: signed?.signedUrl ?? null
      }
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/articles/media]', err);
    return NextResponse.json({ error: 'Le téléversement du média a échoué.' }, { status: 500 });
  }
}
