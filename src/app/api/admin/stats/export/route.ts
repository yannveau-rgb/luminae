import { NextResponse } from 'next/server';
import { AuthError, requireAgent } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { classifyConversationIntent } from '@/lib/intent-classifier';
import { fetchAll } from '@/lib/supabase/fetch-all';
import { loadBotsCatalogMap } from '@/lib/multi-brand';
import { isUuid } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ALLOWED_DAYS = [7, 30, 90, 365] as const;

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '""';
  let str = String(val).replace(/"/g, '""').replace(/\r?\n/g, ' ');
  if (/^[\s]*[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str}"`;
}

/** GET /api/admin/stats/export?days=30&format=csv|json&brandId=&botId= — Export multi-marques. */
export async function GET(req: Request) {
  try {
    await requireAgent('admin');
    const db = supabaseAdmin();

    const url = new URL(req.url);
    const daysParam = Number(url.searchParams.get('days'));
    const days = (ALLOWED_DAYS as readonly number[]).includes(daysParam) ? daysParam : 30;
    const format = url.searchParams.get('format') === 'json' ? 'json' : 'csv';
    const rawBrandId = url.searchParams.get('brandId');
    const rawBotId = url.searchParams.get('botId');
    const filterBot = rawBotId && isUuid(rawBotId) ? rawBotId : null;
    const filterBrand = !filterBot && rawBrandId && isUuid(rawBrandId) ? rawBrandId : null;

    const now = new Date();
    const from = new Date(now.getTime() - days * 86400000);

    const [convos, messages, feedbacks, catalogMap, { data: brandsList }] = await Promise.all([
      fetchAll<{
        id: string;
        brand_id: string;
        bot_id: string;
        created_at: string;
        escalated_at: string | null;
        resolved_at: string | null;
        source_url: string | null;
        status: string;
        visitor_id: string;
      }>((a, b) => {
        let q = db
          .from('conversations')
          .select('id, brand_id, bot_id, created_at, escalated_at, resolved_at, source_url, status, visitor_id')
          .gte('created_at', from.toISOString())
          .order('id')
          .range(a, b);
        if (filterBot) q = q.eq('bot_id', filterBot);
        else if (filterBrand) q = q.eq('brand_id', filterBrand);
        return q;
      }),
      fetchAll<{ id: string; conversation_id: string; content: string | null; sender: string; created_at: string }>((a, b) =>
        db
          .from('messages')
          .select('id, conversation_id, content, sender, created_at')
          .is('deleted_at', null)
          .gte('created_at', from.toISOString())
          .order('id')
          .range(a, b)
      ),
      fetchAll<{ id: string; message_id: string; value: string }>((a, b) =>
        db.from('message_feedback').select('id, message_id, value').gte('created_at', from.toISOString()).order('id').range(a, b)
      ),
      loadBotsCatalogMap(),
      db.from('brands').select('id, name')
    ]);
    convos.sort((x, y) => y.created_at.localeCompare(x.created_at));
    messages.sort((x, y) => x.created_at.localeCompare(y.created_at));

    const brandNameMap = new Map((brandsList ?? []).map((b) => [b.id, b.name]));
    const msgToConvMap = new Map<string, string>();
    const firstMsgMap = new Map<string, string>();
    for (const m of messages ?? []) {
      msgToConvMap.set(m.id, m.conversation_id);
      if (m.sender === 'visitor' && !firstMsgMap.has(m.conversation_id)) {
        firstMsgMap.set(m.conversation_id, m.content ?? '');
      }
    }

    const feedbackMap = new Map<string, string>();
    for (const fb of feedbacks ?? []) {
      const convId = msgToConvMap.get(fb.message_id);
      if (convId) {
        if (fb.value.startsWith('csat:')) {
          const parts = fb.value.split(':');
          feedbackMap.set(convId, `${parts[1] ?? '?'}/5 ⭐`);
        } else {
          feedbackMap.set(convId, fb.value === 'up' ? 'Positif (👍)' : 'Négatif (👎)');
        }
      }
    }

    const exportRows = (convos ?? []).map((c) => {
      const firstMsg = firstMsgMap.get(c.id) ?? '';
      const intent = classifyConversationIntent(firstMsg, c.source_url);
      const isBotOnly = !c.escalated_at;
      const isResolved = Boolean(c.resolved_at);
      const csat = feedbackMap.get(c.id) ?? 'Non évalué';
      const botMeta = catalogMap.get(c.bot_id);
      const brandName = botMeta?.brand_name ?? brandNameMap.get(c.brand_id) ?? '—';
      const botName = botMeta?.display_name ?? botMeta?.name ?? '—';

      return {
        id: c.id,
        brand: brandName,
        bot: botName,
        created_at: new Date(c.created_at).toLocaleString('fr-FR'),
        status: c.status,
        intent_label: intent.label,
        intent_category: intent.category,
        bot_only: isBotOnly ? 'Oui' : 'Non',
        escalated: c.escalated_at ? 'Oui' : 'Non',
        resolved: isResolved ? 'Oui' : 'Non',
        csat_rating: csat,
        source_url: c.source_url ?? 'Direct',
        first_message: firstMsg
      };
    });

    const dateStr = now.toISOString().slice(0, 10);

    if (format === 'json') {
      const jsonContent = JSON.stringify(
        {
          platform: 'Luminae 2.0 (Made in France)',
          exported_at: now.toISOString(),
          period_days: days,
          scope: { brandId: filterBrand, botId: filterBot },
          total_records: exportRows.length,
          data: exportRows
        },
        null,
        2
      );

      return new NextResponse(jsonContent, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="luminae-stats-${dateStr}.json"`
        }
      });
    }

    const headers = [
      'ID Conversation',
      'Marque',
      'Bot',
      'Date et Heure',
      'Statut',
      'Intention / Motif de Contact',
      'Catégorie',
      'Géré uniquement par Bot',
      'Escaladé Conseiller',
      'Résolu',
      'Évaluation CSAT',
      'URL Source',
      'Premier Message Visiteur'
    ];

    const csvLines = [
      headers.join(';'),
      ...exportRows.map((r) =>
        [
          escapeCsvCell(r.id),
          escapeCsvCell(r.brand),
          escapeCsvCell(r.bot),
          escapeCsvCell(r.created_at),
          escapeCsvCell(r.status),
          escapeCsvCell(r.intent_label),
          escapeCsvCell(r.intent_category),
          escapeCsvCell(r.bot_only),
          escapeCsvCell(r.escalated),
          escapeCsvCell(r.resolved),
          escapeCsvCell(r.csat_rating),
          escapeCsvCell(r.source_url),
          escapeCsvCell(r.first_message)
        ].join(';')
      )
    ];

    const BOM = '\uFEFF';
    const csvContent = BOM + csvLines.join('\r\n');

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="luminae-stats-${dateStr}.csv"`
      }
    });
  } catch (err) {
    if (err instanceof AuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error('[admin/stats/export]', err);
    return NextResponse.json({ error: 'Échec de la génération de l’export.' }, { status: 500 });
  }
}
