/**
 * Device Save for CMS facility profiles.
 *
 * Guest research stays on "care-public-shortlist-v1": an array of CMS CCNs,
 * at most ten. Signed-in research stays on care-public-shortlist-v1:user:{uuid}.
 * Sign-out hides the account key and does not delete guest research.
 * While auth is pending, writes are held and never land on the guest key.
 */
import { activeAccountPartition } from "@/lib/my-senior/device-partition";
import { identityWritesHeld, queuePendingShortlist } from "@/lib/my-senior/pending-writes";
import {
  parseShortlist,
  readAccountShortlist,
  readGuestShortlist,
  writeAccountShortlist,
  writeAccountUpdatedAt,
  writeGuestShortlist,
} from "@/lib/my-senior/session-storage";
import { notifySeniorStoreChange } from "@/lib/my-senior/storage";
import { SAVED_MAX, SHORTLIST_GUEST_KEY, nowIso } from "@/lib/my-senior/types";

export const SAVED_STORAGE_KEY = SHORTLIST_GUEST_KEY;
export const SAVED_CHANGE_EVENT = "care-public-shortlist-change";
export { SAVED_MAX };
const CCN = /^[A-Z0-9]{6}$/;

function read(): string[] {
  try {
    const accountId = activeAccountPartition();
    if (accountId) return readAccountShortlist(accountId);
    return readGuestShortlist();
  } catch {
    return [];
  }
}

function write(ccns: string[]): boolean {
  try {
    if (identityWritesHeld()) {
      queuePendingShortlist(ccns);
      notifySeniorStoreChange({ skipCloudPush: true });
      return true;
    }
    const accountId = activeAccountPartition();
    if (accountId) {
      const ok =
        writeAccountShortlist(accountId, ccns) && writeAccountUpdatedAt(accountId, nowIso());
      if (ok) notifySeniorStoreChange();
      return ok;
    }
    const ok = writeGuestShortlist(ccns);
    if (ok) notifySeniorStoreChange({ skipCloudPush: true });
    return ok;
  } catch {
    return false;
  }
}

export function listSavedFacilities(): string[] {
  return read();
}
export function isFacilitySaved(ccn: string): boolean {
  return read().includes(ccn);
}
export type SaveResult = "saved" | "already_saved" | "full" | "invalid" | "unavailable";
/** Idempotent. A full list is reported, never silently trimmed. */
export function saveFacility(ccn: string): SaveResult {
  if (!CCN.test(ccn)) return "invalid";
  const current = read();
  if (current.includes(ccn)) return "already_saved";
  if (current.length >= SAVED_MAX) return "full";
  return write([...current, ccn]) ? "saved" : "unavailable";
}
export function unsaveFacility(ccn: string): boolean {
  const current = read();
  return !current.includes(ccn) || write(current.filter((item) => item !== ccn));
}

/** Re-read storage at write time and add or remove only this CCN. */
export function toggleSavedFacility(ccn: string): SaveResult | "removed" {
  if (read().includes(ccn)) return unsaveFacility(ccn) ? "removed" : "unavailable";
  return saveFacility(ccn);
}

export function replaceSavedFacilities(ccns: string[]): boolean {
  return write(parseShortlist(JSON.stringify(ccns)));
}
