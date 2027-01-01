import { beforeEach, describe, expect, it } from "vitest";
import {
  addFacilityToWorkspace,
  readFamilyWorkspace,
  updateFacilityWorkspaceAnnotation,
} from "@/components/family-workspace-storage";
import {
  listSavedFacilities,
  replaceSavedFacilities,
  saveFacility,
} from "@/lib/my-trusthub/saved-store";
import {
  handleSeniorAuthIdentity,
  rememberReleasedAccount,
  applyServerAccountPlanRelease,
  releasedAccountMatchesActive,
} from "./account-tab";
import { workspaceEligibleForCloud } from "./account-upload";
import {
  ACCOUNT_OVERFLOW_KEY,
  accountShortlistKey,
  accountStorageKey,
  accountWorkspaceKey,
  activeAccountPartition,
  clearAccountPartition,
} from "./device-partition";
import { SHORTLIST_GUEST_KEY, SHORTLIST_OWNER_KEY, WORKSPACE_GUEST_KEY } from "./types";
import { markIdentityCheckFinished, markIdentityCheckPending } from "./plan-owner";
import { clearPendingWrites } from "./pending-writes";
import { registerMySeniorCloudPush, setMySeniorStorageIdentity } from "./storage";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

function reset() {
  localStorage.clear();
  sessionStorage.clear();
  clearPendingWrites();
  setMySeniorStorageIdentity(null);
  markIdentityCheckFinished();
}

beforeEach(reset);

