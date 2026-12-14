-- Lot 5 : Alertes d'identification visiteur (identify) + suivi & plafond de consommation IA.
-- 100 % idempotent ; RLS en refus total côté client (accès serveur service_role uniquement).

-- 1) Colonnes de diagnostic identify() sur public.visitors
alter table public.visitors
  add column if not exists identify_status text not null default 'missing',
  add column if not exists identify_issues text[] not null default '{}',
  add column if not exists identify_last_at timestamptz;

alter table public.visitors
  drop constraint if exists visitors_identify_status_check;

alter table public.visitors
  add constraint visitors_identify_status_check
  check (identify_status in ('ok', 'incomplete', 'missing'));

-- Backfill des visiteurs déjà identifiés avant cette migration
update public.visitors
set identify_status = 'ok',
    identify_issues = '{}'::text[]
where identify_status = 'missing'
  and (
    email is not null
    or external_id is not null
    or (display_name is not null and btrim(display_name) <> '' and display_name <> 'Visiteur')
  );

create index if not exists idx_visitors_identify_status
  on public.visitors (identify_status, last_seen_at desc);

-- 2) Journal de consommation IA (tokens & coût estimé) pour plafond mensuel
create table if not exists public.ai_usage_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  bot_id uuid references public.bots(id) on delete set null,
  provider text not null,
  model text not null,
  operation text not null default 'chat',
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  total_tokens integer not null default 0,
  estimated_cost_eur numeric(10, 6) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_usage_logs_org_month
  on public.ai_usage_logs (organization_id, created_at desc);

create index if not exists idx_ai_usage_logs_bot_month
  on public.ai_usage_logs (bot_id, created_at desc);

alter table public.ai_usage_logs enable row level security;
