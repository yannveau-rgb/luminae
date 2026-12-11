import { randomBytes } from 'node:crypto';
import { supabaseAdmin } from './supabase/admin';
import { isUuid } from './utils';
import type { Bot, BotSettings, Brand, BrandSite, Organization } from './types';

/**
 * Couche d'accès centralisée à l'architecture hiérarchique :
 * Organisations → Marques (`brands`) → Sites (`brand_sites`) & Bots (`bots`).
 *
 * Un cache en mémoire court (30s) évite de multiplier les requêtes sur les
 * routes temps réel ; toute mutation admin appelle `invalidateMultiBrandCache()`.
 */

export interface ResolvedBotBundle {
  organization: Organization;
  brand: Brand;
  bot: Bot;
  normalizedSettings: BotSettings;
}

export interface ResolvedSiteBundle {
  site: BrandSite;
  brand: Brand;
  bot: Bot;
  organization: Organization;
}

const CACHE_TTL_MS = 30_000;

let defaultBotCache: { value: ResolvedBotBundle; expiresAt: number } | null = null;
const botCache = new Map<string, { value: ResolvedBotBundle; expiresAt: number }>();
const siteKeyCache = new Map<string, { value: ResolvedSiteBundle; expiresAt: number }>();

export function invalidateMultiBrandCache(botId?: string, sitePublicKey?: string): void {
  defaultBotCache = null;
  if (botId) {
    botCache.delete(botId);
  } else {
    botCache.clear();
  }
  if (sitePublicKey) {
    siteKeyCache.delete(sitePublicKey);
  } else {
    siteKeyCache.clear();
  }
}

export function generatePublicKey(): string {
  return `lum_pk_${randomBytes(18).toString('hex')}`;
}

export function slugify(input: string, fallback = 'item'): string {
  const base = (input ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || fallback;
}

/** Convertit une ligne `bots` + `brands` vers le contrat `BotSettings` consommé par le moteur IA. */
export function botRowToSettings(bot: Bot, brand: Brand): BotSettings {
  const instructionsParts = [bot.system_instructions, bot.operating_guidelines]
    .map((s) => (typeof s === 'string' ? s.trim() : ''))
    .filter(Boolean);

  return {
    bot_id: bot.id,
    brand_id: brand.id,
    bot_name: bot.display_name || bot.name || 'Assistant',
    avatar_url: bot.avatar_url ?? null,
    welcome_message: bot.welcome_message,
    fallback_message: bot.fallback_message,
    offline_message: bot.offline_message,
    tone: bot.tone === 'formal' ? 'formal' : 'casual',
    reply_length:
      bot.reply_length === 'concise' || bot.reply_length === 'detailed'
        ? bot.reply_length
        : 'normal',
    small_talk_enabled: Boolean(bot.small_talk_enabled),
    accent_color: bot.accent_color || brand.primary_color || '#0B7A6E',
    suggestions: Array.isArray(bot.suggestions) ? bot.suggestions : [],
    rag_threshold: Number(bot.rag_threshold ?? 0.32),
    rag_top_k: Number(bot.rag_top_k ?? 4),
    privacy_url: bot.privacy_url ?? null,
    company_name: brand.name ?? null,
    company_activity: brand.activity ?? null,
    company_description: bot.presentation || brand.description || null,
    brand_vibe: bot.brand_vibe ?? null,
    custom_instructions: instructionsParts.join('\n\n') || null,
    operating_guidelines: bot.operating_guidelines ?? null
  };
}

export async function getDefaultOrganization(): Promise<Organization | null> {
  const db = supabaseAdmin();
  const { data } = await db
    .from('organizations')
    .select('*')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data as unknown as Organization | null) ?? null;
}

export async function getDefaultBrand(): Promise<Brand | null> {
  const db = supabaseAdmin();
  const { data: defaultBot } = await db
    .from('bots')
    .select('brand_id')
    .eq('is_default', true)
    .maybeSingle();
  if (defaultBot?.brand_id) {
    const { data: brand } = await db.from('brands').select('*').eq('id', defaultBot.brand_id).maybeSingle();
    if (brand) return brand as unknown as Brand;
  }
  const { data: firstBrand } = await db
    .from('brands')
    .select('*')
    .neq('status', 'archived')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  return (firstBrand as unknown as Brand | null) ?? null;
}

