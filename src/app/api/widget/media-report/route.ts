import { NextResponse } from 'next/server';
import { runBotAfterDiagnostic } from '@/lib/bot-engine';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';
import type { BotDiagnosticAction } from '@/lib/ai-prompts';

export const maxDuration = 60;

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
    const { token, contextToken, conversationId, report, speedTest, declined } = body as {
      token?: string;
      contextToken?: string;
      conversationId?: string;
      /** Le visiteur a refusé un test ou une prise en main : seule une note interne est créée. */
      declined?: 'media' | 'speed' | 'diagnostic' | 'quick_assist' | 'screenshot';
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
      speedTest?: {
        pingMs?: number;
        jitterMs?: number;
        downloadMbps?: number;
        uploadMbps?: number;
        connectionType?: string;
        verdict?: string;
        packetLossPct?: number;
        serverLabel?: string;
      };
    };

    if (!isUuid(token) || !isUuid(conversationId) || (!report && !speedTest && !declined)) {
      return NextResponse.json({ error: 'Rapport invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.diagnostic, req, token);
    if (limited) return limited;

    const auth = await authenticateWidgetAction({
      req,
      token,
      contextToken,
      conversationId,
      requireExistingConversation: true
    });
    if (!auth.ok || !auth.conversation) {
      return NextResponse.json(
        { error: auth.ok ? 'Conversation introuvable.' : auth.error },
        { status: auth.ok ? 404 : auth.status }
      );
    }
    const db = supabaseAdmin();
    const conv = auth.conversation;

    const lines: string[] = [];

    if (declined) {
      const what =
        declined === 'media'
          ? 'le test Micro & Caméra'
          : declined === 'speed'
            ? 'le test de débit'
            : declined === 'quick_assist'
              ? 'la prise en main à distance (Assistance rapide Windows)'
              : declined === 'screenshot'
                ? 'la capture d’écran'
                : 'le partage du diagnostic technique';
      lines.push(`Le visiteur a refusé ${what}.`);
    } else if (speedTest && typeof speedTest === 'object') {
      const ping = typeof speedTest.pingMs === 'number' && Number.isFinite(speedTest.pingMs) ? Math.round(speedTest.pingMs) : null;
      const jitter = typeof speedTest.jitterMs === 'number' && Number.isFinite(speedTest.jitterMs) ? Math.round(speedTest.jitterMs) : null;
      const down =
        typeof speedTest.downloadMbps === 'number' && Number.isFinite(speedTest.downloadMbps)
          ? speedTest.downloadMbps >= 100
            ? Math.round(speedTest.downloadMbps)
            : Number(speedTest.downloadMbps.toFixed(1))
          : null;
      const up =
        typeof speedTest.uploadMbps === 'number' && Number.isFinite(speedTest.uploadMbps)
          ? speedTest.uploadMbps >= 100
            ? Math.round(speedTest.uploadMbps)
            : Number(speedTest.uploadMbps.toFixed(1))
          : null;
      const loss =
        typeof speedTest.packetLossPct === 'number' && Number.isFinite(speedTest.packetLossPct) && speedTest.packetLossPct > 0
          ? Math.round(speedTest.packetLossPct)
          : null;
      const verdict = typeof speedTest.verdict === 'string' ? speedTest.verdict.slice(0, 40) : '';
      const connType = typeof speedTest.connectionType === 'string' ? speedTest.connectionType.slice(0, 36) : '';
      const srv = typeof speedTest.serverLabel === 'string' ? speedTest.serverLabel.trim().slice(0, 40) : '';

      lines.push('Rapport Test de débit internet :');
      if (verdict) lines.push(`• Qualité audio/visio : ${verdict}`);
      lines.push(
        `• Débit descendant : ${down !== null ? `${down} Mbps` : 'N/A'} · Montant : ${up !== null ? `${up} Mbps` : 'N/A'}`
      );
      lines.push(
        `• Latence (ping) : ${ping !== null ? `${ping} ms` : 'N/A'}${jitter !== null ? ` · Gigue : ${jitter} ms` : ''}${loss !== null ? ` · Perte : ${loss} %` : ''}${connType ? ` · Réseau : ${connType}` : ''}${srv ? ` · Serveur : ${srv}` : ''}`
      );
    } else if (report) {
      const mics = cleanList(report.mics);
      const cams = cleanList(report.cams);
      const permLabel = (p?: string) =>
        p === 'granted' ? 'Autorisé' : p === 'denied' ? 'Bloqué' : p === 'prompt' ? 'À demander' : 'Inconnu';

      lines.push('Rapport Test Micro & Caméra :');
      lines.push(
        `• Micro : ${permLabel(report.micPermission)} (${mics.length} détecté${mics.length > 1 ? 's' : ''})${
          report.activeMic ? ` · Sélectionné : ${String(report.activeMic).slice(0, 80)}` : ''
        }${report.audioDetected ? ' · Son capté' : ''}`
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

    if (conv.status === 'bot') {
      const diagKind: BotDiagnosticAction | null =
        speedTest || declined === 'speed'
          ? 'speed_test'
          : report || declined === 'media'
            ? 'media_test'
            : declined === 'diagnostic'
              ? 'technical_diagnostic'
              : null;
      if (diagKind) {
        await runBotAfterDiagnostic({
          conversationId: conv.id,
          kind: diagKind,
          reportText: lines.join('\n'),
          declined: Boolean(declined)
        }).catch((e) => console.error('[widget/media-report] continuation bot', e));
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[widget/media-report]', err);
    return NextResponse.json({ error: 'Impossible d’enregistrer le rapport.' }, { status: 500 });
  }
}
