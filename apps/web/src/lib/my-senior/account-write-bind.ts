"use client";

import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { activeAccountPartition } from "@/lib/my-senior/device-partition";
import {
  accountFlightApplies,
  cloudWriteDecision,
  type AccountFlight,
} from "@/lib/my-senior/account-upload";

export type BoundAccountWrite = { ok: true; accountId: string } | { ok: false; error: string };

export async function bindSignedInWrite(
  expectedAccountId: string | null | undefined,
): Promise<BoundAccountWrite> {
  const againstPartition = cloudWriteDecision(activeAccountPartition(), expectedAccountId);
  if (!againstPartition.ok) return againstPartition;

  const supabase = createBrowserSupabaseClient();
  if (!supabase) return { ok: false, error: "Sign in required" };
  const { data } = await supabase.auth.getUser();
  const againstSession = cloudWriteDecision(data.user?.id ?? null, expectedAccountId);
  if (!againstSession.ok) return againstSession;
  return { ok: true, accountId: expectedAccountId as string };
}

export function bindStillApplies(
  started: AccountFlight,
  bound: BoundAccountWrite,
): bound is { ok: true; accountId: string } {
  return bound.ok && accountFlightApplies(started) && started.accountId === bound.accountId;
}
