import type { FamilyWorkspaceState } from "@care/domain";

export const MY_SENIOR_PATH = "/my-senior";
export const MY_SENIOR_STORE_KEY = "sth:my-senior:v1";
export const SHORTLIST_GUEST_KEY = "care-public-shortlist-v1";
export const WORKSPACE_GUEST_KEY = "sth-family-workspace-v1";
export const SHORTLIST_OWNER_KEY = "care-public-shortlist-v1:owner";
export const WORKSPACE_OWNER_KEY = "sth-family-workspace-v1:owner";
export const SAVED_MAX = 10;
export const WORKSPACE_TABLE = "my_senior_workspaces";

export type MySeniorState = {
  version: 1;
  shortlist: string[];
  workspace: FamilyWorkspaceState;
  owner?: string;
  updatedAt: string;
};

export function mySeniorUserStoreKey(userId: string): string {
  return `${MY_SENIOR_STORE_KEY}:user:${userId}`;
}

export function accountUpdatedAtKey(userId: string): string {
  return `${mySeniorUserStoreKey(userId)}:updatedAt`;
}

export function shortlistUserStoreKey(userId: string): string {
  return `${SHORTLIST_GUEST_KEY}:user:${userId}`;
}

export function workspaceUserStoreKey(userId: string): string {
  return `${WORKSPACE_GUEST_KEY}:user:${userId}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
