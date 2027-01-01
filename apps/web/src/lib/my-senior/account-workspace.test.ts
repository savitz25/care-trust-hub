import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cloudTableAbsent } from "./account-upload";
import { missingPublicSupabaseEnvNames, missingSupabaseEnvNames } from "@/lib/supabase/config";
import { WORKSPACE_TABLE } from "./types";

describe("senior account workspace", () => {
  it("syncs to my_senior_workspaces and stays fail-soft when the table is missing", () => {
    expect(WORKSPACE_TABLE).toBe("my_senior_workspaces");
    expect(cloudTableAbsent({ code: "PGRST205", message: "Could not find the table" })).toBe(true);
    expect(cloudTableAbsent({ code: "42P01", message: "relation does not exist" })).toBe(true);
    const sync = readFileSync(path.join(process.cwd(), "src/lib/my-senior/sync.ts"), "utf8");
    const types = readFileSync(path.join(process.cwd(), "src/lib/my-senior/types.ts"), "utf8");
    expect(types).toContain('WORKSPACE_TABLE = "my_senior_workspaces"');
    expect(sync).toContain("WORKSPACE_TABLE");
    expect(sync).toContain("cloudTableAbsent");
    expect(sync).not.toMatch(/my_lending_workspaces|my_insurance/);
  });

  it("reports the env names required to leave guest mode", () => {
    expect(missingSupabaseEnvNames({})).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
    ]);
    expect(missingPublicSupabaseEnvNames({})).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    ]);
    expect(
      missingSupabaseEnvNames({
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
        SUPABASE_SERVICE_ROLE_KEY: "service",
      }),
    ).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
  });

  it("keeps workspace SQL drafts unapplied", () => {
    const create = readFileSync(
      path.join(process.cwd(), "../../db/drafts/create-my-senior-workspaces-NOT-APPLIED.sql"),
      "utf8",
    );
    const rollback = readFileSync(
      path.join(process.cwd(), "../../db/drafts/ROLLBACK-my-senior-workspaces-NOT-APPLIED.sql"),
      "utf8",
    );
    expect(create).toContain("NOT APPLIED");
    expect(create).toContain("public.my_senior_workspaces");
    expect(create).toContain("FORCE ROW LEVEL SECURITY");
    expect(create).toContain("Users manage own my_senior workspace");
    expect(rollback).toContain("NOT APPLIED");
    expect(rollback).toContain("DROP TABLE public.my_senior_workspaces");
    const generation = readFileSync(
      path.join(
        process.cwd(),
        "../../db/drafts/my-senior-workspace-deletion-generation-v1-NOT-APPLIED.sql",
      ),
      "utf8",
    );
    const generationRollback = readFileSync(
      path.join(
        process.cwd(),
        "../../db/drafts/ROLLBACK-my-senior-workspace-deletion-generation-v1-NOT-APPLIED.sql",
      ),
      "utf8",
    );
    expect(generation).toContain("NOT APPLIED");
    expect(generation).toContain("deletion_generation");
    expect(generation).toContain("senior_save_workspace");
    expect(generation).toContain("senior_delete_workspace");
    expect(generation).toContain("SET search_path = ''");
    expect(generation).toContain(
      "REVOKE INSERT, UPDATE, DELETE ON TABLE public.my_senior_workspaces FROM authenticated, anon",
    );
    expect(generationRollback).toContain("NOT APPLIED");
    expect(generationRollback).toContain("DROP FUNCTION IF EXISTS public.senior_save_workspace");
    expect(generationRollback).toContain(
      "GRANT INSERT, UPDATE, DELETE ON TABLE public.my_senior_workspaces TO authenticated",
    );
  });
});
