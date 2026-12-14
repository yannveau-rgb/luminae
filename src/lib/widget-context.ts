import { supabaseAdmin } from './supabase/admin';
import { getDefaultBot, getSiteByPublicKey } from './multi-brand';
import type { Bot, Brand, BrandSite, Organization } from './types';
import {
  doesPathMatchPrefix,
  isOriginAllowed,
  normalizeOrigin,
  signWidgetContextToken,
  verifyWidgetContextToken,
  type WidgetContextPayload
} from './widget-context-pure';

export {
  doesPathMatchPrefix,
  isOriginAllowed,
  normalizeOrigin,
  signWidgetContextToken,
  verifyWidgetContextToken,
  type WidgetContextPayload
};

export interface SiteResolutionResult {
  ok: true;
  site: BrandSite | null;
  brand: Brand;
  bot: Bot;
  organization: Organization;
}

export interface SiteResolutionError {
  ok: false;
  status: number;
  code: 'site_not_found' | 'site_inactive' | 'brand_inactive' | 'bot_inactive' | 'origin_forbidden' | 'site_key_required';
  error: string;
}

/** Extrait l'origine HTTP réelle d'une requête (en-tête Origin, sinon Referer). */
export function extractRequestOrigin(req: Request): string | null {
  const originHeader = normalizeOrigin(req.headers.get('origin'));
  if (originHeader) return originHeader;
  const referer = req.headers.get('referer');
  if (referer) {
    return normalizeOrigin(referer);
  }
  return null;
}

/** Origine propre du serveur Luminae (permet l'aperçu interne sur `/widget`). */
export function extractSelfOrigin(req: Request): string | null {
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!host) return null;
  const proto = req.headers.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');
  return normalizeOrigin(`${proto}://${host}`);
}

/**
 * Résout de manière sécurisée le site, la marque et le bot correspondant à une session widget.
 * - Avec `siteKey` (`lum_pk_...`) : vérifie que site, marque et bot sont actifs, contrôle
 *   `allowed_origins` contre l'origine hôte (`claimedOrigin` / `requestOrigin`).
 *   Attention : dans une iframe embarquée, `Origin` vaut `selfOrigin` car le fetch est
 *   same-origin dans l'iframe — il ne faut donc JAMAIS court-circuiter sur `requestOrigin === selfOrigin`
 *   lorsque le widget est embarqué (`isEmbedded`) ou annonce une origine hôte tierce (`claimedOrigin`).
 * - Sans `siteKey` : autorisé uniquement en aperçu direct non-embarqué sur `selfOrigin`,
 *   ou si `legacy_embed_compat` est explicitement activé.
 */
export async function resolveSiteForRequest(params: {
  req: Request;
  siteKey?: string | null;
  contextUrl?: string | null;
  isEmbedded?: boolean;
}): Promise<SiteResolutionResult | SiteResolutionError> {
  const cleanKey = (params.siteKey ?? '').trim();
  const selfOrigin = extractSelfOrigin(params.req);
  const requestOrigin = extractRequestOrigin(params.req);
  const claimedOrigin = normalizeOrigin(params.contextUrl);

  const referer = params.req.headers.get('referer') ?? '';
  const refererEmbedded = /\/widget\b.*[?&]embed=1\b/i.test(referer);
  const embedded = Boolean(params.isEmbedded || refererEmbedded);

  // Si l'en-tête Origin/Referer vient déjà d'un domaine externe non-self, vérifier immédiatement
  const hasExternalRequestOrigin = Boolean(requestOrigin && selfOrigin && requestOrigin !== selfOrigin);
  // L'origine hôte réelle en mode embarqué vient de `claimedOrigin` (vérifiée côté iframe via MessageEvent.origin)
  const hostOrigin = hasExternalRequestOrigin ? requestOrigin : claimedOrigin;

  const isDirectSelfPreview =
    !embedded &&
    !hasExternalRequestOrigin &&
    (!claimedOrigin || (selfOrigin !== null && claimedOrigin === selfOrigin));

  if (cleanKey) {
    const resolved = await getSiteByPublicKey(cleanKey);
    if (!resolved) {
      return {
        ok: false,
        status: 404,
        code: 'site_not_found',
        error: 'Clé d’intégration introuvable ou invalide.'
      };
    }

    const { site, brand, bot, organization } = resolved;
    if (!site.is_active) {
      return {
        ok: false,
        status: 403,
        code: 'site_inactive',
        error: 'Ce point d’entrée est temporairement désactivé.'
      };
    }
    if (brand.status !== 'active') {
      return {
        ok: false,
        status: 403,
        code: 'brand_inactive',
        error: 'Cette marque n’est actuellement pas active.'
      };
    }
    if (bot.status !== 'active') {
      return {
        ok: false,
        status: 403,
        code: 'bot_inactive',
        error: 'Cet assistant conversationnel est actuellement désactivé.'
      };
    }

    const isSelfHost = Boolean(selfOrigin && hostOrigin && selfOrigin === hostOrigin);
    if (!isDirectSelfPreview && !isSelfHost) {
      if (hasExternalRequestOrigin && !isOriginAllowed(requestOrigin, site.allowed_origins ?? [])) {
        return {
          ok: false,
          status: 403,
          code: 'origin_forbidden',
          error: 'Ce domaine n’est pas autorisé à charger cet assistant.'
        };
      }
      if (!hostOrigin || !isOriginAllowed(hostOrigin, site.allowed_origins ?? [])) {
        return {
          ok: false,
          status: 403,
          code: 'origin_forbidden',
          error: 'Ce domaine n’est pas autorisé à charger cet assistant.'
        };
      }
      if (site.path_prefix && params.contextUrl && !doesPathMatchPrefix(params.contextUrl, site.path_prefix)) {
        return {
          ok: false,
          status: 403,
          code: 'origin_forbidden',
          error: 'Ce point d’entrée n’est pas autorisé sur ce chemin.'
        };
      }
    }

    return { ok: true, site, brand, bot, organization };
  }

  // Pas de `siteKey` fourni : accès réservé à l'aperçu direct sur Luminae ou compatibilité legacy explicite.
  const def = await getDefaultBot();
  if (!def) {
    return {
      ok: false,
      status: 404,
      code: 'site_not_found',
      error: 'Aucun assistant par défaut configuré.'
    };
  }

  const legacyAllowed = Boolean((def.organization.settings as Record<string, unknown>)?.legacy_embed_compat);
  const isSelfHost = Boolean(selfOrigin && hostOrigin && selfOrigin === hostOrigin);
  if (!isDirectSelfPreview && !isSelfHost && !legacyAllowed) {
    return {
      ok: false,
      status: 403,
      code: 'site_key_required',
      error: 'Clé d’intégration (data-luminae-key) requise sur les sites externes.'
    };
  }

  if (def.brand.status !== 'active' || def.bot.status !== 'active') {
    return {
      ok: false,
      status: 403,
      code: 'bot_inactive',
      error: 'L’assistant par défaut est désactivé.'
    };
  }

  return {
    ok: true,
    site: null,
    brand: def.brand,
    bot: def.bot,
    organization: def.organization
  };
}

