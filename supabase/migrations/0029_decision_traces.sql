-- 0029 — Traces de décision « Pourquoi cette réponse ? » & motif d'escalade
-- 100 % idempotent. `decision_trace` n'est jamais diffusé sur le canal public visiteur `conv:{id}`.

alter table public.messages
  add column if not exists decision_trace jsonb;

alter table public.conversations
  add column if not exists escalation_reason text;

create index if not exists conversations_escalation_reason_idx
  on public.conversations (brand_id, escalation_reason)
  where escalation_reason is not null;
