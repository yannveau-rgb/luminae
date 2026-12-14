import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { origineEtrangere } from '@/lib/csrf';
import { sanitizeHtml } from '@/lib/sanitize';
import { encodeCannedContent } from '@/lib/canned-format';
import { normalizeShortcode } from '@/lib/canned-import';
import { supabaseAdmin } from '@/lib/supabase/admin';

type DuplicateStrategy = 'skip' | 'overwrite' | 'rename';

/**
 * POST /api/agent/canned/import
 * Importe en masse des réponses rapides (CSV/JSON/Markdown parsés côté client ou texte).
 * - `visibility: 'shared'` réservé aux administrateurs.
 * - `duplicateStrategy`: 'skip' | 'overwrite' | 'rename'.
 */
export async function POST(req: Request) {
  if (origineEtrangere(req)) {
    return NextResponse.json({ error: 'Origine non autorisée.' }, { status: 403 });
  }
  try {
    const agent = await requireAgent();
    const body = await req.json().catch(() => ({}));

    const visibility = body?.visibility === 'shared' ? 'shared' : 'personal';
    if (visibility === 'shared' && agent.role !== 'admin') {
      return NextResponse.json({ error: 'Seul un administrateur peut importer des réponses partagées.' }, { status: 403 });
    }

    const duplicateStrategy: DuplicateStrategy =
      body?.duplicateStrategy === 'overwrite' || body?.duplicateStrategy === 'rename'
        ? body.duplicateStrategy
        : 'skip';

    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (rawItems.length === 0 || rawItems.length > 500) {
      return NextResponse.json(
        { error: 'Fournissez entre 1 et 500 réponses rapides à importer.' },
        { status: 400 }
      );
    }

    const db = supabaseAdmin();

    // Charge les réponses existantes dans le périmètre cible (partagé ou personnel à l'agent).
    let existingQ = db.from('canned_responses').select('id, shortcode');
    if (visibility === 'shared') {
      existingQ = existingQ.eq('visibility', 'shared').is('agent_id', null);
    } else {
      existingQ = existingQ.eq('agent_id', agent.id);
    }
    const { data: existingRows, error: existingErr } = await existingQ;
    if (existingErr) throw new Error(existingErr.message);

    const existingByShortcode = new Map<string, string>();
    for (const r of existingRows ?? []) {
      existingByShortcode.set(r.shortcode.toLowerCase(), r.id);
    }

    let imported = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (let i = 0; i < rawItems.length; i++) {
      const raw = rawItems[i];
      if (!raw || typeof raw !== 'object') {
        skipped++;
        continue;
      }
      const r = raw as Record<string, unknown>;
      const title = String(r.title ?? '').trim().slice(0, 120);
      const safeHtml = sanitizeHtml(String(r.content ?? '').trim()).slice(0, 8000);
      const content = encodeCannedContent(safeHtml, []);
      const folder = String(r.folder ?? '').trim().slice(0, 60) || 'Import';
      let shortcode = normalizeShortcode(String(r.shortcode ?? ''), title);

      if (!title || !content) {
        errors.push(`Ligne ${i + 1} ignorée : titre ou contenu invalide.`);
        skipped++;
        continue;
      }

      const existingId = existingByShortcode.get(shortcode);
      if (existingId) {
        if (duplicateStrategy === 'skip') {
          skipped++;
          continue;
        }
        if (duplicateStrategy === 'overwrite') {
          const { error: upErr } = await db
            .from('canned_responses')
            .update({ title, folder, content })
            .eq('id', existingId);
          if (upErr) {
            errors.push(`/${shortcode} : ${upErr.message}`);
            skipped++;
          } else {
            updated++;
          }
          continue;
        }
        // 'rename'
        const base = shortcode;
        let suffix = 2;
        while (existingByShortcode.has(shortcode) && suffix < 100) {
          const sfx = `_${suffix}`;
          shortcode = `${base.slice(0, 40 - sfx.length)}${sfx}`;
          suffix++;
        }
      }

      const { data: inserted, error: insErr } = await db
        .from('canned_responses')
        .insert({
          title,
          shortcode,
          folder,
          content,
          visibility,
          agent_id: visibility === 'shared' ? null : agent.id
        })
        .select('id, shortcode')
        .single();

      if (insErr || !inserted) {
        errors.push(`/${shortcode} : ${insErr?.message ?? 'insertion impossible'}`);
        skipped++;
      } else {
        existingByShortcode.set(inserted.shortcode.toLowerCase(), inserted.id);
        imported++;
      }
    }

    return NextResponse.json({
      ok: true,
      imported,
      updated,
      skipped,
      errors: errors.slice(0, 15)
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[agent/canned/import]', err);
    return NextResponse.json({ error: 'L’importation des réponses rapides a échoué.' }, { status: 500 });
  }
}
