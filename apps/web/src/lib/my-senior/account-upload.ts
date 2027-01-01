import { activeAccountPartition, isOpaqueAccountId } from "@/lib/my-senior/device-partition";
import { readAccountEpoch } from "@/lib/my-senior/plan-owner";

/**
 * Cloud upload rules. The signed-in id still comes only from the server session.
 * Callers pass the account they believe is signed in.
 */

export function cloudWriteDecision(
  sessionUserId: string | null,
  expectedAccountId: string | null | undefined,
): { ok: true } | { ok: false; error: string } {
  if (!isOpaqueAccountId(sessionUserId)) return { ok: false, error: "Sign in required" };
  if (!expectedAccountId || expectedAccountId !== sessionUserId) {
    return { ok: false, error: "account_mismatch" };
  }
  return { ok: true };
}

export type AccountFlight = {
  accountId: string | null;
  epoch: string;
};

export function captureAccountFlight(): AccountFlight {
  return {
    accountId: activeAccountPartition(),
    epoch: readAccountEpoch(),
  };
}

export function accountFlightApplies(started: AccountFlight): boolean {
  return activeAccountPartition() === started.accountId && readAccountEpoch() === started.epoch;
}

export function cloudTableAbsent(
  error: { message?: string; code?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const message = error.message || "";
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache|could not find the table/i.test(message)
  );
}

/** Unlabelled device research is never uploaded. Guest research is claimed locally first. */
export function workspaceEligibleForCloud(owner: unknown, accountId: string): boolean {
  return isOpaqueAccountId(accountId) && owner === accountId;
}
