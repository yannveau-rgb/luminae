-- 0028 — Liste unique de règles « Quand -> Alors » par assistant (ordre de priorité)
-- 100 % idempotent : crée `public.bot_rules` et migre les profils directs + workflows visuels actifs.

-- ── 1. Table des règles ordonnées par bot ─────────────────────────────────────
create table if not exists public.bot_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  bot_id uuid not null references public.bots(id) on delete cascade,
  position integer not null default 0,
  name text not null,
  enabled boolean not null default true,
  conditions jsonb not null default '{}'::jsonb,
  action jsonb not null default '{}'::jsonb,
  instructions text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bot_rules_bot_pos_idx
  on public.bot_rules (bot_id, position asc, created_at asc);

drop trigger if exists trg_bot_rules_updated on public.bot_rules;
create trigger trg_bot_rules_updated
  before update on public.bot_rules
  for each row execute function public.set_updated_at();

alter table public.bot_rules enable row level security;

-- ── 2. Backfill idempotent depuis profiles_config + workflows visuels actifs ──
do $$
declare
  v_bot record;
  v_prof record;
  v_wf record;
  v_trig jsonb;
  v_cond jsonb;
  v_pos int;
  v_trig_type text;
  v_trig_val text;
begin
  for v_bot in
    select b.id, br.organization_id, b.profiles_config
    from public.bots b
    join public.brands br on br.id = b.brand_id
    where b.status = 'active'
  loop
    if exists (select 1 from public.bot_rules r where r.bot_id = v_bot.id) then
      continue;
    end if;

    v_pos := 10;

    -- a) Profils configurés en transfert direct humain
    if v_bot.profiles_config is not null and jsonb_typeof(v_bot.profiles_config) = 'object' then
      for v_prof in
        select key, value
        from jsonb_each(v_bot.profiles_config)
        order by key asc
      loop
        if jsonb_typeof(v_prof.value) = 'object'
           and coalesce((v_prof.value ->> 'enabled')::boolean, true)
           and (v_prof.value ->> 'routing') = 'direct_human' then
          insert into public.bot_rules (
            organization_id,
            bot_id,
            position,
            name,
            enabled,
            conditions,
            action,
            instructions
          ) values (
            v_bot.organization_id,
            v_bot.id,
            v_pos,
            'Transfert direct — ' || v_prof.key,
            true,
            jsonb_build_object('profiles', jsonb_build_array(v_prof.key)),
            jsonb_strip_nulls(jsonb_build_object(
              'type', 'transfer_human',
              'priority', coalesce(nullif(v_prof.value ->> 'directHumanPriority', ''), 'high'),
              'message', nullif(trim(coalesce(v_prof.value ->> 'directHumanMessage', '')), '')
            )),
            ''
          );
          v_pos := v_pos + 10;
        end if;
      end loop;
    end if;

    -- b) Scénarios visuels actifs rattachés à ce bot
    for v_wf in
      select w.id, w.name, w.definition
      from public.workflows w
      where w.organization_id = v_bot.organization_id
        and w.kind = 'visual'
        and w.enabled = true
        and (
          w.scope = 'global'
          or exists (
            select 1 from public.workflow_bots wb
            where wb.workflow_id = w.id and wb.bot_id = v_bot.id
          )
        )
      order by w.created_at asc
    loop
      v_trig := null;
      if jsonb_typeof(v_wf.definition -> 'nodes') = 'array' then
        select elem into v_trig
        from jsonb_array_elements(v_wf.definition -> 'nodes') as elem
        where elem ->> 'type' = 'trigger'
        limit 1;
      end if;

      v_cond := '{}'::jsonb;
      if v_trig is not null and jsonb_typeof(v_trig -> 'data') = 'object' then
        v_trig_type := coalesce(v_trig -> 'data' ->> 'triggerType', '');
        v_trig_val := trim(coalesce(v_trig -> 'data' ->> 'triggerValue', ''));

        if v_trig_type = 'after_hours' then
          v_cond := v_cond || jsonb_build_object('hours', 'offline');
        elsif v_trig_type = 'page_visited' and v_trig_val <> '' then
          v_cond := v_cond || jsonb_build_object('url_contains', v_trig_val);
        elsif v_trig_type = 'intent_detected' and v_trig_val <> '' and v_trig_val <> 'general_inquiry' then
          v_cond := v_cond || jsonb_build_object('intent', v_trig_val);
        end if;

        if jsonb_typeof(v_trig -> 'data' -> 'keywords') = 'array'
           and jsonb_array_length(v_trig -> 'data' -> 'keywords') > 0 then
          v_cond := v_cond || jsonb_build_object('keywords', v_trig -> 'data' -> 'keywords');
        end if;
      end if;

      insert into public.bot_rules (
        organization_id,
        bot_id,
        position,
        name,
        enabled,
        conditions,
        action,
        instructions
      ) values (
        v_bot.organization_id,
        v_bot.id,
        v_pos,
        left(coalesce(nullif(trim(v_wf.name), ''), 'Parcours visuel'), 80),
        true,
        v_cond,
        jsonb_build_object('type', 'launch_workflow', 'workflow_id', v_wf.id::text),
        ''
      );
      v_pos := v_pos + 10;
    end loop;
  end loop;
end $$;
