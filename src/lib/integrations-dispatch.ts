/**
 * Dispatcher serveur centralisé pour :
 *  - Webhooks sortants signés HMAC SHA-256 par marque (`conversation.created`,
 *    `conversation.escalated`, `conversation.resolved`, `message.visitor`, `feedback.submitted`)
 *  - Alertes Slack / Discord par marque (`escalation`, `new_conversation`).
 *
 * Exécution strictement non-bloquante (best-effort) et protégée contre le SSRF via `safeFetch`.
 */

import { createHmac } from 'crypto';
import { safeFetch } from '@/lib/ssrf';
import { supabaseAdmin } from '@/lib/supabase/admin';

export type BrandWebhookEvent =
  | 'conversation.created'
  | 'conversation.escalated'
  | 'conversation.resolved'
  | 'message.visitor'
  | 'feedback.submitted';

async function loadBrandIntegrations(brandId: string): Promise<Record<string, unknown>> {
  const { data } = await supabaseAdmin()
    .from('brands')
    .select('integrations_config')
    .eq('id', brandId)
    .maybeSingle();
  return data?.integrations_config && typeof data.integrations_config === 'object'
    ? (data.integrations_config as Record<string, unknown>)
    : {};
}

export async function dispatchBrandWebhook(
  brandId: string | null | undefined,
  event: BrandWebhookEvent,
  data: Record<string, unknown>
): Promise<void> {
  if (!brandId) return;
  try {
    const brandInt = await loadBrandIntegrations(brandId);
    const webhooksConfig =
      brandInt.webhooks && typeof brandInt.webhooks === 'object'
        ? (brandInt.webhooks as Record<string, unknown>)
        : null;
    if (
      !webhooksConfig?.enabled ||
      typeof webhooksConfig.url !== 'string' ||
      !webhooksConfig.url.trim() ||
      !Array.isArray(webhooksConfig.events) ||
      !webhooksConfig.events.includes(event)
    ) {
      return;
    }

    const payloadStr = JSON.stringify({
      event,
      brandId,
      timestamp: new Date().toISOString(),
      ...data
    });
    const secret = typeof webhooksConfig.secret === 'string' ? webhooksConfig.secret : '';
    const sig = secret ? createHmac('sha256', secret).update(payloadStr).digest('hex') : '';

    await safeFetch(webhooksConfig.url.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Luminae-Webhook-Bot/2.0',
        'X-Luminae-Event': event,
        ...(sig ? { 'X-Luminae-Signature': `sha256=${sig}` } : {})
      },
      body: payloadStr,
      timeoutMs: 5000
    });
  } catch {}
}

export async function dispatchSlackAlert(
  brandId: string | null | undefined,
  kind: 'escalation' | 'new_conversation',
  info: { title: string; summary: string; conversationId: string; brandName?: string }
): Promise<void> {
  if (!brandId) return;
  try {
    const brandInt = await loadBrandIntegrations(brandId);
    const slackConfig =
      brandInt.slack && typeof brandInt.slack === 'object'
        ? (brandInt.slack as Record<string, unknown>)
        : null;
    if (!slackConfig?.enabled || typeof slackConfig.webhook_url !== 'string' || !slackConfig.webhook_url.trim()) {
      return;
    }
    if (kind === 'escalation' && !slackConfig.notify_on_escalation) return;
    if (kind === 'new_conversation' && !slackConfig.notify_on_new_conversation) return;

    const hookUrl = slackConfig.webhook_url.trim();
    const isDiscord = /discord(?:app)?\.com\/api\/webhooks\//i.test(hookUrl);
    const channelPrefix =
      typeof slackConfig.channel_name === 'string' && slackConfig.channel_name.trim()
        ? `[${slackConfig.channel_name.trim()}] `
        : '';
    const brandTag = info.brandName ? ` (${info.brandName})` : '';
    const text = `${channelPrefix}${info.title}${brandTag} — ${info.summary} [Conversation #${info.conversationId.slice(0, 8)}]`;

    await safeFetch(hookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isDiscord ? { content: text } : { text }),
      timeoutMs: 5000
    });
  } catch {}
}
