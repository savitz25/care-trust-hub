import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyFamilyWorkspace } from "@care/domain";
import {
  deleteSeniorAccountAction,
  recreateSeniorWorkspaceAction,
  upsertSeniorWorkspaceAction,
} from "@/actions/account";
import { handleSeniorAuthIdentity } from "./account-tab";
import { markIdentityCheckFinished } from "./plan-owner";
import { clearPendingWrites } from "./pending-writes";
import { setMySeniorStorageIdentity } from "./storage";
import { resetMySeniorCloudPushGate } from "./sync";
import type { MySeniorState } from "./types";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";

type Row = {
  user_id: string;
  payload: unknown;
  deletion_generation: number;
  deleted_at: string | null;
};

const db = {
  row: null as Row | null,
  holdWrite: null as null | Promise<void>,
};

const adminState = {
  createFails: false,
  getUserFails: false,
  gate3Fails: false,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (adminState.createFails) throw new Error("admin missing");
    return {
      auth: {
        admin: {
          getUserById: async () =>
            adminState.getUserFails
              ? { data: { user: null }, error: { message: "admin_unreadable" } }
              : { data: { user: { id: ACCOUNT_A } }, error: null },
        },
      },
    };
  },
}));

vi.mock("@/lib/my-senior/linking/linked-account-deletion", () => ({
  deleteLinkedConsumerAccount: async () => {
    if (adminState.gate3Fails) throw new Error("delete_user_failed");
    return { deleted: true, tombstoned: true };
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClientIfConfigured: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: ACCOUNT_A } } }),
      signOut: async () => ({ error: null }),
    },
    rpc: async (name: string, args?: { p_payload?: unknown; p_expected_generation?: number }) => {
      if (db.holdWrite && name === "senior_save_workspace") await db.holdWrite;
      if (name === "senior_delete_workspace") {
        const generation = (db.row?.deletion_generation ?? 0) + 1;
        const deletedAt = "2026-06-01T00:00:01.000Z";
        db.row = {
          user_id: ACCOUNT_A,
          payload: {},
          deletion_generation: generation,
          deleted_at: deletedAt,
        };
        return {
          data: { accepted: true, deletion_generation: generation, deleted_at: deletedAt },
          error: null,
        };
      }
      if (name === "senior_save_workspace") {
        const expected = args?.p_expected_generation ?? 0;
        if (!db.row) {
          if (expected !== 0) {
            return {
              data: { accepted: false, deletion_generation: 0, deleted_at: null },
              error: null,
            };
          }
          db.row = {
            user_id: ACCOUNT_A,
            payload: args?.p_payload,
            deletion_generation: 0,
            deleted_at: null,
          };
          return {
            data: { accepted: true, deletion_generation: 0, deleted_at: null },
            error: null,
          };
        }
        if (db.row.deleted_at || db.row.deletion_generation !== expected) {
          return {
            data: {
              accepted: false,
              deletion_generation: db.row.deletion_generation,
              deleted_at: db.row.deleted_at,
            },
            error: null,
          };
        }
        db.row = { ...db.row, payload: args?.p_payload };
        return {
          data: {
            accepted: true,
            deletion_generation: db.row.deletion_generation,
            deleted_at: null,
          },
          error: null,
        };
      }
      if (name === "senior_recreate_workspace") {
        const expected = args?.p_expected_generation ?? -1;
        if (!db.row?.deleted_at || db.row.deletion_generation !== expected) {
          return {
            data: {
              accepted: false,
              deletion_generation: db.row?.deletion_generation ?? 0,
              deleted_at: db.row?.deleted_at ?? null,
            },
            error: null,
          };
        }
        db.row = { ...db.row, payload: args?.p_payload, deleted_at: null };
        return {
          data: {
            accepted: true,
            deletion_generation: db.row.deletion_generation,
            deleted_at: null,
          },
          error: null,
        };
      }
      return { data: null, error: { message: "unknown rpc" } };
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: db.row, error: null }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/my-senior/account-plan-release.server", () => ({
  markAccountPlanRelease: async () => undefined,
}));

function state(shortlist: string[]): MySeniorState {
  return {
    version: 1,
    shortlist,
    workspace: emptyFamilyWorkspace(),
    owner: ACCOUNT_A,
    updatedAt: "2026-06-01T00:00:00.000Z",
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearPendingWrites();
  setMySeniorStorageIdentity(null);
  markIdentityCheckFinished();
  resetMySeniorCloudPushGate();
  db.row = null;
  db.holdWrite = null;
  adminState.createFails = false;
  adminState.getUserFails = false;
  adminState.gate3Fails = false;
  handleSeniorAuthIdentity(ACCOUNT_A);
});

