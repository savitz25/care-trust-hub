import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveFacility, listSavedFacilities } from "@/lib/my-trusthub/saved-store";
import { handleSeniorAuthIdentity } from "./account-tab";
import { accountShortlistKey } from "./device-partition";
import { markIdentityCheckFinished } from "./plan-owner";
import { clearPendingWrites } from "./pending-writes";
import { loadState, registerMySeniorCloudPush, setMySeniorStorageIdentity } from "./storage";
import { pullMySeniorWorkspace, scheduleMySeniorCloudPush } from "./sync";
import { SHORTLIST_GUEST_KEY, accountUpdatedAtKey } from "./types";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";

const cloud = {
  payload: null as null | {
    shortlist: string[];
    workspace: { version: string; entries: unknown[] };
    owner: string;
    updatedAt: string;
  },
  clientUpdatedAt: "",
  upserts: [] as Array<{
    payload: { updatedAt?: string; shortlist?: string[] };
    client_updated_at: string;
  }>,
};

vi.mock("@/lib/supabase/client", () => ({
  createBrowserSupabaseClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: cloud.payload
              ? { payload: cloud.payload, client_updated_at: cloud.clientUpdatedAt }
              : null,
            error: null,
          }),
        }),
      }),
      upsert: async (row: {
        payload: { updatedAt?: string; shortlist?: string[] };
        client_updated_at: string;
      }) => {
        cloud.upserts.push(row);
        cloud.payload = row.payload as typeof cloud.payload;
        cloud.clientUpdatedAt = row.client_updated_at;
        return { error: null };
      },
    }),
  }),
}));

function reset() {
  localStorage.clear();
  sessionStorage.clear();
  clearPendingWrites();
  setMySeniorStorageIdentity(null);
  markIdentityCheckFinished();
  cloud.payload = null;
  cloud.clientUpdatedAt = "";
  cloud.upserts = [];
}

beforeEach(reset);
afterEach(() => {
  registerMySeniorCloudPush(null);
  vi.useRealTimers();
});

describe("account cloud sync", () => {
  it("a stale device does not overwrite a newer cloud copy", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    localStorage.setItem(accountShortlistKey(ACCOUNT_A), JSON.stringify(["155805"]));
    localStorage.setItem(accountUpdatedAtKey(ACCOUNT_A), "2026-01-01T00:00:00.000Z");
    cloud.payload = {
      shortlist: ["015009", "055223"],
      workspace: { version: "senior-family-workspace-v1", entries: [] },
      owner: ACCOUNT_A,
      updatedAt: "2026-06-01T00:00:00.000Z",
    };
    cloud.clientUpdatedAt = "2026-06-01T00:00:00.000Z";
    const result = await pullMySeniorWorkspace(ACCOUNT_A);
    expect(result).toBe("applied_remote");
    expect(listSavedFacilities()).toEqual(["015009", "055223"]);
    expect(cloud.upserts).toHaveLength(0);
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toBeNull();
  });

  it("a new empty device restores the cloud copy", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    expect(listSavedFacilities()).toEqual([]);
    cloud.payload = {
      shortlist: ["015009", "055223"],
      workspace: { version: "senior-family-workspace-v1", entries: [] },
      owner: ACCOUNT_A,
      updatedAt: "2026-06-01T00:00:00.000Z",
    };
    cloud.clientUpdatedAt = "2026-06-01T00:00:00.000Z";
    const result = await pullMySeniorWorkspace(ACCOUNT_A);
    expect(result).toBe("applied_remote");
    expect(listSavedFacilities()).toEqual(["015009", "055223"]);
    expect(loadState().updatedAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("a signed-in edit triggers a push carrying the new updatedAt", async () => {
    vi.useFakeTimers();
    handleSeniorAuthIdentity(ACCOUNT_A);
    const before = loadState().updatedAt;
    registerMySeniorCloudPush((userId, state) => {
      scheduleMySeniorCloudPush(userId, state);
    });
    saveFacility("015009");
    const after = loadState().updatedAt;
    expect(after).toBeTruthy();
    expect(after >= before).toBe(true);
    await vi.advanceTimersByTimeAsync(800);
    expect(cloud.upserts).toHaveLength(1);
    expect(cloud.upserts[0]?.client_updated_at).toBe(after);
    expect(cloud.upserts[0]?.payload.shortlist).toContain("015009");
    expect(cloud.upserts[0]?.payload.updatedAt).toBe(after);
  });
});
