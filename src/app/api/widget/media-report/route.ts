import { NextResponse } from 'next/server';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';

function cleanList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 12);
}

/**
 * POST /api/widget/media-report
 * Enregistre le rapport du test Micro & Caméra effectué localement par le visiteur
 * et le publie dans la timeline interne du conseiller (aucun flux audio/vidéo envoyé).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, conversationId, report } = body as {
      token?: string;
      conversationId?: string;
      report?: {
        micPermission?: string;
        camPermission?: string;
        mics?: unknown;
        cams?: unknown;
        activeMic?: string;
        activeCam?: string;
        audioDetected?: boolean;
        error?: string;
        browser?: string;
      };
    };

    if (!isUuid(token) || !isUuid(conversationId) || !report || typeof report !== 'object') {
      return NextResponse.json({ error: 'Rapport média invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.cobrowse, req, token);
    if (limited) return limited;

    const db = supabaseAdmin();
    const [{ data: visitor }, { data: conv }] = await Promise.all([
      db.from('visitors').select('id').eq('token', token).maybeSingle(),
      db.from('conversations').select('id, visitor_id').eq('id', conversationId).maybeSingle()
    ]);

    if (!visitor || !conv || conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    const mics = cleanList(report.mics);
    const cams = cleanList(report.cams);
    const permLabel = (p?: string) =>
      p === 'granted' ? 'Autorisé' : p === 'denied' ? 'Bloqué' : p === 'prompt' ? 'À demander' : 'Inconnu';

    const lines: string[] = ['🎙️ Rapport Test Micro & Caméra :'];
    lines.push(
      `• Micro : ${permLabel(report.micPermission)} (${mics.length} détecté${mics.length > 1 ? 's' : ''})${
        report.activeMic ? ` · Sélectionné : ${String(report.activeMic).slice(0, 80)}` : ''
      }${report.audioDetected ? ' · Signal vocal capté ✓' : ''}`
    );
    if (mics.length > 0) {
      lines.push(`  Liste micros : ${mics.join(' | ')}`);
    }
    lines.push(
      `• Caméra : ${permLabel(report.camPermission)} (${cams.length} détectée${cams.length > 1 ? 's' : ''})${
        report.activeCam ? ` · Sélectionnée : ${String(report.activeCam).slice(0, 80)}` : ''
      }`
    );
    if (cams.length > 0) {
      lines.push(`  Liste caméras : ${cams.join(' | ')}`);
    }
    if (typeof report.error === 'string' && report.error.trim()) {
      lines.push(`• Erreur navigateur : ${report.error.trim().slice(0, 180)}`);
    }

    const { data: sysMsg } = await db
      .from('messages')
      .insert({
        conversation_id: conv.id,
        sender: 'system',
        content: lines.join('\n'),
        internal_note: true
      })
      .select('*')
      .single();

    if (sysMsg) {
      await broadcast(`conv:internal:${conv.id}`, 'note:new', sysMsg);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[widget/media-report]', err);
    return NextResponse.json({ error: 'Impossible d’enregistrer le rapport.' }, { status: 500 });
  }
}
