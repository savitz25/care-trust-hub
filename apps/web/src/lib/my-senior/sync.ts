/**
 * Signed-in research workspace sync.
 * Guest: device localStorage only.
 * Signed-in: user-scoped local cache + optional Supabase workspace blob.
 * Cloud table may be absent — fail soft.
 */

import { cloudTableAbsent, workspaceEligibleForCloud } from "@/lib/my-senior/account-upload";
import { activeAccountPartition, isOpaqueAccountId } from "@/lib/my-senior/device-partition";
import { readAccountEpoch } from "@/lib/my-senior/plan-owner";
import {
  getMySeniorStorageUserId,
  getStateMaxUpdatedAt,
  isMySeniorStateEmpty,
  loadState,
  replaceStateFromRemote,
  wipeLocalAccountResearch,
} from "@/lib/my-senior/storage";
import { WORKSPACE_TABLE, type MySeniorState } from "@/lib/my-senior/types";
import {
  markWorkspaceDeletionSeen,
  readWorkspaceGeneration,
  workspaceDeletionSeen,
  writeWorkspaceGeneration,
} from "@/lib/my-senior/workspace-generation";
import { rowIsDeleted } from "@/lib/my-senior/workspace-tombstone";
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

function syncStillBound(userId: string, epoch: string): boolean {
  return (
    getMySeniorStorageUserId() === userId &&
    activeAccountPartition() === userId &&
    readAccountEpoch() === epoch
  );
}

export async function pullMySeniorWorkspace(userId: string): Promise<SyncPullResult> {
  if (!isOpaqueAccountId(userId)) return "skipped";
  if (getMySeniorStorageUserId() !== userId) return "skipped";
  const expectedUserId = userId;
  const epoch = readAccountEpoch();

  const supabase = createBrowserSupabaseClient();
  if (!supabase) return "skipped";

  try {
    const { data, error } = await supabase
      .from(WORKSPACE_TABLE)
      .select("payload, client_updated_at, user_id, deletion_generation, deleted_at")
      .eq("user_id", expectedUserId)
      .maybeSingle();

    if (!syncStillBound(expectedUserId, epoch)) return "skipped";

    if (error) {
      if (cloudTableAbsent(error)) return "skipped";
      return "error";
    }
    if (data?.user_id && data.user_id !== expectedUserId) return "skipped";

    const remoteGeneration =
      typeof data?.deletion_generation === "number" ? data.deletion_generation : 0;
    if (data) writeWorkspaceGeneration(expectedUserId, remoteGeneration);

    if (data && rowIsDeleted(data)) {
      wipeLocalAccountResearch(expectedUserId);
      markWorkspaceDeletionSeen(expectedUserId, remoteGeneration);
      return "empty";
    }

    const local = loadState();
    const localTs = getStateMaxUpdatedAt(local);
    const remotePayload = data ? asWorkspacePayload(data.payload) : null;
    const remoteTs = typeof data?.client_updated_at === "string" ? data.client_updated_at : "";

    if (remotePayload && remoteTs && (!localTs || remoteTs > localTs)) {
      const ok = replaceStateFromRemote(
        expectedUserId,
        { ...remotePayload, updatedAt: remotePayload.updatedAt || remoteTs },
        remoteTs,
      );
      return ok ? "applied_remote" : "error";
    }

    if (isMySeniorStateEmpty(local) && remotePayload) {
      const ok = replaceStateFromRemote(
        expectedUserId,
        { ...remotePayload, updatedAt: remotePayload.updatedAt || remoteTs },
        remoteTs || remotePayload.updatedAt,
      );
      return ok ? "applied_remote" : "error";
    }

    if (!isMySeniorStateEmpty(local) && localTs && (!remotePayload || localTs > remoteTs)) {
      if (workspaceDeletionSeen(userId)) return "kept_local";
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

const inFlightPushes = new Set<Promise<SyncPushResult>>();

export async function pushMySeniorWorkspace(
  userId: string,
  state?: MySeniorState,
  epoch: string = readAccountEpoch(),
): Promise<SyncPushResult> {
  if (!isOpaqueAccountId(userId)) return "skipped";
  if (
    pushBlockedUntilEdit ||
    deleteInProgress ||
    workspaceDeletionSeen(userId) ||
    !syncStillBound(userId, epoch)
  ) {
    return "skipped";
  }

  const payload = state ?? loadState();
  if (!workspaceEligibleForCloud(payload.owner, userId)) return "skipped";
  const expectedGeneration = readWorkspaceGeneration(userId);

  const run = (async (): Promise<SyncPushResult> => {
    try {
      const { upsertSeniorWorkspaceAction } = await import("@/actions/account");
      const result = await upsertSeniorWorkspaceAction(userId, payload, expectedGeneration);
      if (!result.ok) {
        if (result.error === "stale_after_delete" || result.error === "recreate_required") {
          return "skipped";
        }
        return "error";
      }
      writeWorkspaceGeneration(userId, result.deletionGeneration);
      return "ok";
    } catch {
      return "error";
    }
  })();
  inFlightPushes.add(run);
  try {
    return await run;
  } finally {
    inFlightPushes.delete(run);
  }
}

export async function recreateMySeniorWorkspace(userId: string): Promise<SyncPushResult> {
  if (!isOpaqueAccountId(userId)) return "skipped";
  if (!syncStillBound(userId, readAccountEpoch())) return "skipped";
  if (!workspaceDeletionSeen(userId)) return "skipped";
  const payload = loadState();
  const expectedGeneration = readWorkspaceGeneration(userId);
  try {
    const { recreateSeniorWorkspaceAction } = await import("@/actions/account");
    const result = await recreateSeniorWorkspaceAction(userId, payload, expectedGeneration);
    if (!result.ok) return "error";
    writeWorkspaceGeneration(userId, result.deletionGeneration);
    const { clearWorkspaceDeletionSeen } = await import("@/lib/my-senior/workspace-generation");
    clearWorkspaceDeletionSeen(userId);
    pushBlockedUntilEdit = false;
    return "ok";
  } catch {
    return "error";
  }
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let pushBlockedUntilEdit = false;
let deleteInProgress = false;

export function cancelMySeniorCloudPush(): void {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
}

export function blockMySeniorCloudPushUntilEdit(): void {
  cancelMySeniorCloudPush();
  pushBlockedUntilEdit = true;
}

export async function quiesceMySeniorCloudPushForDelete(): Promise<void> {
  deleteInProgress = true;
  blockMySeniorCloudPushUntilEdit();
  if (inFlightPushes.size > 0) await Promise.all([...inFlightPushes]);
}

export function finishMySeniorCloudPushDelete(): void {
  deleteInProgress = false;
  pushBlockedUntilEdit = true;
}

export async function waitForMySeniorCloudPush(): Promise<void> {
  if (inFlightPushes.size > 0) await Promise.all([...inFlightPushes]);
}

export function resetMySeniorCloudPushGate(): void {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  pushBlockedUntilEdit = false;
  deleteInProgress = false;
  inFlightPushes.clear();
}

export function scheduleMySeniorCloudPush(userId: string, state: MySeniorState): void {
  if (!userId || deleteInProgress) return;
  pushBlockedUntilEdit = false;
  const epoch = readAccountEpoch();
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    if (pushBlockedUntilEdit || deleteInProgress || !syncStillBound(userId, epoch)) return;
    void pushMySeniorWorkspace(userId, state, epoch);
  }, 800);
}
