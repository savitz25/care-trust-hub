/**
 * Guest keys stay in their existing Senior formats.
 * Signed-in copies live on `{guestKey}:user:{uuid}`.
 * Guest owner labels live on `{guestKey}:owner` and are written only after the
 * identity check finishes, so existing unlabelled research stays unlabelled.
 */

import {
  emptyFamilyWorkspace,
  parseFamilyWorkspace,
  serializeFamilyWorkspace,
  type FamilyWorkspaceState,
} from "@care/domain";
import {
  SHORTLIST_GUEST_KEY,
  SHORTLIST_OWNER_KEY,
  WORKSPACE_GUEST_KEY,
  WORKSPACE_OWNER_KEY,
  SAVED_MAX,
  accountUpdatedAtKey,
  type MySeniorState,
} from "@/lib/my-senior/types";
import {
  accountShortlistKey,
  accountWorkspaceKey,
  activeAccountPartition,
  isOpaqueAccountId,
} from "@/lib/my-senior/device-partition";
import { identityCheckFinished, normalizePlanOwner } from "@/lib/my-senior/plan-owner";
import {
  identityWritesHeld,
  readPendingShortlist,
  readPendingWorkspace,
} from "@/lib/my-senior/pending-writes";

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

/** Keep any stored string so older non-CCN shortlist entries stay readable. New saves still require a CCN. */
export function parseShortlist(raw: string | null): string[] {
  try {
    const parsed = JSON.parse(raw ?? "[]");
    return Array.isArray(parsed)
      ? [
          ...new Set(
            parsed.filter((item): item is string => typeof item === "string" && item.length > 0),
          ),
        ].slice(0, SAVED_MAX)
      : [];
  } catch {
    return [];
  }
}

export function readGuestOwner(): string | undefined {
  if (!isBrowser()) return undefined;
  try {
    const shortlist = normalizePlanOwner(localStorage.getItem(SHORTLIST_OWNER_KEY));
    const workspace = normalizePlanOwner(localStorage.getItem(WORKSPACE_OWNER_KEY));
    if (shortlist === "guest" || workspace === "guest") return "guest";
    if (shortlist && shortlist !== "guest") return shortlist;
    if (workspace && workspace !== "guest") return workspace;
    return undefined;
  } catch {
    return undefined;
  }
}

export function stampGuestOwner(): void {
  if (!isBrowser() || activeAccountPartition() || !identityCheckFinished()) return;
  try {
    localStorage.setItem(SHORTLIST_OWNER_KEY, "guest");
    localStorage.setItem(WORKSPACE_OWNER_KEY, "guest");
  } catch {
    // Guest research stays readable even if the owner label cannot be stored.
  }
}

export function clearGuestOwnerLabels(): void {
  if (!isBrowser()) return;
  try {
    localStorage.removeItem(SHORTLIST_OWNER_KEY);
    localStorage.removeItem(WORKSPACE_OWNER_KEY);
  } catch {
    // ignore
  }
}

function persistedGuestShortlist(): string[] {
  if (!isBrowser()) return [];
  try {
    return parseShortlist(localStorage.getItem(SHORTLIST_GUEST_KEY));
  } catch {
    return [];
  }
}

function persistedGuestWorkspace(): FamilyWorkspaceState {
  if (!isBrowser()) return emptyFamilyWorkspace();
  try {
    return parseFamilyWorkspace(localStorage.getItem(WORKSPACE_GUEST_KEY));
  } catch {
    return emptyFamilyWorkspace();
  }
}

function pendingAwareGuestShortlist(): string[] {
  const guest = persistedGuestShortlist();
  const pending = readPendingShortlist();
  if (!pending) return guest;
  const merged = [...guest];
  for (const item of pending) {
    if (!merged.includes(item) && merged.length < SAVED_MAX) merged.push(item);
  }
  return merged;
}

function pendingAwareGuestWorkspace(): FamilyWorkspaceState {
  const guest = persistedGuestWorkspace();
  const pending = readPendingWorkspace();
  if (!pending) return guest;
  const entries = guest.entries.map((entry) => ({ ...entry }));
  for (const pendingEntry of pending.entries) {
    const index = entries.findIndex(
      (entry) => entry.kind === pendingEntry.kind && entry.id === pendingEntry.id,
    );
    if (index < 0) entries.push(pendingEntry);
    else entries[index] = pendingEntry;
  }
  return { version: guest.version, entries };
}

export function readGuestShortlist(): string[] {
  if (!isBrowser()) return [];
  if (identityWritesHeld()) return pendingAwareGuestShortlist();
  return persistedGuestShortlist();
}

export function readGuestWorkspace(): FamilyWorkspaceState {
  if (!isBrowser()) return emptyFamilyWorkspace();
  if (identityWritesHeld()) return pendingAwareGuestWorkspace();
  return persistedGuestWorkspace();
}

