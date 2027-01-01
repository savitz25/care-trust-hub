import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseAnonKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";
import {
  resolveSiteOrigin,
  seniorAuthErrorUrl,
  seniorAuthSuccessUrl,
  sanitizePostLoginPath,
} from "@/lib/my-senior/auth-constants";

/**
 * Exchange OAuth / magic-link code and set session cookies on this hub.
 * Missing Supabase URL fails soft to the guest error redirect.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = sanitizePostLoginPath(searchParams.get("next"));
  const oauthError = searchParams.get("error");
  const origin = resolveSiteOrigin(request);

  if (oauthError || !code || !isSupabaseConfigured()) {
    return NextResponse.redirect(seniorAuthErrorUrl(next, origin));
  }

  const successUrl = seniorAuthSuccessUrl(next, origin);
  const errorUrl = seniorAuthErrorUrl(next, origin);
  const response = NextResponse.redirect(successUrl);
  const cookieStore = await cookies();

  const supabase = createServerClient(getSupabaseUrl()!, getSupabaseAnonKey()!, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          try {
            cookieStore.set(name, value, options);
          } catch {
            /* ignore read-only */
          }
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(errorUrl);
  }

  return response;
}
