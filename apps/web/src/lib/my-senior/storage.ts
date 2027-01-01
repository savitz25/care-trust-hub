/**
 * Guest-first My Senior persistence (localStorage).
 * Guest keys: care-public-shortlist-v1, sth-family-workspace-v1
 * Signed-in keys: those bases plus :user:{userId}
 * SSR-safe: empty on server. Quota errors fail soft.
 */

import {
  emptyFamilyWorkspace,
  FAMILY_WORKSPACE_MAX_FACILITIES,
  type FamilyWorkspaceEntry,
  type FamilyWorkspaceState,
} from "@care/domain";
import { workspaceEligibleForCloud } from "@/lib/my-senior/account-upload";
import { pushAccountOverflow } from "@/lib/my-senior/account-overflow";
import {
  accountShortlistKey,
  accountStorageKey,
  accountWorkspaceKey,
  activeAccountPartition,
  isOpaqueAccountId,
  rememberAccountPartition,
} from "@/lib/my-senior/device-partition";
import { planGuestClaim } from "@/lib/my-senior/guest-claim";
import {
  durableImportAttemptId,
  importAttemptCompleted,
  markImportAttemptCompleted,
  workspaceFingerprint,
} from "@/lib/my-senior/guest-import-plan";
import { normalizePlanOwner, staleAccountWrite } from "@/lib/my-senior/plan-owner";
import {
  isGuestStateEmpty,
  parseShortlist,
  readAccountState,
  readGuestState,
  readPersistedGuestState,
  removeGuestResearch,
  writeAccountState,
  writeAccountUpdatedAt,
  writeGuestShortlist,
  writeGuestWorkspace,
} from "@/lib/my-senior/session-storage";
import { takePendingWrites, type WorkspaceField } from "@/lib/my-senior/pending-writes";
import { accountUpdatedAtKey, nowIso, SAVED_MAX, type MySeniorState } from "@/lib/my-senior/types";
import { parseFamilyWorkspace } from "@care/domain";

export const MY_SENIOR_CHANGE_EVENT = "sth-my-senior-store";

function emptyState(): MySeniorState {
  return {
    version: 1,
    shortlist: [],
    workspace: emptyFamilyWorkspace(),
    updatedAt: nowIso(),
  };
}

let activeUserId: string | null = null;

let cloudPushHandler: ((userId: string, state: MySeniorState) => void) | null = null;

export function registerMySeniorCloudPush(
  handler: ((userId: string, state: MySeniorState) => void) | null,
): void {
  cloudPushHandler = handler;
}

export function getMySeniorStorageUserId(): string | null {
  return activeUserId;
}

export function getMySeniorStorageMode(): "guest" | "signed_in" {
  return activeUserId ? "signed_in" : "guest";
}

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function dispatchChange(): void {
  if (!isBrowser()) return;
  window.dispatchEvent(new Event(MY_SENIOR_CHANGE_EVENT));
  window.dispatchEvent(new Event("care-public-shortlist-change"));
  window.dispatchEvent(new Event("sth-family-workspace"));
}

export function isMySeniorStateEmpty(state: MySeniorState): boolean {
  return isGuestStateEmpty(state);
}

export function getStateMaxUpdatedAt(state: MySeniorState): string {
  return state.updatedAt || "";
}

function persistAccountBlob(accountId: string, state: MySeniorState): boolean {
  if (!isBrowser()) return false;
  try {
    const owned = {
      ...state,
      owner: accountId,
      shortlist: parseShortlist(JSON.stringify(state.shortlist ?? [])),
      workspace: parseFamilyWorkspace(
        typeof state.workspace === "string"
          ? state.workspace
          : JSON.stringify(state.workspace ?? emptyFamilyWorkspace()),
      ),
      updatedAt: state.updatedAt || nowIso(),
    };
    if (!writeAccountState(accountId, owned)) return false;
    localStorage.setItem(accountStorageKey(accountId), JSON.stringify(owned));
    return true;
  } catch {
    return false;
  }
}

