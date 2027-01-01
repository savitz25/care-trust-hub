import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("network-handoff health", () => {
  it("returns only a plain ok status", () => {
    const source = readFileSync(
      path.join(process.cwd(), "src/app/api/auth/network-handoff/health/route.ts"),
      "utf8",
    );
    expect(source).toMatch(/NextResponse\.json\(\{\s*ok\s*\}\)/);
    expect(source.includes("supabaseHost")).toBe(false);
    expect(source.includes("serviceRoleKeyLength")).toBe(false);
    expect(source.includes("tableError")).toBe(false);
    expect(source.includes("rpcError")).toBe(false);
    expect(source.includes("wiuiwgbablgyssuxrjho")).toBe(false);
    expect(source.includes("getSupabaseServiceRoleKey")).toBe(false);
  });
});
