import { beforeEach, describe, expect, it } from "vitest";
import { saveFacility, listSavedFacilities, unsaveFacility } from "@/lib/my-trusthub/saved-store";
import { presentSeniorAccountActivity, countFromResult } from "./account-activity";
import { firstExportReadError } from "./account-data";
import { handleSeniorAuthIdentity } from "./account-tab";
import {
  accountFlightApplies,
  captureAccountFlight,
  cloudTableAbsent,
  cloudWriteDecision,
  workspaceEligibleForCloud,
} from "./account-upload";
import { accountShortlistKey, clearAccountPartition } from "./device-partition";
import { markIdentityCheckFinished } from "./plan-owner";
import { clearPendingWrites } from "./pending-writes";
import { loadState, saveState, setMySeniorStorageIdentity } from "./storage";
import { SHORTLIST_GUEST_KEY } from "./types";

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

describe("account runtime", () => {
  it("sign-out while a save is in flight does not copy A onto the guest key", () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    const held = loadState();
    handleSeniorAuthIdentity(null);
    const saved = saveState(held);
    expect(saved).toEqual({ ok: false, error: "account_mismatch" });
    expect(localStorage.getItem(SHORTLIST_GUEST_KEY) ?? "").not.toContain("015009");
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A))).toContain("015009");
  });

  it("late sign-in after sign-out does not restore A", () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    const started = captureAccountFlight();
    handleSeniorAuthIdentity(null);
    expect(accountFlightApplies(started)).toBe(false);
    if (accountFlightApplies(started)) handleSeniorAuthIdentity(ACCOUNT_A);
    expect(listSavedFacilities()).not.toContain("015009");
    expect(sessionStorage.getItem("sth-active-account-partition")).toBeNull();
  });

  it("family workspace notes are partitioned by account", () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    handleSeniorAuthIdentity(ACCOUNT_B);
    expect(listSavedFacilities()).not.toContain("015009");
    saveFacility("055223");
    handleSeniorAuthIdentity(ACCOUNT_A);
    expect(listSavedFacilities()).toContain("015009");
    expect(listSavedFacilities()).not.toContain("055223");
  });

  it("export and delete decisions stay on the signed-in account", () => {
    expect(cloudWriteDecision(null, ACCOUNT_A)).toEqual({ ok: false, error: "Sign in required" });
    expect(cloudWriteDecision(ACCOUNT_A, ACCOUNT_B)).toEqual({
      ok: false,
      error: "account_mismatch",
    });
    expect(cloudWriteDecision(ACCOUNT_A, ACCOUNT_A)).toEqual({ ok: true });
    expect(workspaceEligibleForCloud("guest", ACCOUNT_A)).toBe(false);
    expect(workspaceEligibleForCloud(ACCOUNT_A, ACCOUNT_A)).toBe(true);
    const absent = firstExportReadError([
      {
        label: "workspace",
        error: { code: "PGRST205", message: "schema cache wiuiwgbablgyssuxrjho" },
      },
    ]);
    expect(absent).toBeNull();
    const failed = firstExportReadError([
      { label: "workspace", error: { code: "42501", message: "secret host wiuiwgbablgyssuxrjho" } },
    ]);
    expect(failed?.message).toBe("export_read_failed");
    expect(failed?.message.includes("wiuiwgbablgyssuxrjho")).toBe(false);
    expect(cloudTableAbsent({ code: "42P01", message: "relation does not exist" })).toBe(true);
  });

  it("failed activity counts are unavailable and never zero", () => {
    const metrics = presentSeniorAccountActivity({
      shortlist: null,
      workspace: 0,
      notes: 1.5,
    });
    const shortlist = metrics.find((metric) => metric.id === "shortlist");
    const workspace = metrics.find((metric) => metric.id === "workspace");
    const notes = metrics.find((metric) => metric.id === "notes");
    expect(shortlist?.status).toBe("unavailable");
    expect(workspace?.status).toBe("counted");
    if (workspace?.status === "counted") expect(workspace.value).toBe(0);
    expect(notes?.status).toBe("unavailable");
    expect(countFromResult({ error: new Error("hidden"), count: 0 })).toBeNull();
  });

  it("local export contains the signed-in account and delete removes only that key", () => {
    handleSeniorAuthIdentity(ACCOUNT_A);
    saveFacility("015009");
    const exported = JSON.stringify({ local: loadState() });
    expect(exported.includes("015009")).toBe(true);
    handleSeniorAuthIdentity(null);
    handleSeniorAuthIdentity(ACCOUNT_B);
    saveFacility("055223");
    const exportedB = JSON.stringify({ local: loadState() });
    expect(exportedB.includes("015009")).toBe(false);
    clearAccountPartition(localStorage, ACCOUNT_A);
    expect(localStorage.getItem(accountShortlistKey(ACCOUNT_A))).toBeNull();
    expect(listSavedFacilities()).toContain("055223");
    unsaveFacility("055223");
  });
});