export function flushPendingAccountWrites(accountId: string | null): void {
  const pending = takePendingWrites();
  if (!pending.shortlist && !pending.workspace) return;
  if (accountId) {
    const current = readAccountState(accountId);
    const shortlist = pending.shortlist
      ? [...new Set([...current.shortlist, ...pending.shortlist])].slice(0, SAVED_MAX)
      : current.shortlist;
    const workspace = pending.workspace
      ? {
          version: current.workspace.version,
          entries: [
            ...pending.workspace.entries,
            ...current.workspace.entries.filter(
              (entry) =>
                !pending.workspace!.entries.some(
                  (pendingEntry) =>
                    pendingEntry.kind === entry.kind && pendingEntry.id === entry.id,
                ),
            ),
          ].slice(0, FAMILY_WORKSPACE_MAX_FACILITIES),
        }
      : current.workspace;
    persistAccountBlob(accountId, {
      version: 1,
      shortlist,
      workspace,
      owner: accountId,
      updatedAt: nowIso(),
    });
    return;
  }
  const guest = readPersistedGuestState();
  if (pending.shortlist) {
    const merged = [...guest.shortlist];
    for (const item of pending.shortlist) {
      if (!merged.includes(item) && merged.length < SAVED_MAX) merged.push(item);
    }
    writeGuestShortlist(merged);
  }
  if (pending.workspace) {
    writeGuestWorkspace(
      mergeGuestWorkspace(guest.workspace, pending.workspace, pending.workspaceTouches),
    );
  }
}

function mergeGuestWorkspace(
  existing: FamilyWorkspaceState,
  pending: FamilyWorkspaceState,
  touches: Map<string, Set<WorkspaceField>>,
): FamilyWorkspaceState {
  const entries: FamilyWorkspaceEntry[] = existing.entries.map((entry) => ({ ...entry }));
  for (const pendingEntry of pending.entries) {
    const index = entries.findIndex(
      (entry) => entry.kind === pendingEntry.kind && entry.id === pendingEntry.id,
    );
    if (index < 0) {
      if (entries.length < FAMILY_WORKSPACE_MAX_FACILITIES) entries.push(pendingEntry);
      continue;
    }
    const touched =
      touches.get(`${pendingEntry.kind}:${pendingEntry.id}`) ?? new Set<WorkspaceField>();
    const current = entries[index];
    entries[index] = {
      ...current,
      researchStage: touched.has("researchStage")
        ? pendingEntry.researchStage
        : current.researchStage,
      notes: touched.has("notes") ? pendingEntry.notes : current.notes,
      visitNotes: touched.has("visitNotes") ? pendingEntry.visitNotes : current.visitNotes,
      quotedAmount: touched.has("quotedAmount") ? pendingEntry.quotedAmount : current.quotedAmount,
      quotedCadence: touched.has("quotedCadence")
        ? pendingEntry.quotedCadence
        : current.quotedCadence,
    };
  }
  return { version: existing.version, entries };
}

/**
 * Claim a guest-labelled workspace into this account.
 * The account copy is written first. The guest key is removed only after that write succeeds.
 * An unlabelled blob stays on the guest key and is not copied.
 */
function claimGuestWorkspace(accountId: string): boolean {
  if (!isBrowser()) return false;
  const guest = readPersistedGuestState();
  if (guest.owner !== "guest" || isMySeniorStateEmpty(guest)) return false;
  const fingerprint = workspaceFingerprint(guest);
  if (importAttemptCompleted(accountId, fingerprint)) {
    removeGuestResearch();
    return false;
  }
  durableImportAttemptId(accountId, fingerprint, () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "",
  );
  const account = readAccountState(accountId);
  const merged = planGuestClaim(account, guest, accountId);
  if (!merged.claimed) return false;
  const written = persistAccountBlob(accountId, merged.kept);
  if (!written) return false;
  if (merged.overflowShortlist.length > 0 || merged.overflowWorkspace.length > 0) {
    pushAccountOverflow(accountId, {
      shortlist: merged.overflowShortlist,
      workspace: merged.overflowWorkspace,
    });
  }
  removeGuestResearch();
  markImportAttemptCompleted(accountId, fingerprint);
  return true;
}

/**
 * Switch storage namespace (guest ↔ signed-in).
 * Only an opaque account id selects the account keys.
 * Guest-labelled research moves into that key. Unlabelled research stays on the guest key.
 * Sign-out hides the account key and does not delete guest research.
 */
