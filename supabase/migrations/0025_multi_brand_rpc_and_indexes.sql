-- 0025 — Index composites Multi-Marques & RPC RAG cloisonnée par bot

-- ── 1. Index composites pour performances Inbox & Statistiques 3 niveaux ───────
create index if not exists conversations_brand_created_idx
  on public.conversations (brand_id, created_at desc);

create index if not exists conversations_bot_created_idx
  on public.conversations (bot_id, created_at desc);

create index if not exists conversations_brand_status_updated_idx
  on public.conversations (brand_id, status, updated_at desc);

create index if not exists conversations_bot_status_updated_idx
  on public.conversations (bot_id, status, updated_at desc);

create index if not exists visitors_brand_last_seen_idx
  on public.visitors (brand_id, last_seen_at desc);

create index if not exists visitors_bot_last_seen_idx
  on public.visitors (bot_id, last_seen_at desc);

create index if not exists call_logs_brand_started_idx
  on public.call_logs (brand_id, started_at desc);

create index if not exists call_logs_bot_started_idx
  on public.call_logs (bot_id, started_at desc);

-- ── 2. RPC RAG hybride cloisonnée par BOT et par AUDIENCE (fail-closed) ─────────
-- Un bot ne peut exploiter QUE :
--  - les articles globaux (`scope = 'global'`), ou
--  - les articles explicitement liés à ce `p_bot_id` dans `public.article_bots`,
-- ET correspondant aux `allowed_audiences` du profil visiteur.
-- Si `p_bot_id` est NULL, renvoie 0 ligne (isolation garantie).
create or replace function public.match_articles_for_bot(
  query_embedding vector(1024),
  query_text text default '',
  p_bot_id uuid default null,
  allowed_audiences text[] default array['all']::text[],
  match_count int default 8
)
returns table (
  id uuid,
  title text,
  content text,
  category text,
  tags text[],
  audiences text[],
  scope text,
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
        a.scope = 'global'
        or exists (
          select 1
          from public.article_bots ab
          where ab.article_id = a.id
            and ab.bot_id = p_bot_id
        )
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
    c.similarity,
    c.lexical_rank
  from combined c
  join scoped a on a.id = c.id
  order by (c.similarity * 0.75 + least(c.lexical_rank, 1.0) * 0.25) desc
  limit match_count;
$$;

revoke execute on function public.match_articles_for_bot(vector, text, uuid, text[], int) from public, anon, authenticated;
grant execute on function public.match_articles_for_bot(vector, text, uuid, text[], int) to service_role;

-- ── 3. Enregistrement atomique d'exécution de workflow (sans concurrence) ─────
create or replace function public.record_workflow_execution(
  p_workflow_id uuid,
  p_workflow_name text,
  p_workflow_kind text,
  p_bot_id uuid,
  p_brand_id uuid,
  p_conversation_id uuid,
  p_trigger_type text,
  p_outcome text,
  p_actions_count int default 0
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.workflow_executions (
    workflow_id,
    workflow_name,
    workflow_kind,
    bot_id,
    brand_id,
    conversation_id,
    trigger_type,
    outcome,
    actions_count
  )
  values (
    p_workflow_id,
    p_workflow_name,
    p_workflow_kind,
    p_bot_id,
    p_brand_id,
    p_conversation_id,
    p_trigger_type,
    p_outcome,
    greatest(coalesce(p_actions_count, 0), 0)
  );

  if p_workflow_id is not null then
    update public.workflows
       set execution_count = execution_count + 1,
           last_executed_at = now()
     where id = p_workflow_id;
  end if;
end;
$$;

revoke execute on function public.record_workflow_execution(uuid, text, text, uuid, uuid, uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.record_workflow_execution(uuid, text, text, uuid, uuid, uuid, text, text, int) to service_role;
