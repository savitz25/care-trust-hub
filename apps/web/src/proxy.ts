import { NextResponse, type NextRequest } from "next/server";
import { isPublicLaunchEnabled, productionOrigin } from "@/config/deployment";
import { normalizedPublishedStatePath } from "@/lib/published-state-path";
import { updateSession } from "@/lib/supabase/middleware";

const redirectHosts = new Set(["seniortrusthub.com", "care-trust-hub.vercel.app"]);

export async function proxy(request: NextRequest) {
  const statePath = normalizedPublishedStatePath(request.nextUrl.pathname);
  if (statePath) {
    const url = request.nextUrl.clone();
    url.pathname = statePath;
    return NextResponse.redirect(url, 308);
  }
  if (!isPublicLaunchEnabled() || !redirectHosts.has(request.nextUrl.hostname))
    return updateSession(request);
  const destination = new URL(
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
    productionOrigin,
  );
  return NextResponse.redirect(destination, 308);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
