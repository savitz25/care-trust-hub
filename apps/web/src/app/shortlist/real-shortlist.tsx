"use client";
import { useEffect, useMemo, useState } from "react";
import type { CareProviderSearchResult } from "@/server/care/types";
import { RealProviderCard } from "@/components/real-provider";
import { listSavedFacilities, replaceSavedFacilities } from "@/lib/my-trusthub/saved-store";

export function RealShortlistWorkspace({
  candidates,
  submittedNames,
}: {
  candidates: CareProviderSearchResult[];
  submittedNames: string[];
}) {
  // Keep the first server and client render identical. Browser storage is read
  // only after mount so a saved list cannot trigger React hydration error #418.
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => {
    const refresh = () => {
      const next = listSavedFacilities();
      setSelected((current) =>
        current.length === next.length && current.every((ccn, index) => ccn === next[index])
          ? current
          : next,
      );
    };
    refresh();
    window.addEventListener("sth-my-senior-store", refresh);
    window.addEventListener("care-public-shortlist-change", refresh);
    return () => {
      window.removeEventListener("sth-my-senior-store", refresh);
      window.removeEventListener("care-public-shortlist-change", refresh);
    };
  }, []);
  const toggle = (ccn: string) => {
    const next = selected.includes(ccn)
      ? selected.filter((item) => item !== ccn)
      : selected.length < 10
        ? [...selected, ccn]
        : selected;
    setSelected(next);
    replaceSavedFacilities(next);
  };
  const compare = selected.slice(0, 3).join(",");
  const selectedCandidates = useMemo(
    () => candidates.filter((item) => selected.includes(item.ccn)),
    [candidates, selected],
  );
  return (
    <>
      {submittedNames.length > 0 && (
        <div className="match-summary" aria-live="polite">
          <strong>{candidates.length} possible CMS matches</strong>
          <span>
            Confirm each facility by name, city, state, and CMS ID. Similar names are never silently
            matched.
          </span>
        </div>
      )}
      {submittedNames.length > 0 && candidates.length === 0 && (
        <div className="empty-state">
          <h2>No candidate matched</h2>
          <p>Try part of the facility name or add its city and state.</p>
        </div>
      )}
      <div className="matched-list">
        {candidates.map((provider) => (
          <div className="selectable-result" key={provider.ccn}>
            <label className="compare-check">
              <input
                type="checkbox"
                checked={selected.includes(provider.ccn)}
                onChange={() => toggle(provider.ccn)}
                disabled={!selected.includes(provider.ccn) && selected.length >= 10}
              />
              <span>
                Confirm {provider.providerName}, {provider.location.city}, {provider.location.state}{" "}
                — CMS ID {provider.ccn}
              </span>
            </label>
            <RealProviderCard provider={provider} compareCcns={selected.slice(0, 2)} />
          </div>
        ))}
      </div>
      {selected.length > 0 && (
        <section className="shortlist-overview" aria-labelledby="saved-title">
          <h2 id="saved-title">Your shortlist</h2>
          <p>
            {selected.length} confirmed facilities. Only public CMS provider IDs are stored in this
            browser.
          </p>
          {selectedCandidates.map((provider) => (
            <p key={provider.ccn}>
              <strong>{provider.providerName}</strong> — {provider.location.city},{" "}
              {provider.location.state}
            </p>
          ))}
          <div className="facility-card__actions">
            {selected.length >= 2 && (
              <a className="button button--primary" href={`/compare?real=${compare}`}>
                Compare up to 3
              </a>
            )}
            <a className="button button--secondary" href={`/research?real=${selected.join(",")}`}>
              Create research summary
            </a>
          </div>
        </section>
      )}
    </>
  );
}
