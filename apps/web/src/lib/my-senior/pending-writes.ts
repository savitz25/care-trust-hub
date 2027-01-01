/**
 * Holds shortlist and Family Workspace writes while the auth check is pending.
 * A fresh tab has no account partition until getUser() returns. Those writes
 * must not land on the shared guest keys.
 */

import {
  emptyFamilyWorkspace,
  type FamilyWorkspaceEntry,
  type FamilyWorkspaceState,
} from "@care/domain";
import { activeAccountPartition } from "@/lib/my-senior/device-partition";
import { identityCheckPending } from "@/lib/my-senior/plan-owner";

export type WorkspaceField =
  | "researchStage"
  | "notes"
  | "visitNotes"
  | "quotedAmount"
  | "quotedCadence";

let pendingShortlist: string[] | null = null;
let pendingWorkspace: FamilyWorkspaceState | null = null;
let pendingWorkspaceTouches = new Map<string, Set<WorkspaceField>>();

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

function entryKey(entry: Pick<FamilyWorkspaceEntry, "kind" | "id">): string {
  return `${entry.kind}:${entry.id}`;
}

function touchedFields(
  previous: FamilyWorkspaceEntry | undefined,
  next: FamilyWorkspaceEntry,
): Set<WorkspaceField> {
  const fields: WorkspaceField[] = [
    "researchStage",
    "notes",
    "visitNotes",
    "quotedAmount",
    "quotedCadence",
  ];
  const baseline = previous ?? {
    researchStage: null,
    notes: "",
    visitNotes: "",
    quotedAmount: null,
    quotedCadence: null,
  };
  return new Set(fields.filter((field) => baseline[field] !== next[field]));
}

export function queuePendingWorkspace(state: FamilyWorkspaceState): void {
  const previous = new Map(
    (pendingWorkspace?.entries ?? []).map((entry) => [entryKey(entry), entry]),
  );
  const nextTouches = new Map(pendingWorkspaceTouches);
  for (const entry of state.entries) {
    const key = entryKey(entry);
    const touched = touchedFields(previous.get(key), entry);
    const merged = nextTouches.get(key) ?? new Set<WorkspaceField>();
    for (const field of touched) merged.add(field);
    nextTouches.set(key, merged);
  }
  pendingWorkspace = state;
  pendingWorkspaceTouches = nextTouches;
}

export function takePendingWrites(): {
  shortlist: string[] | null;
  workspace: FamilyWorkspaceState | null;
  workspaceTouches: Map<string, Set<WorkspaceField>>;
} {
  const next = {
    shortlist: pendingShortlist,
    workspace: pendingWorkspace,
    workspaceTouches: pendingWorkspaceTouches,
  };
  pendingShortlist = null;
  pendingWorkspace = null;
  pendingWorkspaceTouches = new Map();
  return next;
}

export function clearPendingWrites(): void {
  pendingShortlist = null;
  pendingWorkspace = null;
  pendingWorkspaceTouches = new Map();
}

export function pendingWorkspaceOrEmpty(): FamilyWorkspaceState {
  return pendingWorkspace ?? emptyFamilyWorkspace();
}
