/**
 * Move a guest-labelled workspace into one account.
 * Account rows win. Rows past the device caps are returned for the overflow key.
 * The caller writes the account copy before it removes the guest key.
 */

import {
  FAMILY_WORKSPACE_MAX_FACILITIES,
  emptyFamilyWorkspace,
  type FamilyWorkspaceEntry,
} from "@care/domain";
import { SAVED_MAX, type MySeniorState } from "@/lib/my-senior/types";

export type GuestClaimResult = {
  claimed: boolean;
  kept: MySeniorState;
  overflowShortlist: string[];
  overflowWorkspace: FamilyWorkspaceEntry[];
};

function mergeShortlist(primary: readonly string[], extra: readonly string[], cap: number) {
  const kept: string[] = [];
  const overflow: string[] = [];
  const seen = new Set<string>();
  for (const row of [...primary, ...extra]) {
    if (!row || seen.has(row)) continue;
    seen.add(row);
    if (kept.length < cap) kept.push(row);
    else overflow.push(row);
  }
  return { kept, overflow };
}

function mergeWorkspace(
  primary: readonly FamilyWorkspaceEntry[],
  extra: readonly FamilyWorkspaceEntry[],
  cap: number,
) {
  const kept: FamilyWorkspaceEntry[] = [];
  const overflow: FamilyWorkspaceEntry[] = [];
  const seen = new Set<string>();
  for (const row of [...primary, ...extra]) {
    const key = `${row.kind}:${row.id}`;
    if (!row.id || seen.has(key)) continue;
    seen.add(key);
    if (kept.length < cap) kept.push(row);
    else overflow.push(row);
  }
  return { kept, overflow };
}

export function planGuestClaim(
  account: MySeniorState,
  guest: MySeniorState,
  accountId: string,
): GuestClaimResult {
  if (guest.owner !== "guest") {
    return { claimed: false, kept: account, overflowShortlist: [], overflowWorkspace: [] };
  }
  const shortlist = mergeShortlist(account.shortlist, guest.shortlist, SAVED_MAX);
  const workspace = mergeWorkspace(
    account.workspace.entries,
    guest.workspace.entries,
    FAMILY_WORKSPACE_MAX_FACILITIES,
  );
  return {
    claimed: true,
    kept: {
      version: 1,
      shortlist: shortlist.kept,
      workspace: { version: emptyFamilyWorkspace().version, entries: workspace.kept },
      owner: accountId,
      updatedAt: account.updatedAt || guest.updatedAt,
    },
    overflowShortlist: shortlist.overflow,
    overflowWorkspace: workspace.overflow,
  };
}
