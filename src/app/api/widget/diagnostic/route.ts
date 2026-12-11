import { NextResponse } from 'next/server';
import { runBotAfterDiagnostic } from '@/lib/bot-engine';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sanitizeDiagnostic } from '@/lib/support-helpers';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';
import type { Json } from '@/lib/supabase/database.types';

export const maxDuration = 60;

/**
 * POST /api/widget/diagnostic
 * Enregistre un instantané de diagnostic technique (console JS + erreurs réseau + écran)
 * envoyé volontairement par le visiteur, assaini côté serveur (RGPD).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, contextToken, conversationId, diagnostic } = body as {
      token?: string;
      contextToken?: string;
      conversationId?: string;
      diagnostic?: unknown;
    };

    if (!isUuid(token) || !isUuid(conversationId)) {
      return NextResponse.json({ error: 'Requête de diagnostic invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.diagnostic, req, token);
    if (limited) return limited;

    const clean = sanitizeDiagnostic(diagnostic);
    if (!clean) {
      return NextResponse.json({ error: 'Données de diagnostic invalides.' }, { status: 400 });
    }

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

    // Préserver d'éventuels accusés de lecture stockés dans `diagnostic._receipts`.
    const { data: existingConv } = await db
      .from('conversations')
      .select('diagnostic')
      .eq('id', conv.id)
      .maybeSingle();
    const existingDiag =
      existingConv?.diagnostic && typeof existingConv.diagnostic === 'object' && !Array.isArray(existingConv.diagnostic)
        ? (existingConv.diagnostic as Record<string, unknown>)
        : null;
    const diagPayload: Record<string, unknown> = { ...(clean as unknown as Record<string, unknown>) };
    if (existingDiag?._receipts) {
      diagPayload._receipts = existingDiag._receipts;
    }

    // Sauvegarde sur conversations.diagnostic (tolère l'absence de la migration 0019)
    await db
      .from('conversations')
      .update({ diagnostic: diagPayload as unknown as Json, updated_at: new Date().toISOString() })
      .eq('id', conv.id);

    const errCount = clean.console_errors?.length ?? 0;
    const netCount = clean.network_errors?.length ?? 0;
    const summaryLine = `Diagnostic technique reçu (${errCount} erreur${errCount > 1 ? 's' : ''} console, ${netCount} erreur${netCount > 1 ? 's' : ''} réseau · ${clean.screen || 'écran inconnu'}).`;

    const { data: sysMsg } = await db
      .from('messages')
      .insert({
        conversation_id: conv.id,
        sender: 'system',
        content: summaryLine,
        internal_note: true
      })
      .select('*')
      .single();

    if (sysMsg) {
      await broadcast(`conv:internal:${conv.id}`, 'note:new', sysMsg);
    }
    await broadcast(`conv:${conv.id}`, 'conversation:update', { id: conv.id });

    if (conv.status === 'bot') {
      const consoleLines = (clean.console_errors ?? [])
        .slice(-5)
        .map((e) => `  • JS : ${e.message}${e.source ? ` (${e.source})` : ''}`);
      const netLines = (clean.network_errors ?? [])
        .slice(-5)
        .map((e) => `  • HTTP ${e.status} ${e.method} ${e.url}`);
      const detailedReportText = [
        summaryLine,
        clean.url ? `Page : ${clean.url}` : '',
        clean.viewport ? `Fenêtre : ${clean.viewport} | Langue : ${clean.language || 'N/A'}` : '',
        consoleLines.length > 0 ? `Erreurs console JS :\n${consoleLines.join('\n')}` : 'Aucune erreur console JS.',
        netLines.length > 0 ? `Erreurs réseau HTTP :\n${netLines.join('\n')}` : 'Aucune erreur réseau 4xx/5xx.'
      ]
        .filter(Boolean)
        .join('\n');

      await runBotAfterDiagnostic({
        conversationId: conv.id,
        kind: 'technical_diagnostic',
        reportText: detailedReportText
      }).catch((e) => console.error('[widget/diagnostic] continuation bot', e));
    }

    return NextResponse.json({ ok: true, diagnostic: clean });
  } catch (err) {
    console.error('[widget/diagnostic]', err);
    return NextResponse.json({ error: 'Impossible d’enregistrer le diagnostic.' }, { status: 500 });
  }
}
