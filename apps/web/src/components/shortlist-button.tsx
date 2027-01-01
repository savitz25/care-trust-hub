"use client";
import { useState } from "react";
import { captureTrustEvent } from "@/lib/analytics/trusthub";
import { saveFacility } from "@/lib/my-trusthub/saved-store";

export function ShortlistButton({ ccn }: { ccn: string }) {
  const [saved, setSaved] = useState(false);
  const save = () => {
    const outcome = saveFacility(ccn);
    if (outcome === "saved" || outcome === "already_saved") {
      setSaved(true);
      captureTrustEvent("profile_saved", { surface: "shortlist", success: true });
    }
  };
  return (
    <button className="button button--secondary" type="button" onClick={save} aria-pressed={saved}>
      {saved ? "Saved" : "Save to shortlist"}
    </button>
  );
}
