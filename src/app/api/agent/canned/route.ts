import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { sanitizeHtml } from '@/lib/sanitize';
import { decodeCannedContent, encodeCannedContent, validateCannedMedia } from '@/lib/canned-format';
import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * GET /api/agent/canned
 * Réponses prédéfinies visibles par l'agent : toutes les « partagées » + ses
 * propres réponses « personnelles ». Triées par dossier puis raccourci, avec
 * URLs signées pour les médias (photos, GIFs, vidéos) éventuellement joints.
 */
export async function GET() {
  try {
    const agent = await requireAgent();
    const db = supabaseAdmin();
    const { data, error } = await db
      .from('canned_responses')
      .select('*')
      .or(`visibility.eq.shared,agent_id.eq.${agent.id}`)
      .order('folder', { ascending: true })
      .order('shortcode', { ascending: true });
    if (error) throw new Error(error.message);

    const rows = data ?? [];
    const decoded = rows.map((row) => ({ row, parsed: decodeCannedContent(row.content) }));
    const allPaths = Array.from(
      new Set(decoded.flatMap((d) => d.parsed.media.map((m) => m.storage_path)))
    );

    const urlByPath = new Map<string, string>();
    if (allPaths.length > 0) {
      const { data: signed } = await db.storage.from('attachments').createSignedUrls(allPaths, 3600);
      for (const s of signed ?? []) {
        if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl);
      }
    }

    const enriched = decoded.map(({ row, parsed }) => ({
      ...row,
      media: parsed.media.map((m) => ({ ...m, url: urlByPath.get(m.storage_path) ?? null }))
    }));

    return NextResponse.json({ canned: enriched });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[agent/canned]', err);
    return NextResponse.json({ error: 'Impossible de charger les réponses.' }, { status: 500 });
  }
}

/**
 * POST /api/agent/canned — créer une réponse prédéfinie (texte riche + médias).
 *  - « personnelle » : n'importe quel agent (rattachée à lui).
 *  - « partagée » : réservée aux admins.
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));
    const title = (body.title ?? '').toString().trim().slice(0, 120);
    const rawContent = (body.content ?? '').toString().trim();
    const safeHtml = rawContent ? sanitizeHtml(rawContent).slice(0, 8000) : '';
    const media = validateCannedMedia(body.media);
    const content = encodeCannedContent(safeHtml, media);
    const shortcode = (body.shortcode ?? '').toString().trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    const folder = (body.folder ?? '').toString().trim().slice(0, 60) || 'Général';
    const visibility = body.visibility === 'shared' ? 'shared' : 'personal';

    if (!title || !shortcode || (!safeHtml && media.length === 0)) {
      return NextResponse.json({ error: 'Titre, raccourci et contenu (texte ou média) sont requis.' }, { status: 400 });
    }
    if (visibility === 'shared' && agent.role !== 'admin') {
      return NextResponse.json({ error: 'Seul un admin peut créer une réponse partagée.' }, { status: 403 });
    }

    const { data, error } = await supabaseAdmin()
      .from('canned_responses')
      .insert({
        title,
        content,
        shortcode,
        folder,
        visibility,
        agent_id: visibility === 'shared' ? null : agent.id
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ canned: data });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[agent/canned]', err);
    return NextResponse.json({ error: 'La réponse n’a pas pu être créée.' }, { status: 500 });
  }
}
