/**
 * Shared Supabase environment configuration.
 * Never import service-role keys in client components.
 * Missing NEXT_PUBLIC_SUPABASE_URL keeps the hub in guest mode.
 */

export const SUPABASE_PUBLIC_ENV_NAMES = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
] as const;

export const SUPABASE_SERVER_ENV_NAMES = ["SUPABASE_SERVICE_ROLE_KEY"] as const;

export const SUPABASE_ACCOUNT_ENV_NAMES = [
  ...SUPABASE_PUBLIC_ENV_NAMES,
  ...SUPABASE_SERVER_ENV_NAMES,
] as const;

function readEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Direct reads so Next.js can inline the public values into the browser bundle. */
const INLINED_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const INLINED_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export function getSupabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env === process.env) {
    return readEnv(INLINED_PUBLIC_SUPABASE_URL) || readEnv(env.SUPABASE_URL);
  }
  return readEnv(env.NEXT_PUBLIC_SUPABASE_URL) || readEnv(env.SUPABASE_URL);
}

export function getSupabaseAnonKey(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env === process.env) return readEnv(INLINED_PUBLIC_SUPABASE_ANON_KEY);
  return readEnv(env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export function getSupabaseServiceRoleKey(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return readEnv(env.SUPABASE_SERVICE_ROLE_KEY);
}

/** True when public (anon) credentials are present — safe for browser + RSC reads. */
export function isSupabaseConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(getSupabaseUrl(env) && getSupabaseAnonKey(env));
}

/** True when a service-role client can be built. */
export function isSupabaseAdminConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(getSupabaseUrl(env) && getSupabaseServiceRoleKey(env));
}

/** Names that must be present before signed-in account features leave guest mode. */
export function missingSupabaseEnvNames(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return SUPABASE_ACCOUNT_ENV_NAMES.filter((name) => !readEnv(env[name]));
}

/** Browser-visible names only. The service-role key is never read in client code. */
export function missingPublicSupabaseEnvNames(
  env: Record<string, string | undefined> = process.env,
): string[] {
  if (env === process.env) {
    const missing: string[] = [];
    if (!readEnv(INLINED_PUBLIC_SUPABASE_URL)) missing.push("NEXT_PUBLIC_SUPABASE_URL");
    if (!readEnv(INLINED_PUBLIC_SUPABASE_ANON_KEY)) missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    return missing;
  }
  return SUPABASE_PUBLIC_ENV_NAMES.filter((name) => !readEnv(env[name]));
}

export function getServiceRoleSupabaseTarget(
  env: Record<string, string | undefined> = process.env,
): { url: string; key: string } | null {
  const url = getSupabaseUrl(env);
  const key = getSupabaseServiceRoleKey(env);
  if (!url || !key) return null;
  return { url, key };
}
