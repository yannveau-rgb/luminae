-- 0023 — Architecture Multi-Marques & Multi-Bots (Schéma relationnel)
-- Création idempotente des tables hiérarchiques :
--   organizations -> brands -> bots & brand_sites
--   agent_brands (restriction d'accès conseillers par marque)
--   article_bots (mutualisation dynamique KB sans duplication)
--   workflows + workflow_bots + workflow_executions (workflows dynamiques + analytique)
--   rgpd_requests (sortie du JSONB bot_settings)
-- + Colonnes de rattachement sur conversations, visitors, call_logs et articles.

-- ── 1. Organisations / Espaces de travail ─────────────────────────────────────
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── 2. Marques ────────────────────────────────────────────────────────────────
create table if not exists public.brands (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null,
  description text,
  activity text,
  logo_url text,
  primary_color text not null default '#0B7A6E',
  status text not null default 'active' check (status in ('active', 'inactive', 'archived')),
  default_locale text not null default 'fr',
  timezone text not null default 'Europe/Paris',
  business_hours jsonb,
  integrations_config jsonb not null default '{}'::jsonb,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug)
);

create index if not exists brands_org_status_idx on public.brands (organization_id, status);

-- ── 3. Bots (assistants conversationnels indépendants) ────────────────────────
create table if not exists public.bots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete restrict,
  slug text not null,
  name text not null,
  display_name text not null,
  status text not null default 'active' check (status in ('active', 'inactive', 'archived')),
  is_default boolean not null default false,
  avatar_url text,
  accent_color text not null default '#0B7A6E',
  presentation text,
  brand_vibe text,
  system_instructions text,
  operating_guidelines text,
  welcome_message text not null default 'Bonjour 👋 Posez-moi votre question.',
  fallback_message text not null default 'Je transmets votre demande à un agent.',
  offline_message text not null default 'Nos agents ne sont pas disponibles pour le moment.',
  tone text not null default 'casual' check (tone in ('formal', 'casual')),
  reply_length text not null default 'normal' check (reply_length in ('concise', 'normal', 'detailed')),
  small_talk_enabled boolean not null default true,
  suggestions text[] not null default '{}',
  privacy_url text,
  rag_threshold numeric not null default 0.32,
  rag_top_k integer not null default 4,
  ai_provider_override jsonb,
  profiles_config jsonb not null default '{}'::jsonb,
  prechat_config jsonb,
  triggers_config jsonb,
  routing_config jsonb,
  incident_config jsonb,
  webhooks_config jsonb,
  telephony_config jsonb,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, slug)
);

create unique index if not exists bots_org_default_idx
  on public.bots (organization_id)
  where is_default = true;

create index if not exists bots_brand_status_idx on public.bots (brand_id, status);

