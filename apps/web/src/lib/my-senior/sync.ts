/**
 * Signed-in research workspace sync.
 * Guest: device localStorage only.
 * Signed-in: user-scoped local cache + optional Supabase workspace blob.
 * Cloud table may be absent — fail soft.
 */

import { cloudTableAbsent, workspaceEligibleForCloud } from "@/lib/my-senior/account-upload";
import { isOpaqueAccountId } from "@/lib/my-senior/device-partition";
import {
  getMySeniorStorageUserId,
  getStateMaxUpdatedAt,
  isMySeniorStateEmpty,
  loadState,
  replaceStateFromRemote,
} from "@/lib/my-senior/storage";
import { WORKSPACE_TABLE, type MySeniorState } from "@/lib/my-senior/types";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

export type SyncPullResult =
  | "applied_remote"
  | "kept_local"
  | "pushed_local"
  | "empty"
  | "skipped"
  | "error";

export type SyncPushResult = "ok" | "skipped" | "error";

function asWorkspacePayload(raw: unknown): MySeniorState | null {
  if (!raw || typeof raw !== "object") return null;
  const state = raw as MySeniorState;
  if (!Array.isArray(state.shortlist) || !state.workspace) return null;
  return state;
}

export async function pullMySeniorWorkspace(userId: string): Promise<SyncPullResult> {
  if (!isOpaqueAccountId(userId)) return "skipped";
  if (getMySeniorStorageUserId() !== userId) return "skipped";

  const supabase = createBrowserSupabaseClient();
  if (!supabase) return "skipped";

  try {
    const { data, error } = await supabase
      .from(WORKSPACE_TABLE)
      .select("payload, client_updated_at")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      if (cloudTableAbsent(error)) return "skipped";
      return "error";
    }

    const local = loadState();
    const localTs = getStateMaxUpdatedAt(local);
    const remotePayload = data ? asWorkspacePayload(data.payload) : null;
    const remoteTs = typeof data?.client_updated_at === "string" ? data.client_updated_at : "";

    if (remotePayload && remoteTs && (!localTs || remoteTs > localTs)) {
      const ok = replaceStateFromRemote(
        { ...remotePayload, updatedAt: remotePayload.updatedAt || remoteTs },
        remoteTs,
      );
      return ok ? "applied_remote" : "error";
    }

    if (isMySeniorStateEmpty(local) && remotePayload) {
      const ok = replaceStateFromRemote(
        { ...remotePayload, updatedAt: remotePayload.updatedAt || remoteTs },
        remoteTs || remotePayload.updatedAt,
      );
      return ok ? "applied_remote" : "error";
    }

    if (!isMySeniorStateEmpty(local) && localTs && (!remotePayload || localTs > remoteTs)) {
      if (!workspaceEligibleForCloud(local.owner, userId)) return "kept_local";
      const push = await pushMySeniorWorkspace(userId, local);
      return push === "ok" ? "pushed_local" : push === "skipped" ? "kept_local" : "error";
    }

    if (isMySeniorStateEmpty(local) && !remotePayload) return "empty";
    return "kept_local";
  } catch {
    return "error";
  }
}

export async function pushMySeniorWorkspace(
  userId: string,
  state?: MySeniorState,
): Promise<SyncPushResult> {
  if (!isOpaqueAccountId(userId)) return "skipped";
  if (getMySeniorStorageUserId() && getMySeniorStorageUserId() !== userId) {
    return "skipped";
  }

  const supabase = createBrowserSupabaseClient();
  if (!supabase) return "skipped";

  const payload = state ?? loadState();
  if (!workspaceEligibleForCloud(payload.owner, userId)) return "skipped";
  const clientUpdatedAt = getStateMaxUpdatedAt(payload) || new Date().toISOString();

  try {
    const { error } = await supabase.from(WORKSPACE_TABLE).upsert(
      {
        user_id: userId,
        payload,
        client_updated_at: clientUpdatedAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );

    if (error) {
      if (cloudTableAbsent(error)) return "skipped";
      return "error";
    }
    return "ok";
  } catch {
    return "error";
  }
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleMySeniorCloudPush(userId: string, state: MySeniorState): void {
  if (!userId) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushMySeniorWorkspace(userId, state);
  }, 800);
}
