import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, isSupabaseConfigured } from "@/lib/supabase/config";
import { createAdminClientIfConfigured } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Probe handoff readiness. The public body is only { ok }. */
export async function GET() {
  let tableOk = false;
  let rpcOk = false;
  let serviceRoleValid = false;

  if (isSupabaseAdminConfigured()) {
    try {
      const admin = createAdminClientIfConfigured() as unknown as {
        from: (table: string) => {
          select: (
            columns: string,
            options: { count: "exact"; head: boolean },
          ) => Promise<{ error: { message: string } | null }>;
        };
        rpc: (
          fn: string,
          args: Record<string, string>,
        ) => Promise<{ error: { message: string } | null }>;
      } | null;

      if (admin) {
        const tableProbe = await admin
          .from("network_auth_handoffs")
          .select("id", { count: "exact", head: true });

        if (!tableProbe.error) {
          tableOk = true;
          serviceRoleValid = true;
        } else if (!/invalid api key|jwt|not authorized/i.test(tableProbe.error.message || "")) {
          serviceRoleValid = true;
        }

        const rpcProbe = await admin.rpc("consume_network_auth_handoff", {
          p_code_hash: "0".repeat(64),
          p_to_hub: "senior",
        });
        if (!rpcProbe.error) {
          rpcOk = true;
          serviceRoleValid = true;
        } else if (/invalid api key|jwt|not authorized/i.test(rpcProbe.error.message || "")) {
          serviceRoleValid = false;
        }
      }
    } catch {
      tableOk = false;
      rpcOk = false;
      serviceRoleValid = false;
    }
  }

  const ok =
    isSupabaseConfigured() &&
    isSupabaseAdminConfigured() &&
    serviceRoleValid === true &&
    tableOk === true &&
    rpcOk === true;

  return NextResponse.json({ ok });
}
