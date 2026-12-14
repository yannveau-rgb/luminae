-- 0030 — États Brouillon / Publié & Historique des modifications (« qui a changé quoi »)
-- 100 % idempotent.

-- ── 1. Colonnes Brouillon / Publication sur bot_rules, workflows et articles ──
alter table public.bot_rules
  add column if not exists publish_status text not null default 'published'
    check (publish_status in ('draft', 'published')),
  add column if not exists published_at timestamptz,
  add column if not exists published_by uuid references public.agents(id) on delete set null,
  add column if not exists updated_by uuid references public.agents(id) on delete set null;

alter table public.workflows
  add column if not exists publish_status text not null default 'published'
    check (publish_status in ('draft', 'published')),
  add column if not exists published_at timestamptz,
  add column if not exists published_by uuid references public.agents(id) on delete set null,
  add column if not exists updated_by uuid references public.agents(id) on delete set null;

alter table public.articles
  add column if not exists publish_status text not null default 'published'
    check (publish_status in ('draft', 'published')),
  add column if not exists published_at timestamptz,
  add column if not exists published_by uuid references public.agents(id) on delete set null,
  add column if not exists updated_by uuid references public.agents(id) on delete set null;

update public.bot_rules
set published_at = coalesce(updated_at, created_at)
where publish_status = 'published' and published_at is null;

update public.workflows
set published_at = coalesce(updated_at, created_at)
where publish_status = 'published' and published_at is null;

update public.articles
set published_at = coalesce(updated_at, created_at)
where publish_status = 'published' and published_at is null;

-- ── 2. Journal d'historique unifié (règles, parcours, articles) ──────────────
create table if not exists public.config_revisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  entity_type text not null check (entity_type in ('rule', 'workflow', 'article')),
  entity_id uuid not null,
  entity_name text not null default '',
  action text not null check (action in ('create', 'save_draft', 'publish', 'unpublish', 'update', 'delete')),
  actor_id uuid references public.agents(id) on delete set null,
  actor_name text not null,
  summary text not null default '',
  snapshot jsonb,
  created_at timestamptz not null default now()
);

create index if not exists config_revisions_entity_idx
  on public.config_revisions (entity_type, entity_id, created_at desc);

create index if not exists config_revisions_org_idx
  on public.config_revisions (organization_id, created_at desc);

alter table public.config_revisions enable row level security;

-- ── 3. Exclure les articles en brouillon de match_articles_for_bot ────────────
drop function if exists public.match_articles_for_bot(vector, text, uuid, text[], int, uuid[]);

create or replace function public.match_articles_for_bot(
  query_embedding vector(1024),
  query_text text default '',
  p_bot_id uuid default null,
  allowed_audiences text[] default array['all']::text[],
  match_count int default 8,
  p_collection_ids uuid[] default null
)
returns table (
  id uuid,
  title text,
  content text,
  category text,
  tags text[],
  audiences text[],
  scope text,
  collection_id uuid,
  similarity float,
  lexical_rank float
)
language sql
stable
set search_path = public, pg_temp
as $$
  with scoped as (
    select a.*
    from public.articles a
    where p_bot_id is not null
      and coalesce(a.publish_status, 'published') = 'published'
      and (
        case
          when p_collection_ids is not null then
            a.collection_id = any(p_collection_ids)
          when a.collection_id is not null then
            exists (
              select 1
              from public.bot_collections bc
              where bc.collection_id = a.collection_id
                and bc.bot_id = p_bot_id
            )
          else
            (
              a.scope = 'global'
              or exists (
                select 1
                from public.article_bots ab
                where ab.article_id = a.id
                  and ab.bot_id = p_bot_id
              )
            )
        end
      )
      and a.audiences && allowed_audiences
  ),
  semantic as (
    select
      a.id,
      1 - (a.embedding <=> query_embedding) as sim
    from scoped a
    where a.embedding is not null
    order by a.embedding <=> query_embedding
    limit greatest(match_count * 4, 24)
  ),
  lexical as (
    select
      a.id,
      ts_rank_cd(
        to_tsvector('french', coalesce(a.title, '') || ' ' || coalesce(a.category, '') || ' ' || coalesce(a.content, '')),
        websearch_to_tsquery('french', query_text)
      )::float as lrank
    from scoped a
    where length(trim(coalesce(query_text, ''))) >= 2
      and to_tsvector('french', coalesce(a.title, '') || ' ' || coalesce(a.category, '') || ' ' || coalesce(a.content, ''))
          @@ websearch_to_tsquery('french', query_text)
    limit greatest(match_count * 4, 24)
  ),
  combined as (
    select
      coalesce(s.id, l.id) as id,
      coalesce(s.sim, 0.0)::float as similarity,
      coalesce(l.lrank, 0.0)::float as lexical_rank
    from semantic s
    full outer join lexical l on l.id = s.id
  )
  select
    a.id,
    a.title,
    a.content,
    a.category,
    a.tags,
    a.audiences,
    a.scope,
    a.collection_id,
    c.similarity,
    c.lexical_rank
  from combined c
  join scoped a on a.id = c.id
  order by (c.similarity * 0.75 + least(c.lexical_rank, 1.0) * 0.25) desc
  limit match_count;
$$;

revoke execute on function public.match_articles_for_bot(vector, text, uuid, text[], int, uuid[]) from public, anon, authenticated;
grant execute on function public.match_articles_for_bot(vector, text, uuid, text[], int, uuid[]) to service_role;
