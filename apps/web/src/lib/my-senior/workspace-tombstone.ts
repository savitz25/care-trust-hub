/**
 * Deletion tombstone stored beside the server generation columns.
 * Write acceptance is decided by deletion_generation and deleted_at, not client clocks.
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

export function rowIsDeleted(
  row: {
    payload?: unknown;
    deleted_at?: string | null;
  } | null,
): boolean {
  if (!row) return false;
  return Boolean(row.deleted_at) || isWorkspaceTombstone(row.payload);
}

export function staleGeneration(
  existingGeneration: number | null | undefined,
  expectedGeneration: number,
  deleted: boolean,
): boolean {
  if (deleted) return true;
  if (existingGeneration == null) return expectedGeneration !== 0;
  return existingGeneration !== expectedGeneration;
}
