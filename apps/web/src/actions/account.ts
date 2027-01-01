"use server";

import { markAccountPlanRelease } from "@/lib/my-senior/account-plan-release.server";
import { countsFromWorkspace, type SeniorAccountCounts } from "@/lib/my-senior/account-activity";
import {
  assertCallerId,
  callerOwnedRows,
  firstExportReadError,
} from "@/lib/my-senior/account-data";
import { cloudTableAbsent, cloudWriteDecision } from "@/lib/my-senior/account-upload";
import { WORKSPACE_TABLE, type MySeniorState } from "@/lib/my-senior/types";
import { isWorkspaceTombstone } from "@/lib/my-senior/workspace-tombstone";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClientIfConfigured } from "@/lib/supabase/server";
import {
  deleteLinkedConsumerAccount,
  type LinkedDeletionAdmin,
} from "@/lib/my-senior/linking/linked-account-deletion";

type Denied = {
  ok: false;
  error:
    | "Sign in required"
    | "account_mismatch"
    | "export_read_failed"
    | "delete_failed"
    | "delete_partial"
    | "stale_after_delete"
    | "upsert_failed"
    | "recreate_required";
};

type RpcWrite = {
  accepted?: boolean;
  deletion_generation?: number;
  deleted_at?: string | null;
};

function rpcWrite(data: unknown): RpcWrite {
  if (!data || typeof data !== "object") return {};
  return data as RpcWrite;
}

async function boundSession(
  expectedAccountId?: string | null,
): Promise<{ ok: true; userId: string } | Denied> {
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };
  const { data } = await supabase.auth.getUser();
  let userId: string;
  try {
    userId = assertCallerId(data.user?.id ?? "");
  } catch {
    return { ok: false, error: "Sign in required" };
  }
  const bound = cloudWriteDecision(userId, expectedAccountId);
  if (!bound.ok) {
    return {
      ok: false,
      error: bound.error === "account_mismatch" ? "account_mismatch" : "Sign in required",
    };
  }
  return { ok: true, userId };
}

export async function exportSeniorAccountAction(
  expectedAccountId?: string | null,
): Promise<
  { ok: true; cloud: "absent" | "present"; exportedAt: string; workspace: unknown } | Denied
> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };

  const read = await supabase
    .from(WORKSPACE_TABLE)
    .select("*")
    .eq("user_id", session.userId)
    .maybeSingle();

  if (read.error) {
    if (cloudTableAbsent(read.error)) {
      return { ok: true, cloud: "absent", exportedAt: new Date().toISOString(), workspace: null };
    }
    if (firstExportReadError([{ label: "workspace", error: read.error }])) {
      return { ok: false, error: "export_read_failed" };
    }
  }

  const rows = callerOwnedRows(read.data ? [read.data] : [], session.userId);
  return {
    ok: true,
    cloud: "present",
    exportedAt: new Date().toISOString(),
    workspace: rows[0] ?? null,
  };
}

export async function deleteSeniorAccountAction(
  expectedAccountId?: string | null,
): Promise<{ ok: true; cloud: "absent" | "present" } | Denied> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };

  // Validate the service-role client before any destructive write. A missing
  // admin client must leave the workspace row untouched.
  let admin;
  try {
    admin = createAdminClient();
    const checked = await admin.auth.admin.getUserById(session.userId);
    if (checked.error || !checked.data.user) {
      return { ok: false, error: "delete_failed" };
    }
  } catch {
    return { ok: false, error: "delete_failed" };
  }

  // senior_delete_workspace atomically bumps the deletion generation and
  // clears the payload. Do not upsert the table directly.
  const removed = await supabase.rpc("senior_delete_workspace");
  if (removed.error && !cloudTableAbsent(removed.error)) {
    return { ok: false, error: "delete_failed" };
  }

  // Saved-row FKs on auth.users cascade. The specialist-identity FK does not:
  // consumer_identity_links.senior_user_id is ON DELETE RESTRICT and must stay
  // that way. deleteLinkedConsumerAccount tombstones the link before deleteUser.
  // The workspace tombstone stays until the auth user is deleted. SQL drafts
  // db/drafts/senior-ask-linking-*-NOT-APPLIED.sql must be applied before this
  // change is used against a database. This file does not apply them.
  try {
    await deleteLinkedConsumerAccount(
      admin as unknown as LinkedDeletionAdmin,
      session.userId,
      new Date().toISOString(),
    );
  } catch {
    return { ok: false, error: "delete_partial" };
  }
  await supabase.auth.signOut();
  await markAccountPlanRelease();
  return { ok: true, cloud: "present" };
}

export async function upsertSeniorWorkspaceAction(
  expectedAccountId: string | null | undefined,
  payload: MySeniorState,
  expectedGeneration: number,
): Promise<{ ok: true; deletionGeneration: number } | Denied> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };
  if (payload.owner && payload.owner !== session.userId) {
    return { ok: false, error: "account_mismatch" };
  }
  if (isWorkspaceTombstone(payload)) {
    return { ok: false, error: "upsert_failed" };
  }

  const written = await supabase.rpc("senior_save_workspace", {
    p_payload: payload,
    p_expected_generation: expectedGeneration,
  });
  if (written.error) {
    return { ok: false, error: "upsert_failed" };
  }
  const result = rpcWrite(written.data);
  if (!result.accepted) {
    return {
      ok: false,
      error: result.deleted_at ? "recreate_required" : "stale_after_delete",
    };
  }
  return { ok: true, deletionGeneration: result.deletion_generation ?? expectedGeneration };
}

export async function recreateSeniorWorkspaceAction(
  expectedAccountId: string | null | undefined,
  payload: MySeniorState,
  expectedGeneration: number,
): Promise<{ ok: true; deletionGeneration: number } | Denied> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };
  if (payload.owner && payload.owner !== session.userId) {
    return { ok: false, error: "account_mismatch" };
  }
  if (isWorkspaceTombstone(payload)) {
    return { ok: false, error: "upsert_failed" };
  }

  const written = await supabase.rpc("senior_recreate_workspace", {
    p_payload: payload,
    p_expected_generation: expectedGeneration,
  });
  if (written.error) {
    return { ok: false, error: "upsert_failed" };
  }
  const result = rpcWrite(written.data);
  if (!result.accepted) {
    return { ok: false, error: "stale_after_delete" };
  }
  return { ok: true, deletionGeneration: result.deletion_generation ?? expectedGeneration };
}

export async function seniorAccountActivityAction(
  expectedAccountId?: string | null,
): Promise<{ ok: true; cloud: "absent" | "present"; counts: SeniorAccountCounts | null } | Denied> {
  const session = await boundSession(expectedAccountId);
  if (!session.ok) return session;
  const supabase = await createClientIfConfigured();
  if (!supabase) return { ok: false, error: "Sign in required" };

  const read = await supabase
    .from(WORKSPACE_TABLE)
    .select("payload, user_id")
    .eq("user_id", session.userId)
    .maybeSingle();

  if (read.error) {
    if (cloudTableAbsent(read.error)) return { ok: true, cloud: "absent", counts: null };
    return { ok: true, cloud: "present", counts: null };
  }
  const rows = callerOwnedRows(read.data ? [read.data] : [], session.userId);
  return { ok: true, cloud: "present", counts: countsFromWorkspace(rows[0]?.payload ?? null) };
}