describe("real workspace delete action", () => {
  it("rejects a stale write after the real delete action", async () => {
    expect((await upsertSeniorWorkspaceAction(ACCOUNT_A, state(["015009"]), 0)).ok).toBe(true);
    const deleted = await deleteSeniorAccountAction(ACCOUNT_A);
    expect(deleted.ok).toBe(true);
    const stale = await upsertSeniorWorkspaceAction(ACCOUNT_A, state(["015009"]), 0);
    expect(stale).toEqual({ ok: false, error: "recreate_required" });
    expect(db.row?.deleted_at).toBeTruthy();
    expect(db.row?.payload).toEqual({});
  });

  it("a direct authenticated table write is denied", async () => {
    const { readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const sql = readFileSync(
      path.join(
        process.cwd(),
        "../../db/drafts/my-senior-workspace-deletion-generation-v1-NOT-APPLIED.sql",
      ),
      "utf8",
    );
    expect(sql).toContain(
      "REVOKE INSERT, UPDATE, DELETE ON TABLE public.my_senior_workspaces FROM authenticated, anon",
    );
    expect(sql).not.toMatch(
      /GRANT INSERT, UPDATE, DELETE ON TABLE public\.my_senior_workspaces TO authenticated/,
    );
    const action = readFileSync(path.join(process.cwd(), "src/actions/account.ts"), "utf8");
    expect(action).toContain('rpc("senior_save_workspace"');
    expect(action).toContain('rpc("senior_delete_workspace"');
    expect(action.indexOf("createAdminClient")).toBeLessThan(
      action.indexOf('rpc("senior_delete_workspace"'),
    );
    expect(action).not.toMatch(
      /from\(WORKSPACE_TABLE\)[\s\S]{0,80}\.(insert|upsert|update|delete)\(/,
    );
  });

  it("an unavailable admin client leaves the workspace row untouched", async () => {
    expect((await upsertSeniorWorkspaceAction(ACCOUNT_A, state(["015009"]), 0)).ok).toBe(true);
    const before = structuredClone(db.row);
    adminState.createFails = true;
    const deleted = await deleteSeniorAccountAction(ACCOUNT_A);
    expect(deleted).toEqual({ ok: false, error: "delete_failed" });
    expect(db.row).toEqual(before);
    expect(db.row?.deleted_at).toBeNull();
    expect((db.row?.payload as { shortlist?: string[] }).shortlist).toEqual(["015009"]);
  });

  it("a partial Gate 3 delete action keeps the generation tombstone and rejects a later save", async () => {
    expect((await upsertSeniorWorkspaceAction(ACCOUNT_A, state(["015009"]), 0)).ok).toBe(true);
    adminState.gate3Fails = true;
    const deleted = await deleteSeniorAccountAction(ACCOUNT_A);
    expect(deleted).toEqual({ ok: false, error: "delete_partial" });
    expect(db.row?.deleted_at).toBeTruthy();
    expect(db.row?.deletion_generation).toBe(1);
    expect(db.row?.payload).toEqual({});
    const stale = await upsertSeniorWorkspaceAction(ACCOUNT_A, state(["015009"]), 0);
    expect(stale.ok).toBe(false);
    expect(db.row?.payload).toEqual({});
    expect((db.row?.payload as { shortlist?: string[] }).shortlist ?? []).not.toContain("015009");
  });

  it("a concurrent in-flight save loses to the delete marker", async () => {
    let release: (() => void) | undefined;
    db.holdWrite = new Promise<void>((resolve) => {
      release = resolve;
    });
    const save = upsertSeniorWorkspaceAction(ACCOUNT_A, state(["015009"]), 0);
    await vi.waitFor(() => {
      expect(db.holdWrite).not.toBeNull();
    });
    await deleteSeniorAccountAction(ACCOUNT_A);
    release?.();
    const saved = await save;
    expect(saved.ok).toBe(false);
    expect(db.row?.deleted_at).toBeTruthy();
    expect(db.row?.payload).toEqual({});
  });

  it("recreation after the real delete action is explicit", async () => {
    await upsertSeniorWorkspaceAction(ACCOUNT_A, state(["015009"]), 0);
    await deleteSeniorAccountAction(ACCOUNT_A);
    const generation = db.row?.deletion_generation ?? 0;
    const implicit = await upsertSeniorWorkspaceAction(ACCOUNT_A, state(["055223"]), generation);
    expect(implicit.ok).toBe(false);
    const explicit = await recreateSeniorWorkspaceAction(ACCOUNT_A, state(["055223"]), generation);
    expect(explicit.ok).toBe(true);
    expect((db.row?.payload as { shortlist?: string[] }).shortlist).toEqual(["055223"]);
    expect(db.row?.deleted_at).toBeNull();
  });

  it("a thrown delete still finishes the push gate", async () => {
    const { runSeniorAccountDelete } = await import("./account-delete-flow");
    await expect(
      runSeniorAccountDelete(async () => {
        throw new Error("network");
      }),
    ).rejects.toThrow("network");
    const { pushMySeniorWorkspace, scheduleMySeniorCloudPush } = await import("./sync");
    handleSeniorAuthIdentity(ACCOUNT_A);
    expect(await pushMySeniorWorkspace(ACCOUNT_A, state(["015009"]))).toBe("skipped");
    scheduleMySeniorCloudPush(ACCOUNT_A, state(["015009"]));
    const result = await pushMySeniorWorkspace(ACCOUNT_A, state(["015009"]));
    expect(result).toBe("ok");
  });
});
