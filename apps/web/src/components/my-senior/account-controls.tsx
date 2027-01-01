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
import { runSeniorAccountDelete } from "@/lib/my-senior/account-delete-flow";
import { loadState } from "@/lib/my-senior/storage";
import {
  markWorkspaceDeletionSeen,
  readWorkspaceGeneration,
  workspaceDeletionSeen,
} from "@/lib/my-senior/workspace-generation";
import { recreateMySeniorWorkspace } from "@/lib/my-senior/sync";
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
    try {
      const result = await runSeniorAccountDelete(() => deleteSeniorAccountAction(accountId));
      if (!result.ok) {
        if (result.error === "delete_partial") {
          markWorkspaceDeletionSeen(accountId, readWorkspaceGeneration(accountId) + 1);
          clearAccountPartition(localStorage, accountId);
          window.dispatchEvent(new Event("sth-my-senior-store"));
          setMessage(
            "Deletion was only partly completed. Cloud research was cleared, and the account was not fully deleted.",
          );
        } else {
          setMessage("This account was not deleted.");
        }
        setArmed(false);
        return;
      }
      rememberReleasedAccount(accountId);
      clearAccountPartition(localStorage, accountId);
      window.dispatchEvent(new Event("sth-my-senior-store"));
      setArmed(false);
      setMessage("Research for this account was deleted on this device.");
      setMetrics(presentSeniorAccountActivity(null));
    } catch {
      setMessage("This account was not deleted.");
      setArmed(false);
    }
  }

  async function onRecreate() {
    if (!accountId) return;
    const result = await recreateMySeniorWorkspace(accountId);
    setMessage(
      result === "ok"
        ? "A new workspace was started for this account."
        : "A new workspace was not started.",
    );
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
        {workspaceDeletionSeen(accountId) ? (
          <button
            className="button button--secondary"
            type="button"
            onClick={() => void onRecreate()}
          >
            Start a new workspace
          </button>
        ) : null}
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
