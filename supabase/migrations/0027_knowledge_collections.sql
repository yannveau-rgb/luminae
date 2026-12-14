-- 0027 — Collections de connaissances par produit & abonnement explicite des bots
-- 100 % idempotent : aucune perte de données, rétrocompatibilité avec les articles sans collection.

-- ── 1. Table des collections ──────────────────────────────────────────────────
create table if not exists public.knowledge_collections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  brand_id uuid references public.brands(id) on delete set null,
  name text not null,
  description text not null default '',
  is_public_help_center boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists knowledge_collections_org_idx
  on public.knowledge_collections (organization_id, brand_id);

drop trigger if exists trg_knowledge_collections_updated on public.knowledge_collections;
create trigger trg_knowledge_collections_updated
  before update on public.knowledge_collections
  for each row execute function public.set_updated_at();

-- ── 2. Abonnements Bots × Collections ────────────────────────────────────────
create table if not exists public.bot_collections (
  bot_id uuid not null references public.bots(id) on delete cascade,
  collection_id uuid not null references public.knowledge_collections(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (bot_id, collection_id)
);

create index if not exists bot_collections_collection_idx
  on public.bot_collections (collection_id, bot_id);

-- ── 3. Rattachement des articles à une collection ─────────────────────────────
alter table public.articles
  add column if not exists collection_id uuid references public.knowledge_collections(id) on delete set null;

create index if not exists articles_collection_idx
  on public.articles (collection_id);

-- ── 4. RLS strict (deny-all client, accès serveur service_role) ───────────────
alter table public.knowledge_collections enable row level security;
alter table public.bot_collections enable row level security;

-- ── 5. Backfill idempotent des articles et bots existants ─────────────────────
do $$
declare
  v_default_org_id uuid;
  v_org record;
  v_bot record;
  v_common_col_id uuid;
  v_bot_col_id uuid;
  v_common_count int;
  v_bot_art_count int;
begin
  select id into v_default_org_id
  from public.organizations
  order by created_at asc
  limit 1;

  if v_default_org_id is null then
    return;
  end if;

  for v_org in
    select distinct coalesce(a.organization_id, v_default_org_id) as org_id
    from public.articles a
    where a.collection_id is null
  loop
    -- a) Collection « Tronc commun » pour articles globaux ou multi-bots
    select count(*) into v_common_count
    from public.articles a
    where a.collection_id is null
      and coalesce(a.organization_id, v_default_org_id) = v_org.org_id
      and (
        a.scope = 'global'
        or (select count(*) from public.article_bots ab where ab.article_id = a.id) <> 1
      );

    if v_common_count > 0 then
      select id into v_common_col_id
      from public.knowledge_collections
      where organization_id = v_org.org_id
        and brand_id is null
        and lower(trim(name)) = 'tronc commun'
      limit 1;

      if v_common_col_id is null then
        insert into public.knowledge_collections (organization_id, brand_id, name, description, is_public_help_center)
        values (
          v_org.org_id,
          null,
          'Tronc commun',
          'Articles transverses partagés par attribution entre les assistants sélectionnés.',
          true
        )
        returning id into v_common_col_id;
      end if;

      -- Abonner les bots existants de l'organisation à cette collection commune
      insert into public.bot_collections (bot_id, collection_id)
      select b.id, v_common_col_id
      from public.bots b
      join public.brands br on br.id = b.brand_id
      where br.organization_id = v_org.org_id
      on conflict (bot_id, collection_id) do nothing;

      update public.articles a
      set collection_id = v_common_col_id,
          organization_id = coalesce(a.organization_id, v_org.org_id)
      where a.collection_id is null
        and coalesce(a.organization_id, v_default_org_id) = v_org.org_id
        and (
          a.scope = 'global'
          or (select count(*) from public.article_bots ab where ab.article_id = a.id) <> 1
        );
    end if;

    -- b) Collections dédiées par bot pour les articles exclusifs (scope = 'scoped', 1 seul bot)
    for v_bot in
      select b.id, b.brand_id, coalesce(nullif(trim(b.display_name), ''), b.name) as col_name
      from public.bots b
      join public.brands br on br.id = b.brand_id
      where br.organization_id = v_org.org_id
    loop
      select count(*) into v_bot_art_count
      from public.articles a
      join public.article_bots ab on ab.article_id = a.id
      where a.collection_id is null
        and a.scope = 'scoped'
        and ab.bot_id = v_bot.id
        and (select count(*) from public.article_bots ab2 where ab2.article_id = a.id) = 1;

      if v_bot_art_count > 0 then
        select id into v_bot_col_id
        from public.knowledge_collections
        where organization_id = v_org.org_id
          and brand_id = v_bot.brand_id
          and lower(trim(name)) = lower(trim(v_bot.col_name))
        limit 1;

        if v_bot_col_id is null then
          insert into public.knowledge_collections (organization_id, brand_id, name, description, is_public_help_center)
          values (
            v_org.org_id,
            v_bot.brand_id,
            left(v_bot.col_name, 80),
            'Collection créée automatiquement lors de la migration depuis les articles dédiés.',
            true
          )
          returning id into v_bot_col_id;
        end if;

        insert into public.bot_collections (bot_id, collection_id)
        values (v_bot.id, v_bot_col_id)
        on conflict (bot_id, collection_id) do nothing;

        update public.articles a
        set collection_id = v_bot_col_id,
            organization_id = coalesce(a.organization_id, v_org.org_id)
        where a.collection_id is null
          and a.scope = 'scoped'
          and exists (
            select 1 from public.article_bots ab where ab.article_id = a.id and ab.bot_id = v_bot.id
          )
          and (select count(*) from public.article_bots ab2 where ab2.article_id = a.id) = 1;
      end if;
    end loop;
  end loop;
end $$;

-- ── 6. RPC RAG hybride cloisonnée par COLLECTIONS (avec repli hérité) ─────────
drop function if exists public.match_articles_for_bot(vector, text, uuid, text[], int);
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
