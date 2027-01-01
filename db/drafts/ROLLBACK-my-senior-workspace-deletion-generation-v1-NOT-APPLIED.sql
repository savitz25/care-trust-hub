-- NOT APPLIED. Requires Founder GO.
-- Target: Senior Trust Hub production, Supabase wiuiwgbablgyssuxrjho.
-- Rolls back only my-senior-workspace-deletion-generation-v1-NOT-APPLIED.sql.
-- Restores the prior authenticated write grants, then drops the RPCs and columns.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $rollback_deletion_generation_v1$
BEGIN
  IF to_regclass('public.my_senior_workspaces') IS NULL THEN
    RAISE EXCEPTION 'public.my_senior_workspaces is missing; rollback stopped';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'my_senior_workspaces'
      AND column_name = 'deleted_at'
  ) AND EXISTS (
    SELECT 1 FROM public.my_senior_workspaces WHERE deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Workspace table contains deletion tombstones; rollback stopped';
  END IF;
END
$rollback_deletion_generation_v1$;

DROP FUNCTION IF EXISTS public.senior_recreate_workspace(jsonb, bigint);
DROP FUNCTION IF EXISTS public.senior_delete_workspace();
DROP FUNCTION IF EXISTS public.senior_save_workspace(jsonb, bigint);

GRANT INSERT, UPDATE, DELETE ON TABLE public.my_senior_workspaces TO authenticated;

ALTER TABLE public.my_senior_workspaces
  DROP COLUMN IF EXISTS deleted_at,
  DROP COLUMN IF EXISTS deletion_generation;

NOTIFY pgrst, 'reload schema';
COMMIT;
