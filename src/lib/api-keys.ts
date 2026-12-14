import { supabaseAdmin } from './supabase/admin';
import { constantTimeCompare } from './timing-safe';
import { API_V1_RULE, enforce } from './rate-limit';
import {
  extractBearerApiKey,
  hashApiKey,
  hasRequiredScope,
  type ApiKeyScope
} from './api-keys-pure';

export {
  API_KEY_SCOPES,
  API_KEY_SCOPE_LABELS,
  extractBearerApiKey,
  generateRawApiKey,
  hashApiKey,
  hasRequiredScope,
  normalizeApiKeyScopes,
  type ApiKeyScope
} from './api-keys-pure';

export interface AuthenticatedApiKey {
  id: string;
  organizationId: string;
  brandId: string | null;
  name: string;
  scopes: string[];
  allowedBrandIds: string[];
}

export type ApiKeyAuthResult =
  | { ok: true; key: AuthenticatedApiKey }
  | { ok: false; status: number; error: string };

/**
 * Authentifie une requête externe `/api/v1/*` par `Authorization: Bearer lum_sk_...`,
 * vérifie la non-révocation, le scope requis, le rate-limit et résout les marques accessibles.
 */
export async function authenticateApiKey(
  req: Request,
  requiredScope: ApiKeyScope
): Promise<ApiKeyAuthResult> {
  const rawKey = extractBearerApiKey(req.headers.get('authorization'));
  if (!rawKey) {
    return {
      ok: false,
      status: 401,
      error: 'En-tête Authorization: Bearer lum_sk_... manquant ou invalide.'
    };
  }

  const hash = hashApiKey(rawKey);
  const db = supabaseAdmin();
  const { data: row, error } = await db
    .from('api_keys')
    .select('id, organization_id, brand_id, name, key_hash, scopes, revoked_at')
    .eq('key_hash', hash)
    .is('revoked_at', null)
    .maybeSingle();

  if (error || !row || !constantTimeCompare(row.key_hash, hash)) {
    return { ok: false, status: 401, error: 'Clé API invalide ou révoquée.' };
  }

  if (!hasRequiredScope(row.scopes, requiredScope)) {
    return {
      ok: false,
      status: 403,
      error: `Permission insuffisante : scope « ${requiredScope} » requis.`
    };
  }

  const limited = await enforce(API_V1_RULE, req, row.id);
  if (limited) {
    return {
      ok: false,
      status: 429,
      error: 'Trop de requêtes API (limite : 60 requêtes par minute).'
    };
  }

  let allowedBrandIds: string[] = [];
  if (row.brand_id) {
    allowedBrandIds = [row.brand_id];
  } else {
    const { data: brands } = await db
      .from('brands')
      .select('id')
      .eq('organization_id', row.organization_id);
    allowedBrandIds = (brands ?? []).map((b) => b.id);
  }

  // Mise à jour non bloquante de last_used_at
  void db
    .from('api_keys')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', row.id)
    .then(() => {}, () => {});

  return {
    ok: true,
    key: {
      id: row.id,
      organizationId: row.organization_id,
      brandId: row.brand_id,
      name: row.name,
      scopes: row.scopes ?? [],
      allowedBrandIds
    }
  };
}
