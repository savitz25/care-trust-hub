import { isOpaqueAccountId } from "@/lib/my-senior/device-partition";

/** Cloud export/delete covers the workspace blob only. Linking tables stay out. */
export const ACCOUNT_OWNED_TABLES = ["my_senior_workspaces"] as const;

export function assertCallerId(userId: string): string {
  if (!isOpaqueAccountId(userId)) throw new Error("account_id_rejected");
  return userId;
}

export function callerOwnedRows<T extends { user_id?: string | null }>(
  rows: readonly T[],
  callerId: string,
): T[] {
  if (!isOpaqueAccountId(callerId)) return [];
  return rows.filter((row) => row.user_id === callerId);
}

export function firstExportReadError(
  reads: Array<{ label: string; error?: { message?: string; code?: string } | null }>,
): Error | null {
  for (const read of reads) {
    if (!read.error) continue;
    if (
      read.error.code === "42P01" ||
      read.error.code === "PGRST205" ||
      /does not exist|schema cache|could not find the table/i.test(read.error.message || "")
    ) {
      return null;
    }
    return new Error("export_read_failed");
  }
  return null;
}
