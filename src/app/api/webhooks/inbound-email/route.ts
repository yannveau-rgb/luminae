import { NextResponse } from 'next/server';
import { randomUUID, timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { notifyAgents } from '@/lib/notify';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';
import { getDefaultBot, getSiteByPublicKey } from '@/lib/multi-brand';
import { dispatchBrandWebhook, dispatchSlackAlert } from '@/lib/integrations-dispatch';

export const dynamic = 'force-dynamic';

function safeSecretEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function parseEmailAddress(raw: unknown): { email: string; name: string | null } {
  const str = String(raw ?? '').trim();
  const match = /^"?([^"<]+?)"?\s*<([^>]+)>$/.exec(str);
  if (match) {
    return { name: match[1].trim().slice(0, 80) || null, email: match[2].trim().toLowerCase().slice(0, 120) };
  }
  const emailMatch = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.exec(str);
  return { name: null, email: emailMatch ? emailMatch[0].toLowerCase().slice(0, 120) : '' };
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * POST /api/webhooks/inbound-email?key=...&brand=...&bot=...
 * Boîte e-mail entrante multi-marques (Resend Inbound, Postmark, Mailgun, SendGrid, Brevo).
 */
export async function POST(req: Request) {
  try {
    const limited = await enforce(WIDGET_RULES.session, req, 'webhook-inbound-email');
    if (limited) return limited;

    const db = supabaseAdmin();
    const { searchParams } = new URL(req.url);
    const keyParam = searchParams.get('key')?.trim();
    const brandSlug = searchParams.get('brand')?.trim().toLowerCase();
    const botSlug = searchParams.get('bot')?.trim().toLowerCase();

    let resolvedBrandId: string | null = null;
    let resolvedBotId: string | null = null;
    let resolvedSiteId: string | null = null;
    let inboundSecret = '';

    if (keyParam) {
      const siteBundle = await getSiteByPublicKey(keyParam);
      if (siteBundle && siteBundle.site.is_active) {
        resolvedBrandId = siteBundle.brand.id;
        resolvedBotId = siteBundle.bot.id;
        resolvedSiteId = siteBundle.site.id;
        const intCfg = (siteBundle.brand.integrations_config ?? {}) as Record<string, any>;
        inboundSecret = typeof intCfg.inbound_email?.webhook_secret === 'string' ? intCfg.inbound_email.webhook_secret.trim() : '';
      }
    }

    if (!resolvedBrandId && brandSlug) {
      const { data: br } = await db
        .from('brands')
        .select('id, integrations_config')
        .eq('slug', brandSlug)
        .eq('status', 'active')
        .maybeSingle();
      if (br) {
        resolvedBrandId = br.id;
        const intCfg = (br.integrations_config ?? {}) as Record<string, any>;
        inboundSecret = typeof intCfg.inbound_email?.webhook_secret === 'string' ? intCfg.inbound_email.webhook_secret.trim() : '';
        if (botSlug) {
          const { data: bt } = await db
            .from('bots')
            .select('id')
            .eq('brand_id', br.id)
            .eq('slug', botSlug)
            .maybeSingle();
          resolvedBotId = bt?.id ?? null;
        }
        if (!resolvedBotId) {
          const { data: firstBt } = await db
            .from('bots')
            .select('id')
            .eq('brand_id', br.id)
            .order('is_default', { ascending: false })
            .limit(1)
            .maybeSingle();
          resolvedBotId = firstBt?.id ?? null;
        }
      }
    }

    if (!resolvedBrandId || !resolvedBotId) {
      const def = await getDefaultBot();
      if (!def) {
        return NextResponse.json({ error: 'Aucune marque ou assistant configuré.' }, { status: 503 });
      }
      resolvedBrandId = def.brand.id;
      resolvedBotId = def.bot.id;
      if (!inboundSecret) {
        const intCfg = (def.brand.integrations_config ?? {}) as Record<string, any>;
        inboundSecret = typeof intCfg.inbound_email?.webhook_secret === 'string' ? intCfg.inbound_email.webhook_secret.trim() : '';
      }
    }

    // Repli hérité si la migration a laissé le secret dans bot_settings(id=1)
    if (!inboundSecret) {
      const { data: settingsRow } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
      const store =
        settingsRow?.suggestions && typeof settingsRow.suggestions === 'object' && !Array.isArray(settingsRow.suggestions)
          ? (settingsRow.suggestions as Record<string, unknown>)
          : {};
      const inboundCfg = (store.inbound_email && typeof store.inbound_email === 'object'
        ? (store.inbound_email as Record<string, unknown>)
        : {}) as Record<string, unknown>;
      inboundSecret = typeof inboundCfg.webhook_secret === 'string' ? inboundCfg.webhook_secret.trim() : '';
    }

    const providedSecret =
      req.headers.get('x-email-secret')?.trim() ||
      req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ||
      searchParams.get('secret')?.trim() ||
      '';

    if (!inboundSecret) {
      return NextResponse.json(
        { error: 'Boîte e-mail entrante non configurée : générez un secret dans Admin → Intégrations & Hotline → Boîte e-mail.' },
        { status: 503 }
      );
    }
    if (!providedSecret || !safeSecretEqual(providedSecret, inboundSecret)) {
      return NextResponse.json({ error: 'Secret webhook e-mail invalide.' }, { status: 401 });
    }

    const contentType = req.headers.get('content-type') || '';
    let rawBody: Record<string, unknown> = {};
    if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      form.forEach((v, k) => {
        if (typeof v === 'string') rawBody[k] = v;
      });
    } else {
      rawBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    }

    const data =
      rawBody.data && typeof rawBody.data === 'object' && !Array.isArray(rawBody.data)
        ? (rawBody.data as Record<string, unknown>)
        : rawBody;

    const fromParsed = parseEmailAddress(data.from ?? data.From ?? data.sender ?? data.email);
    if (!fromParsed.email) {
      return NextResponse.json({ error: 'Adresse e-mail expéditeur introuvable.' }, { status: 400 });
    }

    const senderName =
      (typeof data.from_name === 'string' && data.from_name.trim().slice(0, 80)) ||
      (typeof data.FromName === 'string' && data.FromName.trim().slice(0, 80)) ||
      fromParsed.name ||
      fromParsed.email.split('@')[0];

    const subject = String(data.subject ?? data.Subject ?? 'Nouvel e-mail').trim().slice(0, 160);
    const rawText = String(data.text ?? data.TextBody ?? data['body-plain'] ?? data.stripped_text ?? '').trim();
    const rawHtml = String(data.html ?? data.HtmlBody ?? data['body-html'] ?? '').trim();
    const bodyText = (rawText || stripHtml(rawHtml)).slice(0, 3500);

    if (!bodyText) {
      return NextResponse.json({ error: 'Contenu de l’e-mail vide.' }, { status: 400 });
    }

    // 1. Retrouve ou crée le visiteur scopé au bot cible
    let visitorId: string;
    const { data: existingVisitor } = await db
      .from('visitors')
      .select('id, display_name')
      .eq('bot_id', resolvedBotId)
      .eq('email', fromParsed.email)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingVisitor) {
      visitorId = existingVisitor.id;
      if (!existingVisitor.display_name && senderName) {
        await db.from('visitors').update({ display_name: senderName }).eq('id', visitorId);
      }
    } else {
      const { data: createdVisitor, error: vErr } = await db
        .from('visitors')
        .insert({
          brand_id: resolvedBrandId,
          bot_id: resolvedBotId,
          token: randomUUID(),
          email: fromParsed.email,
          display_name: senderName
        })
        .select('id')
        .single();
      if (vErr || !createdVisitor) {
        return NextResponse.json({ error: vErr?.message ?? 'Impossible de créer le contact.' }, { status: 500 });
      }
      visitorId = createdVisitor.id;
    }

    // 2. Rattache à une conversation ouverte pour ce visiteur & bot, ou crée un nouveau ticket
    let conversationId: string;
    const { data: openConv } = await db
      .from('conversations')
      .select('id, unread_count, tags, snoozed_until, status')
      .eq('visitor_id', visitorId)
      .eq('bot_id', resolvedBotId)
      .neq('status', 'resolved')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const formattedContent = `Objet : ${subject}\n\n${bodyText}`;
    let isNewTicket = false;

    if (openConv) {
      conversationId = openConv.id;
      const wasSnoozed = Boolean(openConv.snoozed_until && new Date(openConv.snoozed_until).getTime() > Date.now());
      const existingTags = Array.isArray(openConv.tags) ? openConv.tags : [];
      const nextTags = existingTags.includes('email') ? existingTags : [...existingTags, 'email'];
      await db
        .from('conversations')
        .update({
          unread_count: (openConv.unread_count ?? 0) + 1,
          tags: nextTags,
          snoozed_until: null,
          updated_at: new Date().toISOString()
        })
        .eq('id', conversationId);
      if (wasSnoozed) {
        const { data: wakeNote } = await db
          .from('messages')
          .insert({
            conversation_id: conversationId,
            sender: 'system',
            content: 'Mise en pause levée automatiquement : nouvel e-mail du correspondant.',
            internal_note: true
          })
          .select('*')
          .single();
        if (wakeNote) await broadcast(`conv:internal:${conversationId}`, 'note:new', wakeNote);
        await broadcast(`conv:internal:${conversationId}`, 'conversation:update', {
          id: conversationId,
          status: openConv.status,
          snoozed_until: null
        });
      }
    } else {
      isNewTicket = true;
      const { data: newConv, error: cErr } = await db
        .from('conversations')
        .insert({
          brand_id: resolvedBrandId,
          bot_id: resolvedBotId,
          site_id: resolvedSiteId,
          visitor_id: visitorId,
          status: 'waiting',
          source_url: 'email://inbound',
          unread_count: 1,
          escalated_at: new Date().toISOString(),
          tags: ['email']
        })
        .select('id')
        .single();
      if (cErr || !newConv) {
        return NextResponse.json({ error: cErr?.message ?? 'Impossible de créer le ticket e-mail.' }, { status: 500 });
      }
      conversationId = newConv.id;
    }

    const { data: msg, error: mErr } = await db
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender: 'visitor',
        content: formattedContent,
        internal_note: false
      })
      .select('*')
      .single();

    if (mErr || !msg) {
      return NextResponse.json({ error: mErr?.message ?? 'Impossible d’enregistrer le message.' }, { status: 500 });
    }

    await Promise.all([
      broadcast(`conv:${conversationId}`, 'message:new', msg),
      broadcast('inbox:all', 'inbox:update', { conversation_id: conversationId }),
      notifyAgents({
        type: 'new_message',
        title: `E-mail de ${senderName}`,
        body: `${subject} — ${bodyText.slice(0, 100)}`,
        conversationId,
        brandId: resolvedBrandId
      })
    ]);

    if (isNewTicket) {
      void dispatchBrandWebhook(resolvedBrandId, 'conversation.created', {
        conversationId,
        botId: resolvedBotId,
        visitorId,
        sourceUrl: 'email://inbound'
      });
      void dispatchSlackAlert(resolvedBrandId, 'new_conversation', {
        title: `Nouvel e-mail de ${senderName}`,
        summary: `${subject} — ${bodyText.slice(0, 100)}`,
        conversationId
      });
    }
    void dispatchBrandWebhook(resolvedBrandId, 'message.visitor', {
      conversationId,
      messageId: msg.id,
      botId: resolvedBotId,
      content: formattedContent.slice(0, 500)
    });

    return NextResponse.json({
      ok: true,
      conversationId,
      visitorId,
      brandId: resolvedBrandId,
      botId: resolvedBotId,
      from: fromParsed.email,
      subject
    });
  } catch (err) {
    console.error('[webhooks/inbound-email]', err);
    return NextResponse.json({ error: 'Erreur lors de la réception de l’e-mail.' }, { status: 500 });
  }
}