export function setMySeniorStorageIdentity(userId: string | null): {
  mode: "guest" | "signed_in";
  seededFromGuest: boolean;
} {
  const trimmed = userId?.trim() || null;
  const next = isOpaqueAccountId(trimmed) ? trimmed : null;
  rememberAccountPartition(next);
  if (activeUserId === next) {
    return { mode: next ? "signed_in" : "guest", seededFromGuest: false };
  }

  const seededFromGuest = next ? claimGuestWorkspace(next) : false;
  activeUserId = next;
  dispatchChange();
  return { mode: next ? "signed_in" : "guest", seededFromGuest };
}

export function wipeLocalAccountResearch(accountId: string): void {
  if (!isOpaqueAccountId(accountId) || !isBrowser()) return;
  try {
    localStorage.removeItem(accountStorageKey(accountId));
    localStorage.removeItem(accountShortlistKey(accountId));
    localStorage.removeItem(accountWorkspaceKey(accountId));
    localStorage.removeItem(accountUpdatedAtKey(accountId));
  } catch {
    // The server tombstone remains the source of truth.
  }
  dispatchChange();
}

export function replaceStateFromRemote(
  expectedUserId: string,
  raw: MySeniorState,
  remoteUpdatedAt?: string,
): boolean {
  if (!isOpaqueAccountId(expectedUserId)) return false;
  if (activeUserId !== expectedUserId) return false;
  if (activeAccountPartition() !== expectedUserId) return false;
  const payloadOwner = raw.owner;
  const payloadUserId = (raw as MySeniorState & { user_id?: unknown }).user_id;
  if (payloadOwner !== expectedUserId) return false;
  if (payloadUserId != null && payloadUserId !== expectedUserId) return false;
  const next: MySeniorState = {
    version: 1,
    shortlist: parseShortlist(JSON.stringify(Array.isArray(raw.shortlist) ? raw.shortlist : [])),
    workspace: parseFamilyWorkspace(JSON.stringify(raw.workspace ?? emptyFamilyWorkspace())),
    owner: expectedUserId,
    updatedAt: remoteUpdatedAt || raw.updatedAt || "",
  };
  const ok = persistAccountBlob(expectedUserId, next);
  if (ok) dispatchChange();
  return ok;
}

export function loadState(): MySeniorState {
  if (!isBrowser()) return emptyState();
  if (!activeUserId) {
    const guest = readGuestState();
    if (guest.owner && guest.owner !== "guest") return emptyState();
    return guest;
  }
  const account = readAccountState(activeUserId);
  if (account.owner && account.owner !== activeUserId) return emptyState();
  return account;
}

export function saveState(
  state: MySeniorState,
  opts?: { skipCloudPush?: boolean },
): { ok: true } | { ok: false; error: string } {
  if (!isOpaqueAccountId(activeUserId) && staleAccountWrite(state.owner)) {
    return { ok: false, error: "account_mismatch" };
  }
  const next: MySeniorState = {
    version: 1,
    shortlist: state.shortlist,
    workspace: state.workspace,
    updatedAt: nowIso(),
    ...(isOpaqueAccountId(activeUserId)
      ? { owner: activeUserId }
      : normalizePlanOwner(state.owner)
        ? { owner: normalizePlanOwner(state.owner) }
        : {}),
  };
  if (isOpaqueAccountId(activeUserId)) {
    if (!persistAccountBlob(activeUserId, next)) {
      return { ok: false, error: "Could not save My Senior on this device." };
    }
    dispatchChange();
    if (
      !opts?.skipCloudPush &&
      cloudPushHandler &&
      workspaceEligibleForCloud(next.owner, activeUserId)
    ) {
      cloudPushHandler(activeUserId, next);
    }
    return { ok: true };
  }
  return { ok: false, error: "guest_write_uses_existing_keys" };
}

export function notifySeniorStoreChange(opts?: { skipCloudPush?: boolean }): void {
  dispatchChange();
  if (opts?.skipCloudPush || !activeUserId || !cloudPushHandler) return;
  const state = loadState();
  if (workspaceEligibleForCloud(state.owner, activeUserId) && state.updatedAt) {
    cloudPushHandler(activeUserId, state);
  }
}

export function touchActiveAccountUpdatedAt(): void {
  if (!activeUserId) return;
  writeAccountUpdatedAt(activeUserId, nowIso());
}