export function readAccountShortlist(accountId: string): string[] {
  if (!isBrowser() || !isOpaqueAccountId(accountId)) return [];
  try {
    return parseShortlist(localStorage.getItem(accountShortlistKey(accountId)));
  } catch {
    return [];
  }
}

export function readAccountWorkspace(accountId: string): FamilyWorkspaceState {
  if (!isBrowser() || !isOpaqueAccountId(accountId)) return emptyFamilyWorkspace();
  try {
    return parseFamilyWorkspace(localStorage.getItem(accountWorkspaceKey(accountId)));
  } catch {
    return emptyFamilyWorkspace();
  }
}

export function writeGuestShortlist(ccns: string[]): boolean {
  if (!isBrowser()) return false;
  if (identityWritesHeld()) return false;
  try {
    localStorage.setItem(SHORTLIST_GUEST_KEY, JSON.stringify(ccns.slice(0, SAVED_MAX)));
    stampGuestOwner();
    return true;
  } catch {
    return false;
  }
}

export function writeGuestWorkspace(state: FamilyWorkspaceState): boolean {
  if (!isBrowser()) return false;
  if (identityWritesHeld()) return false;
  try {
    localStorage.setItem(WORKSPACE_GUEST_KEY, serializeFamilyWorkspace(state));
    stampGuestOwner();
    return true;
  } catch {
    return false;
  }
}

export function readAccountUpdatedAt(accountId: string): string {
  if (!isBrowser() || !isOpaqueAccountId(accountId)) return "";
  try {
    return localStorage.getItem(accountUpdatedAtKey(accountId)) ?? "";
  } catch {
    return "";
  }
}

export function writeAccountUpdatedAt(accountId: string, updatedAt: string): boolean {
  if (!isBrowser() || !isOpaqueAccountId(accountId) || !updatedAt) return false;
  try {
    localStorage.setItem(accountUpdatedAtKey(accountId), updatedAt);
    return true;
  } catch {
    return false;
  }
}

export function writeAccountShortlist(accountId: string, ccns: string[]): boolean {
  if (!isBrowser() || !isOpaqueAccountId(accountId)) return false;
  try {
    localStorage.setItem(accountShortlistKey(accountId), JSON.stringify(ccns.slice(0, SAVED_MAX)));
    return true;
  } catch {
    return false;
  }
}

export function writeAccountWorkspace(accountId: string, state: FamilyWorkspaceState): boolean {
  if (!isBrowser() || !isOpaqueAccountId(accountId)) return false;
  try {
    localStorage.setItem(accountWorkspaceKey(accountId), serializeFamilyWorkspace(state));
    return true;
  } catch {
    return false;
  }
}

export function readGuestState(): MySeniorState {
  return {
    version: 1,
    shortlist: readGuestShortlist(),
    workspace: readGuestWorkspace(),
    owner: identityWritesHeld() ? undefined : readGuestOwner(),
    updatedAt: "",
  };
}

/** Claim reads the persisted guest keys, even while a pending overlay is held. */
export function readPersistedGuestState(): MySeniorState {
  return {
    version: 1,
    shortlist: parseShortlist(isBrowser() ? localStorage.getItem(SHORTLIST_GUEST_KEY) : null),
    workspace: parseFamilyWorkspace(isBrowser() ? localStorage.getItem(WORKSPACE_GUEST_KEY) : null),
    owner: readGuestOwner(),
    updatedAt: "",
  };
}

export function readAccountState(accountId: string): MySeniorState {
  return {
    version: 1,
    shortlist: readAccountShortlist(accountId),
    workspace: readAccountWorkspace(accountId),
    owner: accountId,
    updatedAt: readAccountUpdatedAt(accountId),
  };
}

export function writeAccountState(accountId: string, state: MySeniorState): boolean {
  const shortlistOk = writeAccountShortlist(accountId, state.shortlist);
  const workspaceOk = writeAccountWorkspace(accountId, state.workspace);
  const stampOk = state.updatedAt ? writeAccountUpdatedAt(accountId, state.updatedAt) : true;
  return shortlistOk && workspaceOk && stampOk;
}

export function removeGuestResearch(): void {
  if (!isBrowser()) return;
  try {
    localStorage.removeItem(SHORTLIST_GUEST_KEY);
    localStorage.removeItem(WORKSPACE_GUEST_KEY);
    clearGuestOwnerLabels();
  } catch {
    // The account copy is already recorded. A later claim can remove the guest key.
  }
}

export function isGuestStateEmpty(state: MySeniorState): boolean {
  return state.shortlist.length === 0 && state.workspace.entries.length === 0;
}
