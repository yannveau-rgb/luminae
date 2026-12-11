import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { isUuid } from '@/lib/utils';
import { broadcast } from '@/lib/broadcast';
import { authenticateWidgetAction } from '@/lib/widget-context';

/**
 * POST /api/widget/csat
 * Enregistrement de l'évaluation de satisfaction globale (CSAT 1 à 5 étoiles + commentaire).
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { conversationId, token, contextToken, rating, comment } = body as {
      conversationId?: string;
      token?: string;
      contextToken?: string;
      rating?: number;
      comment?: string;
    };

    if (!isUuid(conversationId) || !isUuid(token) || typeof rating !== 'number' || rating < 1 || rating > 5) {
      return NextResponse.json({ error: 'Requête d’évaluation invalide.' }, { status: 400 });
    }

    const limited = await enforce(WIDGET_RULES.csat, req, token);
    if (limited) return limited;

    const auth = await authenticateWidgetAction({
      req,
      token,
      contextToken,
      conversationId,
      requireExistingConversation: true
    });
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const { ctx } = auth;
    const db = supabaseAdmin();

    const { data: lastMsg } = await db
      .from('messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const cleanComment = (comment ?? '').trim().slice(0, 500);
    const feedbackValue = cleanComment ? `csat:${rating}:${cleanComment}` : `csat:${rating}`;

    if (lastMsg) {
      const { error: fbErr } = await db.from('message_feedback').upsert(
        {
          message_id: lastMsg.id,
          visitor_id: ctx.visitorId,
          value: feedbackValue
        },
        { onConflict: 'message_id' }
      );
      if (fbErr) {
        console.warn('[widget/csat] contrainte message_feedback :', fbErr.message);
      }
    }

    const stars = '⭐'.repeat(Math.round(rating));
    const { data: csatNote } = await db
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender: 'system',
        content: `${stars} Évaluation CSAT client : ${rating}/5${cleanComment ? ` — « ${cleanComment} »` : ''}`,
        internal_note: true
      })
      .select('*')
      .single();

    if (csatNote) {
      await broadcast(`conv:internal:${conversationId}`, 'note:new', csatNote);
    }

    await broadcast('inbox:all', 'csat:new', {
      conversationId,
      brandId: ctx.brandId,
      botId: ctx.botId,
      rating,
      comment: cleanComment,
      visitorName: ctx.visitor.display_name ?? 'Visiteur'
    });

    return NextResponse.json({ ok: true, rating });
  } catch (err) {
    console.error('[widget/csat]', err);
    return NextResponse.json({ error: 'L’évaluation n’a pas pu être enregistrée.' }, { status: 500 });
  }
}
