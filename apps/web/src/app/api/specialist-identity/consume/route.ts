import { NextResponse } from "next/server";

import { completeProductionSpecialistConsume } from "@/lib/my-senior/linking/specialist-identity-complete";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

function json(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function applyCookie(
  response: NextResponse,
  name: string,
  value: string,
  options?: Record<string, unknown>,
) {
  const sameSiteRaw = options?.sameSite;
  const sameSite =
    sameSiteRaw === true
      ? "strict"
      : sameSiteRaw === false
        ? undefined
        : ((sameSiteRaw as "lax" | "strict" | "none" | undefined) ?? "lax");
  response.cookies.set({
    name,
    value,
    path: typeof options?.path === "string" ? options.path : "/",
    sameSite,
    secure: typeof options?.secure === "boolean" ? options.secure : true,
    httpOnly: typeof options?.httpOnly === "boolean" ? options.httpOnly : true,
    maxAge: typeof options?.maxAge === "number" ? options.maxAge : undefined,
    expires: options?.expires instanceof Date ? options.expires : undefined,
  });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (
    process.env.VERCEL_ENV !== "production" &&
    process.env.MTH_SPECIALIST_IDENTITY_SYNTHETIC === "local-test"
  ) {
    const { postSpecialistConsume } = await import(
      "@/lib/my-senior/linking/specialist-identity-endpoint"
    );
    const result = postSpecialistConsume(body, process.env);
    return json(result.body, result.status);
  }
  const completed = await completeProductionSpecialistConsume({
    body,
    env: process.env,
    cookieHeader: request.headers.get("cookie"),
    nowMs: Date.now(),
  });
  if (completed.status !== 200) {
    return json(completed.body, completed.status);
  }
  const response = json(completed.body, 200);
  for (const cookie of completed.cookies) {
    applyCookie(response, cookie.name, cookie.value, cookie.options);
  }
  return response;
}
