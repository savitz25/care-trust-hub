import { describe, expect, it } from "vitest";
import { resolveSiteOrigin, sanitizePostLoginPath } from "./auth-constants";
import { parseShortlist } from "./session-storage";
import { replaceStateFromRemote, setMySeniorStorageIdentity } from "./storage";
import { handleSeniorAuthIdentity } from "./account-tab";
import { markIdentityCheckFinished } from "./plan-owner";
import { listSavedFacilities } from "@/lib/my-trusthub/saved-store";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";

describe("auth path sanitizer", () => {
  it("rejects a normalized path that starts with //", () => {
    expect(sanitizePostLoginPath("/..//evil.com")).toBe("/my-senior");
    expect(sanitizePostLoginPath("/shortlist/..//evil.com")).toBe("/my-senior");
    expect(sanitizePostLoginPath("//evil.com")).toBe("/my-senior");
    expect(sanitizePostLoginPath("/my-senior")).toBe("/my-senior");
  });

  it("keeps preview auth redirects on the preview vercel.app origin", () => {
    const request = new Request("https://care-trust-preview.vercel.app/auth/callback", {
      headers: {
        host: "care-trust-preview.vercel.app",
        "x-forwarded-host": "care-trust-preview.vercel.app",
        "x-forwarded-proto": "https",
      },
    });
    expect(resolveSiteOrigin(request)).toBe("https://care-trust-preview.vercel.app");
  });
});

describe("shortlist compatibility", () => {
  it("keeps existing non-CCN shortlist entries readable", () => {
    expect(parseShortlist(JSON.stringify(["legacy-id", "015009"]))).toEqual([
      "legacy-id",
      "015009",
    ]);
  });

  it("validates shortlist entries restored from the cloud", () => {
    localStorage.clear();
    sessionStorage.clear();
    setMySeniorStorageIdentity(null);
    markIdentityCheckFinished();
    handleSeniorAuthIdentity(ACCOUNT_A);
    expect(
      replaceStateFromRemote(ACCOUNT_A, {
        version: 1,
        shortlist: ["015009", 12, "", "055223"] as unknown as string[],
        workspace: { version: "senior-family-workspace-v1", entries: [] },
        owner: ACCOUNT_A,
        updatedAt: "2026-06-01T00:00:00.000Z",
      }),
    ).toBe(true);
    expect(listSavedFacilities()).toEqual(["015009", "055223"]);
  });
});
