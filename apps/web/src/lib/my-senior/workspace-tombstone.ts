/**
 * Deletion tombstone stored in the existing workspace payload.
 * No schema change: the row stays, and a later upsert is accepted only when
 * its client_updated_at is newer than the tombstone.
 */

export type WorkspaceTombstone = {
  deleted: true;
  deletedAt: string;
  owner: string;
  shortlist: [];
  workspace: { version: string; entries: [] };
  updatedAt: string;
};

export function isWorkspaceTombstone(payload: unknown): payload is WorkspaceTombstone {
  if (!payload || typeof payload !== "object") return false;
  const value = payload as { deleted?: unknown; deletedAt?: unknown };
  return (
    value.deleted === true && typeof value.deletedAt === "string" && value.deletedAt.length > 0
  );
}

export function makeWorkspaceTombstone(owner: string, deletedAt: string): WorkspaceTombstone {
  return {
    deleted: true,
    deletedAt,
    owner,
    shortlist: [],
    workspace: { version: "senior-family-workspace-v1", entries: [] },
    updatedAt: deletedAt,
  };
}

export function staleWriteAfterDelete(
  existing: { payload?: unknown; client_updated_at?: string | null } | null | undefined,
  incomingUpdatedAt: string,
): boolean {
  if (!existing || !isWorkspaceTombstone(existing.payload)) return false;
  const deletedAt = existing.payload.deletedAt || existing.client_updated_at || "";
  if (!deletedAt) return true;
  return !incomingUpdatedAt || incomingUpdatedAt <= deletedAt;
}
