import { NextResponse } from 'next/server';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sanitizeDiagnostic } from '@/lib/support-helpers';
import { isUuid } from '@/lib/utils';
import type { Json } from '@/lib/supabase/database.types';

/**
 * POST /api/widget/diagnostic
 * Enregistre un instantané de diagnostic technique (console JS + erreurs réseau + écran)
 * envoyé volontairement par le visiteur, assaini côté serveur (RGPD).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, conversationId, diagnostic } = body as {
      token?: string;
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

    const db = supabaseAdmin();
    const [{ data: visitor }, { data: conv }] = await Promise.all([
      db.from('visitors').select('id').eq('token', token).maybeSingle(),
      db.from('conversations').select('id, visitor_id').eq('id', conversationId).maybeSingle()
    ]);

    if (!visitor || !conv || conv.visitor_id !== visitor.id) {
      return NextResponse.json({ error: 'Conversation introuvable.' }, { status: 404 });
    }

    // Sauvegarde sur conversations.diagnostic (tolère l'absence de la migration 0019)
    await db
      .from('conversations')
      .update({ diagnostic: clean as unknown as Json, updated_at: new Date().toISOString() })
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

    return NextResponse.json({ ok: true, diagnostic: clean });
  } catch (err) {
    console.error('[widget/diagnostic]', err);
    return NextResponse.json({ error: 'Impossible d’enregistrer le diagnostic.' }, { status: 500 });
  }
}
