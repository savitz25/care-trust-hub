import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveFacility, listSavedFacilities } from "@/lib/my-trusthub/saved-store";
import { handleSeniorAuthIdentity } from "./account-tab";
import { accountShortlistKey } from "./device-partition";
import { markIdentityCheckFinished } from "./plan-owner";
import { clearPendingWrites } from "./pending-writes";
import {
  loadState,
  registerMySeniorCloudPush,
  replaceStateFromRemote,
  setMySeniorStorageIdentity,
} from "./storage";
import {
  blockMySeniorCloudPushUntilEdit,
  finishMySeniorCloudPushDelete,
  pullMySeniorWorkspace,
  pushMySeniorWorkspace,
  quiesceMySeniorCloudPushForDelete,
  recreateMySeniorWorkspace,
  resetMySeniorCloudPushGate,
  scheduleMySeniorCloudPush,
} from "./sync";
import { makeWorkspaceTombstone } from "./workspace-tombstone";
import { markWorkspaceDeletionSeen, workspaceDeletionSeen } from "./workspace-generation";
import { bumpAccountEpoch } from "./plan-owner";
import { clearAccountPartition } from "./device-partition";
import { SHORTLIST_GUEST_KEY, accountUpdatedAtKey } from "./types";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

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
  hold: null as null | (() => void),
  holdUpsert: null as null | Promise<void>,
  releaseUpsert: null as null | (() => void),
  upsertStarted: false,
  generation: 0,
  deletedAt: null as string | null,
};

vi.mock("@/actions/account", () => ({
  upsertSeniorWorkspaceAction: async (
    _userId: string,
    payload: { shortlist?: string[]; updatedAt?: string },
    expectedGeneration: number,
  ) => {
    cloud.upsertStarted = true;
    if (cloud.holdUpsert) await cloud.holdUpsert;
    if (cloud.deletedAt || expectedGeneration !== cloud.generation) {
      return { ok: false, error: cloud.deletedAt ? "recreate_required" : "stale_after_delete" };
    }
    cloud.upserts.push({ payload, client_updated_at: payload.updatedAt ?? "" });
    cloud.payload = payload as typeof cloud.payload;
    cloud.clientUpdatedAt = payload.updatedAt ?? "";
    return { ok: true, deletionGeneration: cloud.generation };
  },
  recreateSeniorWorkspaceAction: async (
    _userId: string,
    payload: { shortlist?: string[]; updatedAt?: string },
    expectedGeneration: number,
  ) => {
    if (!cloud.deletedAt || expectedGeneration !== cloud.generation) {
      return { ok: false, error: "stale_after_delete" };
    }
    cloud.deletedAt = null;
    cloud.upserts.push({ payload, client_updated_at: payload.updatedAt ?? "" });
    cloud.payload = payload as typeof cloud.payload;
    return { ok: true, deletionGeneration: cloud.generation };
  },
}));

