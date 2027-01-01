"use client";

import { useEffect, useState } from "react";
import {
  deleteSeniorAccountAction,
  exportSeniorAccountAction,
  seniorAccountActivityAction,
} from "@/actions/account";
import {
  presentSeniorAccountActivity,
  type ActivityMetric,
} from "@/lib/my-senior/account-activity";
import { rememberReleasedAccount } from "@/lib/my-senior/account-tab";
import { clearAccountPartition, isOpaqueAccountId } from "@/lib/my-senior/device-partition";
import { bumpAccountEpoch } from "@/lib/my-senior/plan-owner";
import { loadState } from "@/lib/my-senior/storage";
import {
  finishMySeniorCloudPushDelete,
  quiesceMySeniorCloudPushForDelete,
} from "@/lib/my-senior/sync";
import { useMySenior } from "@/components/my-senior/my-senior-provider";

export function AccountControls() {
  const { user } = useMySenior();
  const accountId = isOpaqueAccountId(user?.id) ? user.id : null;
  const [armed, setArmed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<ActivityMetric[] | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void seniorAccountActivityAction(accountId).then((result) => {
      if (cancelled) return;
      setMetrics(presentSeniorAccountActivity(result.ok ? result.counts : null));
    });
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  if (!accountId) return null;

  async function onExport() {
    if (!accountId) return;
    const cloud = await exportSeniorAccountAction(accountId);
    const body = {
      exportedAt: new Date().toISOString(),
      local: loadState(),
      cloud,
    };
    const blob = new Blob([JSON.stringify(body, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "my-senior-account.json";
    link.click();
    URL.revokeObjectURL(url);
    setMessage(
      cloud.ok ? "Export downloaded for this account." : "Export saved this device copy only.",
    );
  }

  async function onDelete() {
    if (!accountId) return;
    bumpAccountEpoch();
    await quiesceMySeniorCloudPushForDelete();
    const result = await deleteSeniorAccountAction(accountId);
    finishMySeniorCloudPushDelete();
    if (!result.ok) {
      setMessage("This account was not deleted.");
      setArmed(false);
      return;
    }
    rememberReleasedAccount(accountId);
    clearAccountPartition(localStorage, accountId);
    window.dispatchEvent(new Event("sth-my-senior-store"));
    setArmed(false);
    setMessage("Research for this account was deleted on this device.");
    setMetrics(presentSeniorAccountActivity(null));
  }

  return (
    <section className="editorial-note" aria-label="Senior account">
      <h2>This Senior account</h2>
      <p>
        Export and delete apply to the signed-in account. Guest research on this device stays in
        place.
      </p>
      {metrics ? (
        <ul>
          {metrics.map((metric) => (
            <li key={metric.id}>
              {metric.label}: {metric.status === "counted" ? metric.value : "Unavailable"}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="facility-card__actions">
        <button className="button button--secondary" type="button" onClick={() => void onExport()}>
          Export account
        </button>
        {armed ? (
          <button
            className="button button--secondary"
            type="button"
            onClick={() => void onDelete()}
          >
            Confirm delete
          </button>
        ) : (
          <button className="button button--quiet" type="button" onClick={() => setArmed(true)}>
            Delete account research
          </button>
        )}
      </div>
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}
