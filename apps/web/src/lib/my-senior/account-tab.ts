import {
  ACCOUNT_PLAN_RELEASE_COOKIE,
  ACCOUNT_PLAN_RELEASE_ID_KEY,
} from "@/lib/my-senior/account-plan-release-cookie";
import {
  activeAccountPartition,
  clearAccountPartition,
  isOpaqueAccountId,
  rememberAccountPartition,
} from "@/lib/my-senior/device-partition";
import {
  bumpAccountEpoch,
  markIdentityCheckFinished,
  markIdentityCheckPending,
} from "@/lib/my-senior/plan-owner";
import { flushPendingAccountWrites, setMySeniorStorageIdentity } from "@/lib/my-senior/storage";
import { blockMySeniorCloudPushUntilEdit, cancelMySeniorCloudPush } from "@/lib/my-senior/sync";

export { markIdentityCheckFinished, markIdentityCheckPending };

/** Sign-out, expiry, and account change all come through here. The auth callback stays synchronous. */
export function handleSeniorAuthIdentity(nextAccountId: string | null): {
  mode: "guest" | "signed_in";
  seededFromGuest: boolean;
} {
  const previous = activeAccountPartition();
  const next = isOpaqueAccountId(nextAccountId) ? nextAccountId : null;
  const result = setMySeniorStorageIdentity(next);
  if (previous !== next) {
    cancelMySeniorCloudPush();
    bumpAccountEpoch();
  }
  rememberAccountPartition(next);
  markIdentityCheckFinished();
  flushPendingAccountWrites(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("sth-my-senior-store"));
  }
  return result;
}

/** Another tab removed the Supabase auth token. */
export function applyExternalAuthStorageEvent(
  key: string | null,
  newValue: string | null,
): boolean {
  if (!key || newValue) return false;
  if (!key.startsWith("sb-") || !key.includes("auth")) return false;
  handleSeniorAuthIdentity(null);
  return true;
}

/** The server released the account partition. The cookie is shared by every tab and holds no account id. */
export function applyServerAccountPlanRelease(
  cookieHeader: string,
  clearCookie: () => void,
): boolean {
  const marker = `${ACCOUNT_PLAN_RELEASE_COOKIE}=1`;
  const present = cookieHeader.split(";").some((part) => part.trim() === marker);
  if (!present) return false;
  clearCookie();
  return true;
}

export function rememberReleasedAccount(accountId: string): void {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(ACCOUNT_PLAN_RELEASE_ID_KEY, accountId);
  } catch {
    // The cookie still wakes other tabs. They hide only when the id matches.
  }
}

/** True when this tab is showing the partition the release named. A missing id keeps the cookie-only behavior. */
export function releasedAccountMatchesActive(): boolean {
  if (typeof localStorage === "undefined") return true;
  try {
    const id = localStorage.getItem(ACCOUNT_PLAN_RELEASE_ID_KEY);
    if (!isOpaqueAccountId(id)) return true;
    return id === activeAccountPartition();
  } catch {
    return false;
  }
}

export function clearReleasedAccountMarker(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(ACCOUNT_PLAN_RELEASE_ID_KEY);
  } catch {
    // ignore
  }
}

/** Drop the named account key. Guest research is not removed. */
export function releaseAccountPartition(accountId: string): void {
  if (!isOpaqueAccountId(accountId) || typeof localStorage === "undefined") return;
  clearAccountPartition(localStorage, accountId);
  blockMySeniorCloudPushUntilEdit();
  bumpAccountEpoch();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("sth-my-senior-store"));
  }
}