export interface AuthenticatedWidgetContext {
  visitorId: string;
  botId: string;
  brandId: string;
  siteId: string | null;
  visitor: {
    id: string;
    token: string;
    display_name: string | null;
    email: string | null;
    bot_id: string;
    brand_id: string;
    auth_user_id: string | null;
  };
}

/**
 * Authentifie une action widget post-session en vérifiant :
 * 1. Le jeton signé `X-Luminae-Context` (ou `body.contextToken`) — garantit `botId`, `brandId`, `visitorId`.
 * 2. La correspondance exacte en base sur `(visitorId, bot_id, token)`.
 * 3. Si `conversationId` est fourni (et existe déjà), qu'elle appartient bien à `(visitorId, botId)`.
 */
export async function authenticateWidgetAction(params: {
  req: Request;
  token: string;
  contextToken?: string | null;
  conversationId?: string | null;
  requireExistingConversation?: boolean;
}): Promise<
  | { ok: true; ctx: AuthenticatedWidgetContext; conversation: { id: string; visitor_id: string; bot_id: string; brand_id: string; status: string; source_url: string | null; assigned_agent_id: string | null; snoozed_until: string | null } | null }
  | { ok: false; status: number; error: string }
> {
  const rawCtx = params.req.headers.get('x-luminae-context') || params.contextToken || '';
  const verified = verifyWidgetContextToken(rawCtx);
  if (!verified) {
    return { ok: false, status: 401, error: 'Session widget expirée ou invalide. Rechargez la page.' };
  }

  const db = supabaseAdmin();
  const { data: visitor } = await db
    .from('visitors')
    .select('id, token, display_name, email, bot_id, brand_id, auth_user_id')
    .eq('id', verified.vid)
    .eq('bot_id', verified.bid)
    .eq('token', params.token)
    .maybeSingle();

  if (!visitor) {
    return { ok: false, status: 403, error: 'Identité visiteur non reconnue pour cet assistant.' };
  }

  let conv: any = null;
  if (params.conversationId) {
    const { data: convRow } = await db
      .from('conversations')
      .select('id, visitor_id, bot_id, brand_id, status, source_url, assigned_agent_id, snoozed_until')
      .eq('id', params.conversationId)
      .maybeSingle();

    if (convRow) {
      if (convRow.visitor_id !== visitor.id || convRow.bot_id !== verified.bid) {
        return { ok: false, status: 403, error: 'Conversation non autorisée pour cet assistant.' };
      }
      conv = convRow;
    } else if (params.requireExistingConversation) {
      return { ok: false, status: 404, error: 'Conversation introuvable.' };
    }
  }

  return {
    ok: true,
    ctx: {
      visitorId: visitor.id,
      botId: verified.bid,
      brandId: verified.brid,
      siteId: verified.sid,
      visitor: visitor as AuthenticatedWidgetContext['visitor']
    },
    conversation: conv
  };
}
