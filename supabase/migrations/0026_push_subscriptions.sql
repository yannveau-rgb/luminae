-- Migration 0026 : Abonnements Web Push (PWA mobile & bureau)
-- Stocke les endpoints PushSubscription (RFC 8291 / VAPID) par agent et par appareil
-- afin d'acheminer les notifications même lorsque l'app mobile est fermée ou en arrière-plan.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_agent_id_idx
  on public.push_subscriptions(agent_id);

-- RLS en refus total : l'accès passe exclusivement par les routes serveur (supabaseAdmin).
alter table public.push_subscriptions enable row level security;
