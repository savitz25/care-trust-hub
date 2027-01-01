import { describe, expect, it } from "vitest";
import { isSupabaseConfigured, missingSupabaseEnvNames } from "./config";

describe("supabase config fail-soft", () => {
  it("stays unconfigured when NEXT_PUBLIC_SUPABASE_URL is missing", () => {
    expect(
      isSupabaseConfigured({
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
        SUPABASE_SERVICE_ROLE_KEY: "service",
      }),
    ).toBe(false);
    expect(
      missingSupabaseEnvNames({
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
        SUPABASE_SERVICE_ROLE_KEY: "service",
      }),
    ).toContain("NEXT_PUBLIC_SUPABASE_URL");
  });
});
