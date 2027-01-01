"use client";
import { useSyncExternalStore } from "react";
import { captureTrustEvent } from "@/lib/analytics/trusthub";
import {
  SAVED_CHANGE_EVENT,
  isFacilitySaved,
  toggleSavedFacility,
} from "@/lib/my-trusthub/saved-store";

function subscribeSaved(onChange: () => void) {
  window.addEventListener(SAVED_CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  window.addEventListener("sth-my-senior-store", onChange);
  return () => {
    window.removeEventListener(SAVED_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
    window.removeEventListener("sth-my-senior-store", onChange);
  };
}

export function ShortlistButton({ ccn }: { ccn: string }) {
  const saved = useSyncExternalStore(
    subscribeSaved,
    () => isFacilitySaved(ccn),
    () => false,
  );
  const toggle = () => {
    const outcome = toggleSavedFacility(ccn);
    if (outcome === "saved" || outcome === "already_saved") {
      captureTrustEvent("profile_saved", { surface: "shortlist", success: true });
    } else if (outcome === "removed") {
      captureTrustEvent("profile_unsaved", { surface: "shortlist", success: true });
    }
  };
  return (
    <button
      className="button button--secondary"
      type="button"
      onClick={toggle}
      aria-pressed={saved}
      data-shortlist-save={saved ? "saved" : "unsaved"}
    >
      {saved ? "Saved" : "Save to shortlist"}
    </button>
  );
}
