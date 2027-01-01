/**
 * Shortlist and workspace rows that do not fit an account list live here.
 * The key is always sth:my-senior:overflow:v1:user:{uuid}, never the shared guest key.
 */

import type { FamilyWorkspaceEntry } from "@care/domain";
import {
  ACCOUNT_OVERFLOW_KEY,
  isOpaqueAccountId,
  readAccountScopedItem,
  removeAccountScopedItem,
  writeAccountScopedItem,
} from "@/lib/my-senior/device-partition";

export type SeniorOverflow = {
  shortlist: string[];
  workspace: FamilyWorkspaceEntry[];
};

export function emptySeniorOverflow(): SeniorOverflow {
  return { shortlist: [], workspace: [] };
}

function asShortlist(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function asWorkspace(value: unknown): FamilyWorkspaceEntry[] {
  return Array.isArray(value) ? (value as FamilyWorkspaceEntry[]) : [];
}

export function loadAccountOverflow(accountId: string): SeniorOverflow {
  if (typeof localStorage === "undefined" || !isOpaqueAccountId(accountId)) {
    return emptySeniorOverflow();
  }
  try {
    const raw = readAccountScopedItem(ACCOUNT_OVERFLOW_KEY, accountId);
    if (!raw) return emptySeniorOverflow();
    const parsed = JSON.parse(raw) as Partial<SeniorOverflow>;
    return { shortlist: asShortlist(parsed.shortlist), workspace: asWorkspace(parsed.workspace) };
  } catch {
    return emptySeniorOverflow();
  }
}

export function saveAccountOverflow(accountId: string, next: SeniorOverflow): void {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return;
  if (next.shortlist.length === 0 && next.workspace.length === 0) {
    removeAccountScopedItem(ACCOUNT_OVERFLOW_KEY, accountId);
    return;
  }
  writeAccountScopedItem(ACCOUNT_OVERFLOW_KEY, accountId, JSON.stringify(next));
}

export function pushAccountOverflow(
  accountId: string,
  patch: { shortlist?: string[]; workspace?: FamilyWorkspaceEntry[] },
): void {
  const current = loadAccountOverflow(accountId);
  saveAccountOverflow(accountId, {
    shortlist: [...current.shortlist, ...(patch.shortlist ?? [])],
    workspace: [...current.workspace, ...(patch.workspace ?? [])],
  });
}
