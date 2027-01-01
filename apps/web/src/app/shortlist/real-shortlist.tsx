"use client";
import { useEffect, useMemo, useState } from "react";
import type { CareProviderSearchResult } from "@/server/care/types";
import { RealProviderCard } from "@/components/real-provider";
import {
  listSavedFacilities,
  toggleSavedFacility,
  unsaveFacility,
} from "@/lib/my-trusthub/saved-store";

type SavedFacilityDetail = {
  ccn: string;
  providerName: string;
  href: string;
};

function fallbackFacilityHref(ccn: string) {
  return `/facility/cms/${ccn}/facility`;
}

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
  const [details, setDetails] = useState<Record<string, SavedFacilityDetail>>({});
  const [lookup, setLookup] = useState<{ key: string; failed: boolean }>({
    key: "",
    failed: false,
  });
  const selectedKey = selected.join(",");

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
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("sth-my-senior-store", refresh);
      window.removeEventListener("care-public-shortlist-change", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  useEffect(() => {
    if (!selectedKey) return;
    const controller = new AbortController();
    void fetch(`/api/shortlist/facilities?ccns=${encodeURIComponent(selectedKey)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("lookup_failed");
        const body = (await response.json()) as { facilities?: SavedFacilityDetail[] };
        const next: Record<string, SavedFacilityDetail> = {};
        for (const facility of body.facilities ?? []) {
          if (facility?.ccn && facility.providerName && facility.href)
            next[facility.ccn] = facility;
        }
        setDetails(next);
        setLookup({ key: selectedKey, failed: false });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setLookup({ key: selectedKey, failed: true });
      });
    return () => controller.abort();
  }, [selectedKey]);

  const toggle = (ccn: string) => {
    toggleSavedFacility(ccn);
    setSelected(listSavedFacilities());
  };
  const remove = (ccn: string) => {
    unsaveFacility(ccn);
    setSelected(listSavedFacilities());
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
            {selected.length} saved {selected.length === 1 ? "facility" : "facilities"}. Only public
            CMS provider IDs are stored in this browser.
          </p>
          <ul className="shortlist-saved-list">
            {selected.map((ccn) => {
              const detail = details[ccn];
              const candidate = selectedCandidates.find((item) => item.ccn === ccn);
              const name = detail?.providerName ?? candidate?.providerName;
              const href = detail?.href ?? candidateHref(candidate) ?? fallbackFacilityHref(ccn);
              const failed = !name && lookup.key === selectedKey && lookup.failed;
              return (
                <li key={ccn} data-saved-ccn={ccn}>
                  {name ? (
                    <a href={href}>
                      <strong>{name}</strong>
                    </a>
                  ) : failed ? (
                    <p>
                      Couldn&apos;t load details for this facility. <a href={href}>CMS ID {ccn}</a>
                    </p>
                  ) : (
                    <p>
                      Loading details for CMS ID {ccn}. <a href={href}>Open facility</a>
                    </p>
                  )}
                  <button
                    className="button button--secondary"
                    type="button"
                    onClick={() => remove(ccn)}
                  >
                    Remove {name ?? ccn}
                  </button>
                </li>
              );
            })}
          </ul>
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

function candidateHref(candidate: CareProviderSearchResult | undefined) {
  if (!candidate) return null;
  return `/facility/cms/${candidate.ccn}/facility`;
}
