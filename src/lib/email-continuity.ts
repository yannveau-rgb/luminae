/**
 * Continuité par e-mail (notification de réponse hors-ligne + envoi de transcription).
 *
 * Utilise l'API HTTP Resend (zéro dépendance npm) si `RESEND_API_KEY` est défini.
 * Si non configuré, retourne `{ sent: false, reason: 'not_configured' }` sans jamais
 * bloquer la conversation ni provoquer d'erreur.
 */

import { formatTicketRef } from './support-helpers';

const RESEND_KEY = () => (process.env.RESEND_API_KEY ?? '').trim();
const EMAIL_FROM = () => (process.env.EMAIL_FROM ?? 'Luminae Support <support@luminae.app>').trim();
const APP_URL = () => (process.env.NEXT_PUBLIC_APP_URL ?? 'https://luminae.vercel.app').replace(/\/+$/, '');

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendEmail(params: { to: string; subject: string; html: string; text: string }): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = RESEND_KEY();
  if (!apiKey) return { sent: false, reason: 'not_configured' };
  if (!params.to || !params.to.includes('@')) return { sent: false, reason: 'invalid_email' };

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: EMAIL_FROM(),
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn('[email-continuity] Resend error:', res.status, errText.slice(0, 200));
      return { sent: false, reason: `http_${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    console.warn('[email-continuity] network error:', err);
    return { sent: false, reason: 'network_error' };
  }
}

/** Notifie le visiteur par e-mail qu'un conseiller a répondu, avec lien direct vers la conversation. */
export async function sendReplyNotificationEmail(params: {
  to: string;
  visitorName?: string | null;
  agentName?: string | null;
  ticketNumber?: number | null;
  conversationId: string;
  replyText: string;
  resumeUrl?: string | null;
  brandName?: string | null;
  brandColor?: string | null;
  siteKey?: string | null;
}) {
  const ref = formatTicketRef(params.ticketNumber, params.conversationId);
  const resumeLink =
    params.resumeUrl || `${APP_URL()}/widget${params.siteKey ? `?key=${encodeURIComponent(params.siteKey)}` : ''}`;
  const greeting = params.visitorName ? `Bonjour ${params.visitorName},` : 'Bonjour,';
  const sender = params.agentName || 'Votre conseiller';
  const brandLabel = params.brandName?.trim() || 'Luminae';
  const accent = /^#[0-9a-fA-F]{6}$/.test(params.brandColor ?? '') ? params.brandColor! : '#0B7A6E';
  const excerpt = params.replyText.slice(0, 1200);

  const subject = `[${ref}] Nouvelle réponse de ${sender} (${brandLabel})`;
  const text = `${greeting}\n\n${sender} vous a répondu sur votre demande ${ref} (${brandLabel}) :\n\n"${excerpt}"\n\nReprendre la conversation : ${resumeLink}\n`;
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;color:#0F2233;line-height:1.5">
      <p style="font-size:14px">${escapeHtml(greeting)}</p>
      <p style="font-size:14px"><strong>${escapeHtml(sender)}</strong> vient de répondre à votre dossier <strong>${escapeHtml(ref)}</strong> :</p>
      <blockquote style="margin:16px 0;padding:12px 16px;background:#F4F8FA;border-left:3px solid ${escapeHtml(accent)};border-radius:8px;white-space:pre-wrap;font-size:14px">${escapeHtml(excerpt)}</blockquote>
      <p style="margin-top:20px">
        <a href="${escapeHtml(resumeLink)}" style="display:inline-block;background:${escapeHtml(accent)};color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:600;font-size:14px">Reprendre la conversation</a>
      </p>
      <p style="margin-top:24px;font-size:12px;color:#5A7794">${escapeHtml(brandLabel)} · Support client</p>
    </div>
  `;

  return sendEmail({ to: params.to, subject, html, text });
}

/** Envoie la transcription complète d'une conversation au visiteur. */
export async function sendTranscriptEmail(params: {
  to: string;
  visitorName?: string | null;
  ticketNumber?: number | null;
  conversationId: string;
  messages: Array<{ sender: string; content: string; created_at: string }>;
  brandName?: string | null;
}) {
  const ref = formatTicketRef(params.ticketNumber, params.conversationId);
  const brandLabel = params.brandName?.trim() || 'Luminae';
  const greeting = params.visitorName ? `Bonjour ${params.visitorName},` : 'Bonjour,';
  const lines = params.messages.map((m) => {
    const who = m.sender === 'visitor' ? 'Vous' : m.sender === 'agent' ? 'Conseiller' : m.sender === 'bot' ? 'Assistant IA' : 'Système';
    const time = new Date(m.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
    return `[${time}] ${who} : ${m.content}`;
  });

  const subject = `[${ref}] Transcription de votre échange support (${brandLabel})`;
  const text = `${greeting}\n\nVoici la transcription de votre dossier ${ref} :\n\n${lines.join('\n\n')}\n`;
  const htmlRows = params.messages
    .map((m) => {
      const who = m.sender === 'visitor' ? 'Vous' : m.sender === 'agent' ? 'Conseiller' : m.sender === 'bot' ? 'Assistant IA' : 'Système';
      const time = new Date(m.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
      return `<div style="margin-bottom:12px;padding:10px 12px;background:#F4F8FA;border-radius:8px"><div style="font-size:11px;color:#5A7794;margin-bottom:4px"><strong>${escapeHtml(who)}</strong> · ${escapeHtml(time)}</div><div style="font-size:13.5px;white-space:pre-wrap">${escapeHtml(m.content)}</div></div>`;
    })
    .join('');

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:600px;margin:0 auto;color:#0F2233;line-height:1.5">
      <p style="font-size:14px">${escapeHtml(greeting)}</p>
      <p style="font-size:14px">Voici la transcription complète de votre dossier <strong>${escapeHtml(ref)}</strong> :</p>
      <div style="margin-top:16px">${htmlRows}</div>
      <p style="margin-top:24px;font-size:12px;color:#5A7794">${escapeHtml(brandLabel)} · Support client</p>
    </div>
  `;

  return sendEmail({ to: params.to, subject, html, text });
}
