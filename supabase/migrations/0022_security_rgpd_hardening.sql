-- ============================================================================
-- 0022_security_rgpd_hardening.sql
-- Correctif de sécurité critique (SEC-CRIT-01) :
-- Supprime la policy RLS permissive "call_logs_read_authenticated" créée en 0021.
-- Les visiteurs anonymes du widget s'authentifient via supabase.auth.signInAnonymously()
-- et reçoivent le rôle Postgres `authenticated`. Une policy `TO authenticated USING (true)`
-- exposait donc toute la table `call_logs` en lecture directe via PostgREST.
-- Toutes les lectures légitimes passent par les routes API serveur (`service_role`).
-- ============================================================================

DROP POLICY IF EXISTS "call_logs_read_authenticated" ON public.call_logs;
