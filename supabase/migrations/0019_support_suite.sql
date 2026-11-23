-- 0019_support_suite.sql
-- Suite Support & SAV Luminae :
-- 1. Numéro de ticket lisible (#LUM-1001...), priorités (low/normal/urgent),
--    mise en attente / snooze, tags (manuels + auto-tagging IA), diagnostic technique 1-clic,
--    et traçabilité de fusion de conversations.
-- 2. Notes internes permanentes sur la fiche visiteur (visibles sur tous ses futurs dossiers).

-- ── 1. Conversations : colonnes Support ───────────────────────────────────────
create sequence if not exists public.conversations_ticket_number_seq start with 1001;

alter table public.conversations
  add column if not exists ticket_number integer default nextval('public.conversations_ticket_number_seq'),
  add column if not exists priority text not null default 'normal' check (priority in ('low', 'normal', 'urgent')),
  add column if not exists snoozed_until timestamptz,
  add column if not exists tags text[] not null default '{}',
  add column if not exists diagnostic jsonb,
  add column if not exists merged_into_id uuid references public.conversations(id) on delete set null;

-- Rétro-remplissage des numéros de tickets pour les conversations existantes
update public.conversations
set ticket_number = nextval('public.conversations_ticket_number_seq')
where ticket_number is null;

-- ── 2. Visiteurs : notes permanentes multi-dossiers ───────────────────────────
alter table public.visitors
  add column if not exists notes text;

-- ── 3. Index de performance Support ───────────────────────────────────────────
create index if not exists conversations_ticket_number_idx on public.conversations (ticket_number);
create index if not exists conversations_priority_idx on public.conversations (priority, updated_at desc);
create index if not exists conversations_snoozed_idx on public.conversations (snoozed_until) where snoozed_until is not null;
create index if not exists conversations_tags_gin_idx on public.conversations using gin (tags);
