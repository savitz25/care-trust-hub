-- NOT APPLIED. Requires Founder GO.
-- Target: Senior Trust Hub production, Supabase wiuiwgbablgyssuxrjho.
-- Removes only an empty workspace table. Refuses to delete saved data.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.my_senior_workspaces IN ACCESS EXCLUSIVE MODE;
-- Make every saved row visible to the rollback check. An error restores RLS.
ALTER TABLE public.my_senior_workspaces DISABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.my_senior_workspaces) THEN
    RAISE EXCEPTION 'Workspace table contains saved data; rollback stopped';
  END IF;
END $$;
DROP TABLE public.my_senior_workspaces;
NOTIFY pgrst, 'reload schema';
COMMIT;
