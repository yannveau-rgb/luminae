import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { authenticateWidgetAction } from '@/lib/widget-context';
import type { Json } from '@/lib/supabase/database.types';

/**
 * POST /api/widget/read
 * Accusés de réception (« Reçu ») et de lecture (« Lu ») côté visiteur.
 * SENS UNIQUE : persistés côté conversation et diffusés exclusivement sur
 * `conv:internal:{id}` (visibles uniquement par les conseillers, jamais par le visiteur).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { token, contextToken, conversationId, kind } = body as {
      token?: string;
      contextToken?: string;
      conversationId?: string;
      kind?: 'delivered' | 'read';
    };

    if (!isUuid(token) || !isUuid(conversationId)) {
      return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
    }

    const receiptKind: 'delivered' | 'read' = kind === 'delivered' ? 'delivered' : 'read';

    const limited = await enforce(WIDGET_RULES.typing, req, token);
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
    const nowIso = new Date().toISOString();
    const nowMs = Date.parse(nowIso);

    const { data: convRow } = await db
      .from('conversations')
      .select('diagnostic')
      .eq('id', auth.conversation.id)
      .maybeSingle();

    const prevDiag =
      convRow?.diagnostic && typeof convRow.diagnostic === 'object' && !Array.isArray(convRow.diagnostic)
        ? { ...(convRow.diagnostic as Record<string, unknown>) }
        : {};
    const prevReceipts =
      prevDiag._receipts && typeof prevDiag._receipts === 'object' && !Array.isArray(prevDiag._receipts)
        ? (prevDiag._receipts as Record<string, unknown>)
        : {};

    const prevDelivered = typeof prevReceipts.delivered_at === 'string' ? prevReceipts.delivered_at : null;
    const prevRead = typeof prevReceipts.read_at === 'string' ? prevReceipts.read_at : null;

    const deliveredAt = !prevDelivered || nowMs > Date.parse(prevDelivered) ? nowIso : prevDelivered;
    const readAt =
      receiptKind === 'read'
        ? !prevRead || nowMs > Date.parse(prevRead)
          ? nowIso
          : prevRead
        : prevRead;

    const nextReceipts = {
      delivered_at: deliveredAt,
      read_at: readAt
    };

    await Promise.all([
      db.from('visitors').update({ last_seen_at: nowIso }).eq('id', auth.ctx.visitorId),
      db
        .from('conversations')
        .update({ diagnostic: { ...prevDiag, _receipts: nextReceipts } as unknown as Json })
        .eq('id', auth.conversation.id)
    ]);

    // Sens unique strict : diffusé uniquement aux agents sur `conv:internal:{id}`.
    await broadcast(`conv:internal:${auth.conversation.id}`, 'visitor:receipt', nextReceipts);

    return NextResponse.json({ ok: true, ...nextReceipts });
  } catch (err) {
    console.error('[widget/read]', err);
    return NextResponse.json({ error: 'Impossible de confirmer la lecture.' }, { status: 500 });
  }
}
