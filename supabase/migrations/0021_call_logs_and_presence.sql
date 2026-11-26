-- 0021_call_logs_and_presence.sql
-- 1) Statut de disponibilité conseiller (En ligne / Hors ligne) pour le routage et la hotline
-- 2) Journal des appels téléphoniques (hotline externe + appels WebRTC Luminae) pour les Statistiques

ALTER TABLE public.agents
  ADD COLUMN IF NOT EXISTS is_online boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS status_updated_at timestamptz DEFAULT now();

CREATE TABLE IF NOT EXISTS public.call_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_call_id text,
  provider text NOT NULL DEFAULT 'hotline',
  direction text NOT NULL DEFAULT 'inbound' CHECK (direction IN ('inbound', 'outbound')),
  status text NOT NULL DEFAULT 'answered' CHECK (status IN ('answered', 'missed', 'voicemail', 'abandoned')),
  caller_number text,
  caller_name text,
  agent_id uuid REFERENCES public.agents(id) ON DELETE SET NULL,
  agent_name text,
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  wait_seconds integer NOT NULL DEFAULT 0 CHECK (wait_seconds >= 0),
  recording_url text,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  notes text,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS call_logs_started_at_idx ON public.call_logs (started_at DESC);
CREATE INDEX IF NOT EXISTS call_logs_agent_id_idx ON public.call_logs (agent_id);
CREATE INDEX IF NOT EXISTS call_logs_status_idx ON public.call_logs (status);

ALTER TABLE public.call_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "call_logs_read_authenticated" ON public.call_logs;
CREATE POLICY "call_logs_read_authenticated"
  ON public.call_logs FOR SELECT
  TO authenticated
  USING (true);