export async function getBotWithBrand(botId: string): Promise<ResolvedBotBundle | null> {
  const now = Date.now();
  const cached = botCache.get(botId);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const db = supabaseAdmin();
  const { data: botRow } = await db.from('bots').select('*').eq('id', botId).maybeSingle();
  if (!botRow) return null;

  const [{ data: brandRow }, { data: orgRow }] = await Promise.all([
    db.from('brands').select('*').eq('id', botRow.brand_id).maybeSingle(),
    db.from('organizations').select('*').eq('id', botRow.organization_id).maybeSingle()
  ]);
  if (!brandRow || !orgRow) return null;

  const bot = botRow as unknown as Bot;
  const brand = brandRow as unknown as Brand;
  const organization = orgRow as unknown as Organization;
  const bundle: ResolvedBotBundle = {
    organization,
    brand,
    bot,
    normalizedSettings: botRowToSettings(bot, brand)
  };
  botCache.set(botId, { value: bundle, expiresAt: now + CACHE_TTL_MS });
  return bundle;
}

export async function getDefaultBot(): Promise<ResolvedBotBundle | null> {
  const now = Date.now();
  if (defaultBotCache && defaultBotCache.expiresAt > now) {
    return defaultBotCache.value;
  }

  const db = supabaseAdmin();
  let { data: botRow } = await db
    .from('bots')
    .select('*')
    .eq('is_default', true)
    .maybeSingle();

  if (!botRow) {
    const { data: firstBot } = await db
      .from('bots')
      .select('*')
      .neq('status', 'archived')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    botRow = firstBot;
  }
  if (!botRow) return null;

  const bundle = await getBotWithBrand(botRow.id);
  if (bundle) {
    defaultBotCache = { value: bundle, expiresAt: now + CACHE_TTL_MS };
  }
  return bundle;
}

export async function getSiteByPublicKey(publicKey: string): Promise<ResolvedSiteBundle | null> {
  const cleanKey = (publicKey ?? '').trim();
  if (!cleanKey) return null;

  const now = Date.now();
  const cached = siteKeyCache.get(cleanKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const db = supabaseAdmin();
  const { data: siteRow } = await db
    .from('brand_sites')
    .select('*')
    .eq('public_key', cleanKey)
    .maybeSingle();
  if (!siteRow) return null;

  const botBundle = await getBotWithBrand(siteRow.bot_id);
  if (!botBundle) return null;

  const resolved: ResolvedSiteBundle = {
    site: siteRow as unknown as BrandSite,
    brand: botBundle.brand,
    bot: botBundle.bot,
    organization: botBundle.organization
  };
  siteKeyCache.set(cleanKey, { value: resolved, expiresAt: now + CACHE_TTL_MS });
  return resolved;
}

export interface BotScopeSummary {
  id: string;
  name: string;
  display_name: string;
  brand_id: string;
  brand_name: string;
  brand_color: string;
}

/** Charge un index des assistants et de leur marque pour enrichir articles/workflows. */
export async function loadBotsCatalogMap(): Promise<Map<string, BotScopeSummary>> {
  const db = supabaseAdmin();
  const [{ data: brands }, { data: bots }] = await Promise.all([
    db.from('brands').select('id, name, primary_color'),
    db.from('bots').select('id, name, display_name, brand_id')
  ]);
  const brandById = new Map<string, { name: string; color: string }>();
  for (const b of brands ?? []) {
    brandById.set(b.id, { name: b.name, color: b.primary_color || '#0B7A6E' });
  }
  const map = new Map<string, BotScopeSummary>();
  for (const bt of bots ?? []) {
    const br = brandById.get(bt.brand_id);
    map.set(bt.id, {
      id: bt.id,
      name: bt.name,
      display_name: bt.display_name,
      brand_id: bt.brand_id,
      brand_name: br?.name ?? 'Marque',
      brand_color: br?.color ?? '#0B7A6E'
    });
  }
  return map;
}

/**
 * Synchronise la table de liaison (`article_bots` ou `workflow_bots`) sans dupliquer la ressource.
 * En mode `global`, les liaisons spécifiques sont nettoyées pour que tous les bots y accèdent dynamiquement.
 */
export async function syncResourceBotLinks(
  table: 'article_bots' | 'workflow_bots',
  fkCol: 'article_id' | 'workflow_id',
  resourceId: string,
  scope: 'global' | 'scoped',
  requestedBotIds: unknown
): Promise<string[]> {
  const db = supabaseAdmin();
  const rawList = Array.isArray(requestedBotIds)
    ? requestedBotIds.filter((id): id is string => typeof id === 'string' && isUuid(id))
    : [];
  const uniqueIds = Array.from(new Set(rawList));

  let validBotIds: string[] = [];
  if (scope === 'scoped' && uniqueIds.length > 0) {
    const { data: existingBots } = await db
      .from('bots')
      .select('id')
      .in('id', uniqueIds);
    validBotIds = (existingBots ?? []).map((b) => b.id);
  }

  await (db.from(table) as any).delete().eq(fkCol, resourceId);

  if (scope === 'scoped' && validBotIds.length > 0) {
    await (db.from(table) as any).insert(
      validBotIds.map((botId) => ({
        [fkCol]: resourceId,
        bot_id: botId
      }))
    );
  }

  return validBotIds;
}