describe("shared-browser privacy", () => {
  it("sign-out hides account research and keeps guest research", () => {
    handleSeniorAuthIdentity(null);
    saveFacility("015009");
    handleSeniorAuthIdentity(ACCOUNT_A);
    expect(listSavedFacilities()).toContain("015009");
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toBeNull();
    saveFacility("055223");
    handleSeniorAuthIdentity(null);
    expect(listSavedFacilities()).toEqual([]);
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A))).toContain("055223");
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A))).toContain("015009");
  });

  it("account B on the same browser sees none of account A", () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    addFacilityToWorkspace("015009");
    updateFacilityWorkspaceAnnotation("015009", { notes: "A private note" });
    handleSeniorAuthIdentity(null);
    handleSeniorAuthIdentity(ACCOUNT_B);
    expect(listSavedFacilities()).not.toContain("015009");
    expect(readFamilyWorkspace().entries).toEqual([]);
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_B)) ?? "").not.toContain("015009");
    expect(localStorage.getItem(accountWorkspaceKey(ACCOUNT_B)) ?? "").not.toContain(
      "A private note",
    );
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A))).toContain("015009");
  });

  it("guest research claimed by A is not imported by B", () => {
    handleSeniorAuthIdentity(null);
    saveFacility("015009");
    handleSeniorAuthIdentity(ACCOUNT_A);
    expect(listSavedFacilities()).toContain("015009");
    handleSeniorAuthIdentity(null);
    handleSeniorAuthIdentity(ACCOUNT_B);
    expect(listSavedFacilities()).not.toContain("015009");
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toBeNull();
  });

  it("unlabelled older research stays on the device and is not uploaded", () => {
    const pushed: string[] = [];
    registerMySeniorCloudPush((_userId, state) => {
      pushed.push(JSON.stringify(state));
    });
    localStorage.setItem(SHORTLIST_GUEST_KEY, JSON.stringify(["015009"]));
    handleSeniorAuthIdentity(ACCOUNT_B);
    expect(listSavedFacilities()).not.toContain("015009");
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toContain("015009");
    expect(workspaceEligibleForCloud(undefined, ACCOUNT_B)).toBe(false);
    expect(pushed.some((body) => body.includes("015009"))).toBe(false);
    registerMySeniorCloudPush(null);
  });

  it("claim writes the account copy before removing the guest key", () => {
    handleSeniorAuthIdentity(null);
    saveFacility("015009");
    const writes: string[] = [];
    const originalSet = Storage.prototype.setItem;
    const originalRemove = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      writes.push(`set:${key}`);
      return originalSet.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key: string) {
      writes.push(`remove:${key}`);
      return originalRemove.call(this, key);
    };
    handleSeniorAuthIdentity(ACCOUNT_A);
    const accountWrite = writes.findIndex(
      (entry) =>
        entry === `set:${accountShortlistKey(ACCOUNT_A)}` ||
        entry === `set:${accountStorageKey(ACCOUNT_A)}`,
    );
    const guestRemove = writes.findIndex((entry) => entry === `remove:${SHORTLIST_GUEST_KEY}`);
    expect(accountWrite).toBeGreaterThanOrEqual(0);
    expect(guestRemove).toBeGreaterThanOrEqual(0);
    expect(accountWrite).toBeLessThan(guestRemove);
    Storage.prototype.setItem = originalSet;
    Storage.prototype.removeItem = originalRemove;
  });

  it("overflow stays on the account key", () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    for (let i = 0; i < 10; i += 1) saveFacility(String(100000 + i));
    handleSeniorAuthIdentity(null);
    saveFacility("015009");
    handleSeniorAuthIdentity(ACCOUNT_A);
    const overflowKey = `${ACCOUNT_OVERFLOW_KEY}:user:${ACCOUNT_A}`;
    expect(localStorage.getItem(overflowKey)).toContain("015009");
    expect(localStorage.getItem(ACCOUNT_OVERFLOW_KEY)).toBeNull();
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY) ?? "").toBe("");
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A)) ?? "").not.toContain("015009");
  });

  it("email is rejected as a partition id", () => {
    expect(() => accountStorageKey("person@example.com")).toThrow(/partition_rejected/);
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    handleSeniorAuthIdentity("person@example.com");
    expect(activeAccountPartition()).toBeNull();
    expect(listSavedFacilities()).not.toContain("015009");
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A))).toContain("015009");
  });

  it("release cookie hides the account partition in the other tab", () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    rememberReleasedAccount(ACCOUNT_A);
    let cleared = false;
    expect(
      applyServerAccountPlanRelease("sth-account-plan-release=1", () => {
        cleared = true;
      }),
    ).toBe(true);
    expect(cleared).toBe(true);
    expect(releasedAccountMatchesActive()).toBe(true);
    handleSeniorAuthIdentity(null);
    expect(activeAccountPartition()).toBeNull();
    expect(listSavedFacilities()).not.toContain("015009");
    expect(
      applyServerAccountPlanRelease("", () => {
        cleared = false;
      }),
    ).toBe(false);
  });

  it("delete clears only that account partition", () => {
    localStorage.setItem(SHORTLIST_GUEST_KEY, JSON.stringify(["155805"]));
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    handleSeniorAuthIdentity(ACCOUNT_B);
    saveFacility("055223");
    clearAccountPartition(localStorage, ACCOUNT_A);
    handleSeniorAuthIdentity(ACCOUNT_A);
    expect(listSavedFacilities()).not.toContain("015009");
    handleSeniorAuthIdentity(ACCOUNT_B);
    expect(listSavedFacilities()).toContain("055223");
    handleSeniorAuthIdentity(null);
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toContain("155805");
  });

  it("a pending-tab save stays off the guest key and follows account A", () => {
    sessionStorage.clear();
    clearPendingWrites();
    setMySeniorStorageIdentity(null);
    markIdentityCheckPending();
    saveFacility("015009");
    addFacilityToWorkspace("015009");
    updateFacilityWorkspaceAnnotation("015009", { notes: "Pending tab note" });
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toBeNull();
    expect(localStorage.getItem(WORKSPACE_GUEST_KEY)).toBeNull();
    handleSeniorAuthIdentity(ACCOUNT_A);
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toBeNull();
    expect(localStorage.getItem(WORKSPACE_GUEST_KEY)).toBeNull();
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A))).toContain("015009");
    expect(localStorage.getItem(accountWorkspaceKey(ACCOUNT_A))).toContain("Pending tab note");
    expect(listSavedFacilities()).toContain("015009");
    expect(readFamilyWorkspace().entries[0]?.notes).toBe("Pending tab note");
    handleSeniorAuthIdentity(null);
    expect(listSavedFacilities()).not.toContain("015009");
    expect(readFamilyWorkspace().entries).toEqual([]);
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY) ?? "").not.toContain("015009");
    expect(localStorage.getItem(WORKSPACE_GUEST_KEY) ?? "").not.toContain("Pending tab note");
  });

  it("pending-window reads return the current guest snapshot", () => {
    handleSeniorAuthIdentity(null);
    saveFacility("155805");
    saveFacility("055223");
    addFacilityToWorkspace("155805");
    updateFacilityWorkspaceAnnotation("155805", { notes: "guest note keep" });
    sessionStorage.clear();
    clearPendingWrites();
    setMySeniorStorageIdentity(null);
    markIdentityCheckPending();
    expect(listSavedFacilities()).toEqual(["155805", "055223"]);
    expect(readFamilyWorkspace().entries[0]?.notes).toBe("guest note keep");
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toContain("155805");
    expect(localStorage.getItem(WORKSPACE_GUEST_KEY)).toContain("guest note keep");
  });

  it("a pending guest save keeps existing guest shortlist order and notes", () => {
    handleSeniorAuthIdentity(null);
    saveFacility("155805");
    saveFacility("055223");
    addFacilityToWorkspace("155805");
    updateFacilityWorkspaceAnnotation("155805", { notes: "guest note keep" });
    sessionStorage.clear();
    clearPendingWrites();
    setMySeniorStorageIdentity(null);
    markIdentityCheckPending();
    saveFacility("015009");
    addFacilityToWorkspace("015009");
    updateFacilityWorkspaceAnnotation("015009", { notes: "pending note" });
    expect(listSavedFacilities()).toEqual(["155805", "055223", "015009"]);
    expect(readFamilyWorkspace().entries.find((entry) => entry.id === "155805")?.notes).toBe(
      "guest note keep",
    );
    handleSeniorAuthIdentity(null);
    expect(listSavedFacilities()).toEqual(["155805", "055223", "015009"]);
    expect(JSON.parse(localStorage.getItem(SHORTLIST_GUEST_KEY) ?? "[]")).toEqual([
      "155805",
      "055223",
      "015009",
    ]);
    const entries = readFamilyWorkspace().entries;
    expect(entries.find((entry) => entry.id === "155805")?.notes).toBe("guest note keep");
    expect(entries.find((entry) => entry.id === "015009")?.notes).toBe("pending note");
  });

  it("a shortlist page toggle during the pending window is queued and kept", () => {
    handleSeniorAuthIdentity(null);
    saveFacility("155805");
    sessionStorage.clear();
    clearPendingWrites();
    setMySeniorStorageIdentity(null);
    markIdentityCheckPending();
    expect(replaceSavedFacilities(["155805", "015009"])).toBe(true);
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toBe(JSON.stringify(["155805"]));
    expect(listSavedFacilities()).toEqual(["155805", "015009"]);
    handleSeniorAuthIdentity(null);
    expect(listSavedFacilities()).toEqual(["155805", "015009"]);
  });

  it("a pending guest flush merges into existing guest research", () => {
    handleSeniorAuthIdentity(null);
    saveFacility("155805");
    addFacilityToWorkspace("015009");
    updateFacilityWorkspaceAnnotation("015009", {
      notes: "Keep guest note",
      quotedAmount: 100,
      quotedCadence: "monthly",
    });
    sessionStorage.clear();
    clearPendingWrites();
    setMySeniorStorageIdentity(null);
    markIdentityCheckPending();
    saveFacility("055223");
    addFacilityToWorkspace("055223");
    updateFacilityWorkspaceAnnotation("055223", { notes: "Pending note" });
    addFacilityToWorkspace("015009");
    updateFacilityWorkspaceAnnotation("015009", { notes: "Pending wins" });
    handleSeniorAuthIdentity(null);
    expect(listSavedFacilities()).toEqual(["155805", "055223"]);
    const entries = readFamilyWorkspace().entries;
    const kept = entries.find((entry) => entry.id === "015009");
    const added = entries.find((entry) => entry.id === "055223");
    expect(kept?.notes).toBe("Pending wins");
    expect(kept?.quotedAmount).toBe(100);
    expect(kept?.quotedCadence).toBe("monthly");
    expect(added?.notes).toBe("Pending note");
  });

  it("signed-in unsave does not strip guest or unlabelled rows", () => {
    localStorage.setItem(SHORTLIST_GUEST_KEY, JSON.stringify(["155805"]));
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY)).toContain("155805");
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A)) ?? "").not.toContain("155805");
    expect(localStorage.getItem(SHORTLIST_OWNER_KEY)).toBeNull();
    expect(localStorage.getItem(WORKSPACE_GUEST_KEY)).toBeNull();
  });
});
