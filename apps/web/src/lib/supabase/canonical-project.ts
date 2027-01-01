/**
 * Canonical Senior Trust Hub Supabase project.
 * Production service-role clients must target wiuiwgbablgyssuxrjho.
 * A future Senior QA project is admitted only outside production, and
 * only when an explicit server flag plus a 20-character project ref are set.
 */
export const CANONICAL_SENIOR_SUPABASE_PROJECT_REF = "wiuiwgbablgyssuxrjho";
export const CANONICAL_SENIOR_SUPABASE_URL = `https://${CANONICAL_SENIOR_SUPABASE_PROJECT_REF}.supabase.co`;

/** Server-only service-role admission for a future Senior QA project. Never a NEXT_PUBLIC flag. */
export const SENIOR_QA_SUPABASE_APPROVAL_ENV = "SENIOR_QA_SUPABASE_APPROVED";
export const SENIOR_QA_SUPABASE_PROJECT_REF_ENV = "SENIOR_QA_SUPABASE_PROJECT_REF";

const PROJECT_REF = /^[a-z0-9]{20}$/;

export function extractSupabaseProjectRef(url: string | undefined | null): string | null {
  if (!url?.trim()) return null;
  try {
    const host = new URL(url.trim()).hostname;
    const m = host.match(/^([a-z0-9]+)\.supabase\.co$/i);
    return m?.[1]?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

export function isCanonicalSeniorSupabaseUrl(url: string | undefined | null): boolean {
  return extractSupabaseProjectRef(url) === CANONICAL_SENIOR_SUPABASE_PROJECT_REF;
}

export function readSeniorQaProjectRef(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const ref = env[SENIOR_QA_SUPABASE_PROJECT_REF_ENV]?.trim().toLowerCase();
  if (!ref || !PROJECT_REF.test(ref)) return null;
  if (ref === CANONICAL_SENIOR_SUPABASE_PROJECT_REF) return null;
  return ref;
}

export function seniorQaSupabaseUrl(ref: string): string {
  return `https://${ref}.supabase.co`;
}
