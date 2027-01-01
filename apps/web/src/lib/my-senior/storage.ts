/**
 * Guest-first My Senior persistence (localStorage).
 * Guest keys: care-public-shortlist-v1, sth-family-workspace-v1
 * Signed-in keys: those bases plus :user:{userId}
 * SSR-safe: empty on server. Quota errors fail soft.
 */

import { emptyFamilyWorkspace } from "@care/domain";
import { workspaceEligibleForCloud } from "@/lib/my-senior/account-upload";
import { pushAccountOverflow } from "@/lib/my-senior/account-overflow";
import {
  accountStorageKey,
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
import { takePendingWrites } from "@/lib/my-senior/pending-writes";
import { nowIso, type MySeniorState } from "@/lib/my-senior/types";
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
      ? [...new Set([...current.shortlist, ...pending.shortlist])].slice(0, 10)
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
          ].slice(0, 5),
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
  if (pending.shortlist) writeGuestShortlist(pending.shortlist);
  if (pending.workspace) writeGuestWorkspace(pending.workspace);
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

export function replaceStateFromRemote(raw: MySeniorState, remoteUpdatedAt?: string): boolean {
  if (!isOpaqueAccountId(activeUserId)) return false;
  const next: MySeniorState = {
    version: 1,
    shortlist: parseShortlist(JSON.stringify(Array.isArray(raw.shortlist) ? raw.shortlist : [])),
    workspace: parseFamilyWorkspace(JSON.stringify(raw.workspace ?? emptyFamilyWorkspace())),
    owner: activeUserId,
    updatedAt: remoteUpdatedAt || raw.updatedAt || "",
  };
  const ok = persistAccountBlob(activeUserId, next);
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
