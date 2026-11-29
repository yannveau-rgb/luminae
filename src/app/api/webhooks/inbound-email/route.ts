import { NextResponse } from 'next/server';
import { randomUUID, timingSafeEqual } from 'crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { broadcast } from '@/lib/broadcast';
import { notifyAgents } from '@/lib/notify';
import { enforce, WIDGET_RULES } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * POST /api/webhooks/inbound-email
 * Boîte e-mail entrante universelle (Resend Inbound, Postmark, Mailgun, SendGrid, Brevo, Zapier/Make).
 *
 * Authentification : en-tête `X-Email-Secret: <secret>` (ou `?secret=<secret>`).
 * - Identifie ou crée le contact dans `visitors` par son adresse e-mail.
 * - Rattache le message à sa conversation ouverte ou crée un nouveau ticket dans l'Inbox (tag `#email`).
 * - Notifie les conseillers en temps réel. Lorsque le conseiller répond depuis l'Inbox,
 *   la continuité e-mail (`email-continuity.ts`) lui renvoie automatiquement la réponse par e-mail.
 */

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

export async function POST(req: Request) {
  try {
    const limited = await enforce(WIDGET_RULES.session, req, 'webhook-inbound-email');
    if (limited) return limited;

    const db = supabaseAdmin();
    const { data: settingsRow } = await db.from('bot_settings').select('suggestions').eq('id', 1).maybeSingle();
    const store =
      settingsRow?.suggestions && typeof settingsRow.suggestions === 'object' && !Array.isArray(settingsRow.suggestions)
        ? (settingsRow.suggestions as Record<string, unknown>)
        : {};
    const inboundCfg = (store.inbound_email && typeof store.inbound_email === 'object'
      ? (store.inbound_email as Record<string, unknown>)
      : {}) as Record<string, unknown>;

    const expectedSecret = typeof inboundCfg.webhook_secret === 'string' ? inboundCfg.webhook_secret.trim() : '';
    const { searchParams } = new URL(req.url);
    const providedSecret =
      req.headers.get('x-email-secret')?.trim() ||
      req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ||
      searchParams.get('secret')?.trim() ||
      '';

    if (!expectedSecret) {
      return NextResponse.json(
        { error: 'Boîte e-mail entrante non configurée : générez un secret dans Admin → Intégrations & Hotline → Boîte e-mail.' },
        { status: 503 }
      );
    }
    if (!providedSecret || !safeSecretEqual(providedSecret, expectedSecret)) {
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

    // Compatibilité Resend (`data`), Postmark (`From`, `TextBody`, `Subject`), Mailgun (`sender`, `body-plain`), générique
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
    const rawText = String(
      data.text ?? data.TextBody ?? data['body-plain'] ?? data.stripped_text ?? ''
    ).trim();
    const rawHtml = String(data.html ?? data.HtmlBody ?? data['body-html'] ?? '').trim();
    const bodyText = (rawText || stripHtml(rawHtml)).slice(0, 3500);

    if (!bodyText) {
      return NextResponse.json({ error: 'Contenu de l’e-mail vide.' }, { status: 400 });
    }

    // 1. Retrouve ou crée le visiteur par son adresse e-mail
    let visitorId: string;
    const { data: existingVisitor } = await db
      .from('visitors')
      .select('id, display_name')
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

    // 2. Rattache à une conversation e-mail ouverte ou en crée une nouvelle (statut waiting)
    let conversationId: string;
    const { data: openConv } = await db
      .from('conversations')
      .select('id, unread_count, tags')
      .eq('visitor_id', visitorId)
      .neq('status', 'resolved')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const formattedContent = `✉️ Objet : ${subject}\n\n${bodyText}`;

    if (openConv) {
      conversationId = openConv.id;
      const existingTags = Array.isArray((openConv as any).tags) ? ((openConv as any).tags as string[]) : [];
      const nextTags = existingTags.includes('email') ? existingTags : [...existingTags, 'email'];
      await db
        .from('conversations')
        .update({
          unread_count: (openConv.unread_count ?? 0) + 1,
          tags: nextTags,
          snoozed_until: null,
          updated_at: new Date().toISOString()
        } as any)
        .eq('id', conversationId);
    } else {
      const { data: newConv, error: cErr } = await db
        .from('conversations')
        .insert({
          visitor_id: visitorId,
          status: 'waiting',
          source_url: 'email://inbound',
          unread_count: 1,
          escalated_at: new Date().toISOString(),
          tags: ['email']
        } as any)
        .select('id')
        .single();
      if (cErr || !newConv) {
        // Repli si colonne `tags` (0019) absente
        const { data: fbConv, error: fbErr } = await db
          .from('conversations')
          .insert({
            visitor_id: visitorId,
            status: 'waiting',
            source_url: 'email://inbound',
            unread_count: 1,
            escalated_at: new Date().toISOString()
          })
          .select('id')
          .single();
        if (fbErr || !fbConv) {
          return NextResponse.json({ error: fbErr?.message ?? 'Impossible de créer le ticket e-mail.' }, { status: 500 });
        }
        conversationId = fbConv.id;
      } else {
        conversationId = newConv.id;
      }
    }

    // 3. Insère le message dans le fil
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
        title: `✉️ E-mail de ${senderName}`,
        body: `${subject} — ${bodyText.slice(0, 100)}`,
        conversationId
      })
    ]);

    return NextResponse.json({
      ok: true,
      conversationId,
      visitorId,
      from: fromParsed.email,
      subject
    });
  } catch (err) {
    console.error('[webhooks/inbound-email]', err);
    return NextResponse.json({ error: 'Erreur lors de la réception de l’e-mail.' }, { status: 500 });
  }
}
