"use server";

import { markAccountPlanRelease } from "@/lib/my-senior/account-plan-release.server";
import { countsFromWorkspace, type SeniorAccountCounts } from "@/lib/my-senior/account-activity";
import {
  assertCallerId,
  callerOwnedRows,
  firstExportReadError,
} from "@/lib/my-senior/account-data";
import { cloudTableAbsent, cloudWriteDecision } from "@/lib/my-senior/account-upload";
import { WORKSPACE_TABLE } from "@/lib/my-senior/types";
import { createClientIfConfigured } from "@/lib/supabase/server";

type Denied = {
  ok: false;
  error: "Sign in required" | "account_mismatch" | "export_read_failed" | "delete_failed";
};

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

  const removed = await supabase.from(WORKSPACE_TABLE).delete().eq("user_id", session.userId);
  if (removed.error && !cloudTableAbsent(removed.error)) {
    return { ok: false, error: "delete_failed" };
  }
  await markAccountPlanRelease();
  return { ok: true, cloud: removed.error ? "absent" : "present" };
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
