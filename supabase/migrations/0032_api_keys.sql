-- Lot 6 : Clés API REST externes (`lum_sk_...`) pour /api/v1/*
-- 100 % idempotent ; RLS en refus total côté client (accès serveur service_role uniquement).

create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid references public.brands(id) on delete set null,
  name text not null,
  key_prefix text not null,
  key_hash text not null unique,
  scopes text[] not null default '{conversations:read}',
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references public.agents(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_api_keys_org
  on public.api_keys (organization_id, revoked_at);

create index if not exists idx_api_keys_hash
  on public.api_keys (key_hash)
  where revoked_at is null;

alter table public.api_keys enable row level security;