vi.mock("@/lib/supabase/client", () => ({
  createBrowserSupabaseClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (cloud.hold) {
              await new Promise<void>((resolve) => {
                const release = cloud.hold;
                cloud.hold = () => {
                  release?.();
                  resolve();
                };
              });
            }
            return {
              data: cloud.payload
                ? {
                    payload: cloud.payload,
                    client_updated_at: cloud.clientUpdatedAt,
                    user_id: cloud.payload.owner,
                    deletion_generation: cloud.generation,
                    deleted_at: cloud.deletedAt,
                  }
                : null,
              error: null,
            };
          },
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
  resetMySeniorCloudPushGate();
  cloud.payload = null;
  cloud.clientUpdatedAt = "";
  cloud.upserts = [];
  cloud.hold = null;
  cloud.holdUpsert = null;
  cloud.releaseUpsert = null;
  cloud.upsertStarted = false;
  cloud.generation = 0;
  cloud.deletedAt = null;
}

beforeEach(reset);
afterEach(() => {
  registerMySeniorCloudPush(null);
  vi.useRealTimers();
});

describe("account cloud sync", () => {
  it("a newer cloud copy wins over an older local copy", async () => {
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

  it("a newer local copy uploads over an older cloud copy", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    localStorage.setItem(accountShortlistKey(ACCOUNT_A), JSON.stringify(["155805"]));
    localStorage.setItem(accountUpdatedAtKey(ACCOUNT_A), "2026-06-01T00:00:00.000Z");
    cloud.payload = {
      shortlist: ["015009"],
      workspace: { version: "senior-family-workspace-v1", entries: [] },
      owner: ACCOUNT_A,
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    cloud.clientUpdatedAt = "2026-01-01T00:00:00.000Z";
    const result = await pullMySeniorWorkspace(ACCOUNT_A);
    expect(result).toBe("pushed_local");
    expect(listSavedFacilities()).toEqual(["155805"]);
    expect(cloud.upserts).toHaveLength(1);
    expect(cloud.upserts[0]?.payload.shortlist).toEqual(["155805"]);
    expect(cloud.payload?.shortlist).toEqual(["155805"]);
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

  it("an in-flight pull for A is discarded after a switch to B", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    handleSeniorAuthIdentity(ACCOUNT_B);
    saveFacility("055223");
    const before = localStorage.getItem(accountShortlistKey(ACCOUNT_B));
    handleSeniorAuthIdentity(ACCOUNT_A);
    cloud.payload = {
      shortlist: ["015009"],
      workspace: { version: "senior-family-workspace-v1", entries: [] },
      owner: ACCOUNT_A,
      updatedAt: "2026-06-01T00:00:00.000Z",
    };
    cloud.clientUpdatedAt = "2026-06-01T00:00:00.000Z";
    cloud.hold = () => {};
    const pull = pullMySeniorWorkspace(ACCOUNT_A);
    await Promise.resolve();
    handleSeniorAuthIdentity(ACCOUNT_B);
    cloud.hold?.();
    const result = await pull;
    expect(result).toBe("skipped");
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_B))).toBe(before);
    expect(listSavedFacilities()).toEqual(["055223"]);
    expect(listSavedFacilities()).not.toContain("015009");
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A)) ?? "").not.toContain("055223");
  });

  it("a payload owned by another user is rejected", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("055223");
    expect(
      replaceStateFromRemote(ACCOUNT_A, {
        version: 1,
        shortlist: ["015009"],
        workspace: { version: "senior-family-workspace-v1", entries: [] },
        owner: ACCOUNT_B,
        updatedAt: "2026-06-01T00:00:00.000Z",
      }),
    ).toBe(false);
    expect(listSavedFacilities()).toEqual(["055223"]);
  });

  it("a push scheduled for A is dropped after a switch to B", async () => {
    vi.useFakeTimers();
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    scheduleMySeniorCloudPush(ACCOUNT_A, loadState());
    handleSeniorAuthIdentity(ACCOUNT_B);
    saveFacility("055223");
    await vi.advanceTimersByTimeAsync(800);
    expect(cloud.upserts).toHaveLength(0);
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_B))).toContain("055223");
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_B)) ?? "").not.toContain("015009");
  });

  it("a delete drops the pending push and leaves the cloud row deleted", async () => {
    vi.useFakeTimers();
    handleSeniorAuthIdentity(ACCOUNT_A);
    registerMySeniorCloudPush((userId, state) => {
      scheduleMySeniorCloudPush(userId, state);
    });
    saveFacility("015009");
    expect(cloud.upserts).toHaveLength(0);
    cloud.payload = null;
    cloud.clientUpdatedAt = "";
    blockMySeniorCloudPushUntilEdit();
    clearAccountPartition(localStorage, ACCOUNT_A);
    bumpAccountEpoch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(cloud.upserts).toHaveLength(0);
    expect(cloud.payload).toBeNull();
  });

  it("recreation after delete requires an explicit action", async () => {
    vi.useFakeTimers();
    handleSeniorAuthIdentity(ACCOUNT_A);
    registerMySeniorCloudPush((userId, state) => {
      scheduleMySeniorCloudPush(userId, state);
    });
    saveFacility("015009");
    cloud.generation = 1;
    cloud.deletedAt = "2026-06-01T00:00:01.000Z";
    cloud.payload = makeWorkspaceTombstone(
      ACCOUNT_A,
      cloud.deletedAt,
    ) as unknown as typeof cloud.payload;
    markWorkspaceDeletionSeen(ACCOUNT_A, 1);
    blockMySeniorCloudPushUntilEdit();
    clearAccountPartition(localStorage, ACCOUNT_A);
    bumpAccountEpoch();
    saveFacility("055223");
    await vi.advanceTimersByTimeAsync(800);
    expect(cloud.upserts).toHaveLength(0);
    expect(workspaceDeletionSeen(ACCOUNT_A)).toBe(true);
    expect(await recreateMySeniorWorkspace(ACCOUNT_A)).toBe("ok");
    expect(workspaceDeletionSeen(ACCOUNT_A)).toBe(false);
    saveFacility("015009");
    await vi.advanceTimersByTimeAsync(800);
    expect(cloud.upserts.length).toBeGreaterThan(0);
    expect(cloud.deletedAt).toBeNull();
  });

  it("a timer push racing delete does not recreate the cloud row", async () => {
    vi.useFakeTimers();
    handleSeniorAuthIdentity(ACCOUNT_A);
    registerMySeniorCloudPush((userId, state) => {
      scheduleMySeniorCloudPush(userId, state);
    });
    saveFacility("015009");
    const stale = loadState();
    bumpAccountEpoch();
    const quiesce = quiesceMySeniorCloudPushForDelete();
    await vi.advanceTimersByTimeAsync(1000);
    await quiesce;
    const tombstone = makeWorkspaceTombstone(ACCOUNT_A, "2026-06-01T00:00:01.000Z");
    cloud.payload = tombstone as unknown as typeof cloud.payload;
    cloud.clientUpdatedAt = tombstone.deletedAt;
    cloud.generation = 1;
    cloud.deletedAt = tombstone.deletedAt;
    finishMySeniorCloudPushDelete();
    const stalePush = await pushMySeniorWorkspace(ACCOUNT_A, stale);
    expect(stalePush).toBe("skipped");
    expect(cloud.upserts).toHaveLength(0);
    expect((cloud.payload as { deleted?: boolean } | null)?.deleted).toBe(true);
  });

  it("an in-flight push during delete is awaited and then tombstoned", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    const state = loadState();
    cloud.holdUpsert = new Promise<void>((resolve) => {
      cloud.releaseUpsert = resolve;
    });
    const push = pushMySeniorWorkspace(ACCOUNT_A, state);
    await vi.waitFor(() => {
      expect(cloud.upsertStarted).toBe(true);
    });
    bumpAccountEpoch();
    const quiesce = quiesceMySeniorCloudPushForDelete();
    cloud.releaseUpsert?.();
    await push;
    await quiesce;
    expect(cloud.upserts).toHaveLength(1);
    const tombstone = makeWorkspaceTombstone(ACCOUNT_A, "2026-06-01T00:00:01.000Z");
    cloud.payload = tombstone as unknown as typeof cloud.payload;
    cloud.clientUpdatedAt = tombstone.deletedAt;
    cloud.generation = 1;
    cloud.deletedAt = tombstone.deletedAt;
    finishMySeniorCloudPushDelete();
    expect((cloud.payload as { deleted?: boolean }).deleted).toBe(true);
    expect(cloud.upserts).toHaveLength(1);
  });

  it("a partial Gate 3 deletion keeps the tombstone and blocks pushes until a later edit", async () => {
    vi.useFakeTimers();
    handleSeniorAuthIdentity(ACCOUNT_A);
    registerMySeniorCloudPush((userId, state) => {
      scheduleMySeniorCloudPush(userId, state);
    });
    saveFacility("015009");
    const stale = { ...loadState(), updatedAt: "2026-06-01T00:00:00.000Z" };
    bumpAccountEpoch();
    const quiesce = quiesceMySeniorCloudPushForDelete();
    await vi.advanceTimersByTimeAsync(1000);
    await quiesce;
    const tombstone = makeWorkspaceTombstone(ACCOUNT_A, "2026-06-01T00:00:01.000Z");
    cloud.payload = tombstone as unknown as typeof cloud.payload;
    cloud.clientUpdatedAt = tombstone.deletedAt;
    // Identity tombstone succeeded, then auth-user delete failed. The workspace
    // row still holds the payload tombstone, so a stale upsert cannot recreate
    // the deleted research.
    finishMySeniorCloudPushDelete();
    const queued = await pushMySeniorWorkspace(ACCOUNT_A, stale);
    expect(queued).toBe("skipped");
    expect(cloud.upserts).toHaveLength(0);
    expect((cloud.payload as { deleted?: boolean }).deleted).toBe(true);
    expect((cloud.payload as { shortlist?: string[] }).shortlist ?? []).not.toContain("015009");
    // Another tab does not share this tab's push gate. The tombstone still
    // rejects a stale upsert whose client_updated_at is not newer.
    resetMySeniorCloudPushGate();
    const otherTab = await pushMySeniorWorkspace(ACCOUNT_A, stale);
    expect(otherTab).toBe("skipped");
    expect(cloud.upserts).toHaveLength(0);
    expect((cloud.payload as { deleted?: boolean }).deleted).toBe(true);
    saveFacility("055223");
    await vi.advanceTimersByTimeAsync(800);
    expect(cloud.upserts).toHaveLength(1);
    expect(cloud.upserts[0]?.payload.shortlist).toContain("055223");
  });

  it("the server guard rejects a post-delete upsert from another tab", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    const stale = { ...loadState(), updatedAt: "2026-06-01T00:00:00.000Z" };
    const tombstone = makeWorkspaceTombstone(ACCOUNT_A, "2026-06-01T00:00:01.000Z");
    cloud.payload = tombstone as unknown as typeof cloud.payload;
    cloud.clientUpdatedAt = tombstone.deletedAt;
    cloud.generation = 1;
    cloud.deletedAt = tombstone.deletedAt;
    const result = await pushMySeniorWorkspace(ACCOUNT_A, stale);
    expect(result).toBe("skipped");
    expect(cloud.upserts).toHaveLength(0);
    expect((cloud.payload as { deleted?: boolean }).deleted).toBe(true);
    expect((cloud.payload as { shortlist?: string[] }).shortlist ?? []).not.toContain("015009");
  });

  it("a pulled tombstone wipes local data", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    expect(listSavedFacilities()).toEqual(["015009"]);
    const tombstone = makeWorkspaceTombstone(ACCOUNT_A, "2026-06-01T00:00:01.000Z");
    cloud.payload = tombstone as unknown as typeof cloud.payload;
    cloud.clientUpdatedAt = tombstone.deletedAt;
    cloud.generation = 1;
    cloud.deletedAt = tombstone.deletedAt;
    const result = await pullMySeniorWorkspace(ACCOUNT_A);
    expect(result).toBe("empty");
    expect(listSavedFacilities()).toEqual([]);
    expect(workspaceDeletionSeen(ACCOUNT_A)).toBe(true);
    expect(cloud.upserts).toHaveLength(0);
  });

  it("concurrent in-flight pushes are all awaited before delete", async () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    const state = loadState();
    let releaseFirst: (() => void) | undefined;
    let releaseSecond: (() => void) | undefined;
    const firstHold = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const secondHold = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    cloud.holdUpsert = firstHold;
    const first = pushMySeniorWorkspace(ACCOUNT_A, state);
    await vi.waitFor(() => {
      expect(cloud.upsertStarted).toBe(true);
    });
    cloud.upsertStarted = false;
    cloud.holdUpsert = secondHold;
    const second = pushMySeniorWorkspace(ACCOUNT_A, { ...state, shortlist: ["015009", "055223"] });
    await vi.waitFor(() => {
      expect(cloud.upsertStarted).toBe(true);
    });
    const quiesce = quiesceMySeniorCloudPushForDelete();
    let quiesced = false;
    void quiesce.then(() => {
      quiesced = true;
    });
    releaseFirst?.();
    await first;
    expect(quiesced).toBe(false);
    releaseSecond?.();
    await second;
    await quiesce;
    expect(quiesced).toBe(true);
    expect(cloud.upserts).toHaveLength(2);
    finishMySeniorCloudPushDelete();
  });
});
