/**
 * Holds shortlist and Family Workspace writes while the auth check is pending.
 * A fresh tab has no account partition until getUser() returns. Those writes
 * must not land on the shared guest keys.
 */

import { emptyFamilyWorkspace, type FamilyWorkspaceState } from "@care/domain";
import { activeAccountPartition } from "@/lib/my-senior/device-partition";
import { identityCheckPending } from "@/lib/my-senior/plan-owner";

let pendingShortlist: string[] | null = null;
let pendingWorkspace: FamilyWorkspaceState | null = null;

export function identityWritesHeld(): boolean {
  return identityCheckPending() && !activeAccountPartition();
}

export function readPendingShortlist(): string[] | null {
  return pendingShortlist ? [...pendingShortlist] : null;
}

export function readPendingWorkspace(): FamilyWorkspaceState | null {
  return pendingWorkspace;
}

export function queuePendingShortlist(ccns: string[]): void {
  pendingShortlist = [...ccns];
}

export function queuePendingWorkspace(state: FamilyWorkspaceState): void {
  pendingWorkspace = state;
}

export function takePendingWrites(): {
  shortlist: string[] | null;
  workspace: FamilyWorkspaceState | null;
} {
  const next = { shortlist: pendingShortlist, workspace: pendingWorkspace };
  pendingShortlist = null;
  pendingWorkspace = null;
  return next;
}

export function clearPendingWrites(): void {
  pendingShortlist = null;
  pendingWorkspace = null;
}

export function pendingWorkspaceOrEmpty(): FamilyWorkspaceState {
  return pendingWorkspace ?? emptyFamilyWorkspace();
}
