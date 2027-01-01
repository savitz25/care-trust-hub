"use client";

import { FormEvent, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useMySenior } from "@/components/my-senior/my-senior-provider";
import { AccountControls } from "@/components/my-senior/account-controls";
import { listSavedFacilities, saveFacility } from "@/lib/my-trusthub/saved-store";
import { familyWorkspaceCount, readFamilyWorkspace } from "@/components/family-workspace-storage";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

function subscribe(onChange: () => void) {
  window.addEventListener("sth-my-senior-store", onChange);
  window.addEventListener("care-public-shortlist-change", onChange);
  window.addEventListener("sth-family-workspace", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("sth-my-senior-store", onChange);
    window.removeEventListener("care-public-shortlist-change", onChange);
    window.removeEventListener("sth-family-workspace", onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function GuestSeniorHq() {
  const { user, loading, configured, missingEnv, workspaceStorage, signOutLocal } = useMySenior();
  const shortlistKey = useSyncExternalStore(
    subscribe,
    () => listSavedFacilities().join(","),
    () => "",
  );
  const shortlist = shortlistKey ? shortlistKey.split(",") : [];
  const workspaceCount = useSyncExternalStore(subscribe, familyWorkspaceCount, () => 0);
  const notes = useSyncExternalStore(
    subscribe,
    () =>
      readFamilyWorkspace()
        .entries.map((entry) => entry.notes)
        .filter(Boolean)
        .join(" | "),
    () => "",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ccn, setCcn] = useState("");
  const [message, setMessage] = useState<string | null>(
    configured
      ? null
      : `Signed-in accounts need ${missingEnv.join(", ") || "NEXT_PUBLIC_SUPABASE_URL"}. Guest research stays on this device.`,
  );

  async function onMagicLink(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/auth/magic-link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, next: "/my-senior" }),
    });
    const body = (await response.json()) as { error?: string; missingEnv?: string[] };
    if (!response.ok) {
      setMessage(
        body.missingEnv?.length
          ? `Sign-in needs ${body.missingEnv.join(", ")}.`
          : (body.error ?? "Could not send the sign-in link."),
      );
      return;
    }
    setMessage("Check your email for the sign-in link.");
  }

  async function onPassword(event: FormEvent) {
    event.preventDefault();
    const supabase = createBrowserSupabaseClient();
    if (!supabase) {
      setMessage(`Sign-in needs ${missingEnv.join(", ")}.`);
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setMessage(error ? "Could not sign in." : "Signed in.");
  }

  return (
    <div>
      <p>
        {loading
          ? "Checking this browser for a signed-in account."
          : user
            ? "Signed in. Research for this account stays on this account key."
            : "Guest mode. Research stays on this device."}
      </p>
      <p>
        Sync status: {workspaceStorage.syncStatus}. Cloud sync stays on this device when the
        workspace table is missing.
      </p>
      {!configured ? (
        <p role="status">
          Guest mode is on because these environment names are missing:{" "}
          {missingEnv.join(", ") || "NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY"}.
        </p>
      ) : null}
      <section aria-labelledby="saved-facilities-heading">
        <h2 id="saved-facilities-heading">Saved facilities</h2>
        {shortlist.length === 0 ? (
          <p>No saved facilities in this view.</p>
        ) : (
          <ul>
            {shortlist.map((savedCcn) => (
              <li key={savedCcn} data-saved-ccn={savedCcn}>
                {savedCcn}
              </li>
            ))}
          </ul>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const outcome = saveFacility(ccn.trim().toUpperCase());
            setMessage(
              outcome === "saved" || outcome === "already_saved"
                ? "Saved on this device."
                : "Could not save that CMS ID.",
            );
          }}
        >
          <label htmlFor="senior-save-ccn">
            CMS ID
            <input
              id="senior-save-ccn"
              name="ccn"
              value={ccn}
              onChange={(event) => setCcn(event.target.value)}
            />
          </label>
          <button className="button button--secondary" type="submit">
            Save facility
          </button>
        </form>
      </section>
      <section aria-labelledby="workspace-heading">
        <h2 id="workspace-heading">Family Workspace</h2>
        <p>
          {workspaceCount} facilities.{" "}
          <Link href="/workspace">Open Family Comparison Workspace</Link>
        </p>
        {notes ? <p data-private-notes="">{notes}</p> : <p>No private notes in this view.</p>}
      </section>
      {user ? (
        <>
          <AccountControls />
          <button
            className="button button--secondary"
            type="button"
            onClick={() => void signOutLocal()}
          >
            Sign out
          </button>
        </>
      ) : (
        <form onSubmit={(event) => void onMagicLink(event)}>
          <label htmlFor="senior-account-email">
            Email
            <input
              id="senior-account-email"
              className="senior-account-email"
              name="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <button className="button button--primary" type="submit" disabled={!configured}>
            Email a sign-in link
          </button>
          <label htmlFor="senior-account-password">
            Password
            <input
              id="senior-account-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button
            className="button button--secondary"
            type="button"
            disabled={!configured}
            onClick={(event) => void onPassword(event)}
          >
            Sign in
          </button>
        </form>
      )}
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