-- ── 4. Sites internet & Points d'entrée ───────────────────────────────────────
create table if not exists public.brand_sites (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands(id) on delete restrict,
  bot_id uuid not null references public.bots(id) on delete restrict,
  name text not null,
  domain text not null,
  allowed_origins text[] not null default '{}',
  path_prefix text,
  public_key text not null unique,
  identity_secret text,
  is_active boolean not null default true,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists brand_sites_brand_idx on public.brand_sites (brand_id);
create index if not exists brand_sites_bot_idx on public.brand_sites (bot_id);

-- Garantir qu'un site d'une marque ne peut être rattaché qu'à un bot de cette même marque.
create or replace function public.check_brand_site_bot_brand()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_bot_brand_id uuid;
begin
  select b.brand_id into v_bot_brand_id
  from public.bots b
  where b.id = new.bot_id;

  if v_bot_brand_id is null then
    raise exception 'Bot introuvable pour ce site (%).', new.bot_id;
  end if;
  if v_bot_brand_id <> new.brand_id then
    raise exception 'Le bot (%) n''appartient pas à la marque (%).', new.bot_id, new.brand_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_brand_sites_check_brand on public.brand_sites;
create trigger trg_brand_sites_check_brand
  before insert or update on public.brand_sites
  for each row execute function public.check_brand_site_bot_brand();

-- ── 5. Cloisonnement des conseillers par marque ───────────────────────────────
alter table public.agents
  add column if not exists brand_access_scope text not null default 'all'
  check (brand_access_scope in ('all', 'restricted'));

create table if not exists public.agent_brands (
  agent_id uuid not null references public.agents(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (agent_id, brand_id)
);

create index if not exists agent_brands_brand_idx on public.agent_brands (brand_id, agent_id);

-- ── 6. Base de connaissances dynamique par bot ────────────────────────────────
alter table public.articles
  add column if not exists organization_id uuid references public.organizations(id) on delete cascade,
  add column if not exists scope text not null default 'scoped'
  check (scope in ('global', 'scoped'));

create table if not exists public.article_bots (
  article_id uuid not null references public.articles(id) on delete cascade,
  bot_id uuid not null references public.bots(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (article_id, bot_id)
);

create index if not exists article_bots_bot_idx on public.article_bots (bot_id, article_id);
create index if not exists articles_scope_global_idx on public.articles (id) where scope = 'global';

-- ── 7. Workflows dynamiques par bot & journalisation des exécutions ───────────
create table if not exists public.workflows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  legacy_id text,
  kind text not null check (kind in ('linear', 'visual')),
  name text not null,
  description text not null default '',
  enabled boolean not null default true,
  scope text not null default 'scoped' check (scope in ('global', 'scoped')),
  definition jsonb not null default '{}'::jsonb,
  execution_count integer not null default 0,
  last_executed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists workflows_org_legacy_idx
  on public.workflows (organization_id, legacy_id)
  where legacy_id is not null;

create table if not exists public.workflow_bots (
  workflow_id uuid not null references public.workflows(id) on delete cascade,
  bot_id uuid not null references public.bots(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (workflow_id, bot_id)
);

create index if not exists workflow_bots_bot_idx on public.workflow_bots (bot_id, workflow_id);

create table if not exists public.workflow_executions (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid references public.workflows(id) on delete set null,
  workflow_name text not null,
  workflow_kind text not null check (workflow_kind in ('linear', 'visual')),
  bot_id uuid not null references public.bots(id) on delete cascade,
  brand_id uuid not null references public.brands(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  trigger_type text,
  outcome text not null check (outcome in ('replied', 'escalated', 'resolved', 'tagged', 'webhook', 'error')),
  actions_count integer not null default 0,
  executed_at timestamptz not null default now()
);

create index if not exists workflow_executions_brand_idx on public.workflow_executions (brand_id, executed_at desc);
create index if not exists workflow_executions_bot_idx on public.workflow_executions (bot_id, executed_at desc);
create index if not exists workflow_executions_wf_idx on public.workflow_executions (workflow_id, executed_at desc);

-- ── 8. Registre RGPD dédié ────────────────────────────────────────────────────
create table if not exists public.rgpd_requests (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  brand_id uuid references public.brands(id) on delete set null,
  bot_id uuid references public.bots(id) on delete set null,
  visitor_id uuid,
  visitor_name text,
  conversation_id uuid,
  source_url text,
  status text not null default 'pending' check (status in ('pending', 'processed')),
  requested_at timestamptz not null default now(),
  processed_at timestamptz,
  processed_by text
);

-- ── 9. Rattachement des tables opérationnelles ────────────────────────────────
alter table public.conversations
  add column if not exists brand_id uuid references public.brands(id) on delete restrict,
  add column if not exists bot_id uuid references public.bots(id) on delete restrict,
  add column if not exists site_id uuid references public.brand_sites(id) on delete set null;

alter table public.visitors
  add column if not exists brand_id uuid references public.brands(id) on delete restrict,
  add column if not exists bot_id uuid references public.bots(id) on delete restrict;

alter table public.call_logs
  add column if not exists brand_id uuid references public.brands(id) on delete set null,
  add column if not exists bot_id uuid references public.bots(id) on delete set null;

-- ── 10. RLS strict (deny-all client, accès serveur service_role) & Triggers ───
alter table public.organizations enable row level security;
alter table public.brands enable row level security;
alter table public.bots enable row level security;
alter table public.brand_sites enable row level security;
alter table public.agent_brands enable row level security;
alter table public.article_bots enable row level security;
alter table public.workflows enable row level security;
alter table public.workflow_bots enable row level security;
alter table public.workflow_executions enable row level security;
alter table public.rgpd_requests enable row level security;

drop trigger if exists trg_organizations_updated on public.organizations;
create trigger trg_organizations_updated
  before update on public.organizations
  for each row execute function public.set_updated_at();

drop trigger if exists trg_brands_updated on public.brands;
create trigger trg_brands_updated
  before update on public.brands
  for each row execute function public.set_updated_at();

drop trigger if exists trg_bots_updated on public.bots;
create trigger trg_bots_updated
  before update on public.bots
  for each row execute function public.set_updated_at();

drop trigger if exists trg_brand_sites_updated on public.brand_sites;
create trigger trg_brand_sites_updated
  before update on public.brand_sites
  for each row execute function public.set_updated_at();

drop trigger if exists trg_workflows_updated on public.workflows;
create trigger trg_workflows_updated
  before update on public.workflows
  for each row execute function public.set_updated_at();
