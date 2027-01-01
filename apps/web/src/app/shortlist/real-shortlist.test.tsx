import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  listSavedFacilities,
  saveFacility,
  SAVED_STORAGE_KEY,
} from "@/lib/my-trusthub/saved-store";
import { RealShortlistWorkspace } from "./real-shortlist";

describe("shortlist hydration-safe saved state", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("does not read browser storage during the initial render", () => {
    const source = readFileSync(resolve(__dirname, "real-shortlist.tsx"), "utf8");
    expect(source).toContain("useState<string[]>([])");
    expect(source).not.toMatch(/useState<string\[]>\(\(\) =>/);
    expect(source).toContain("toggleSavedFacility(ccn)");
    expect(source).toContain('window.addEventListener("storage", refresh)');
  });

  it("loads saved facilities after mount without wiping device storage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          facilities: [
            {
              ccn: "015009",
              providerName: "BURNS NURSING HOME, INC.",
              href: "/facility/cms/015009/burns-nursing-home-inc",
            },
          ],
        }),
      ),
    );
    expect(saveFacility("015009")).toBe("saved");
    render(<RealShortlistWorkspace candidates={[]} submittedNames={[]} />);
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "BURNS NURSING HOME, INC." })).toHaveAttribute(
        "href",
        "/facility/cms/015009/burns-nursing-home-inc",
      );
    });
    expect(listSavedFacilities()).toEqual(["015009"]);
  });

  it("keeps a facility saved in another tab when a stale tab removes a different item", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ facilities: [] })),
    );
    expect(saveFacility("015009")).toBe("saved");
    render(<RealShortlistWorkspace candidates={[]} submittedNames={[]} />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove 015009" })).toBeInTheDocument();
    });

    localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(["015009", "055223"]));
    fireEvent.click(screen.getByRole("button", { name: "Remove 015009" }));
    expect(listSavedFacilities()).toEqual(["055223"]);
  });

  it("re-syncs the displayed list when another tab writes storage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ facilities: [] })),
    );
    render(<RealShortlistWorkspace candidates={[]} submittedNames={[]} />);
    localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(["055223"]));
    window.dispatchEvent(new StorageEvent("storage", { key: SAVED_STORAGE_KEY }));
    await waitFor(() => {
      expect(screen.getByText(/CMS ID 055223/)).toBeInTheDocument();
    });
  });

  it("removes one saved facility without clearing the rest", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          facilities: [
            {
              ccn: "015009",
              providerName: "BURNS NURSING HOME, INC.",
              href: "/facility/cms/015009/burns-nursing-home-inc",
            },
            {
              ccn: "055223",
              providerName: "SAN JACINTO VALLEY POST ACUTE",
              href: "/facility/cms/055223/san-jacinto-valley-post-acute",
            },
          ],
        }),
      ),
    );
    saveFacility("015009");
    saveFacility("055223");
    render(<RealShortlistWorkspace candidates={[]} submittedNames={[]} />);
    await waitFor(() => {
      expect(
        screen.getByRole("link", { name: "SAN JACINTO VALLEY POST ACUTE" }),
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove SAN JACINTO VALLEY POST ACUTE" }));
    expect(listSavedFacilities()).toEqual(["015009"]);
    expect(
      screen.queryByRole("link", { name: "SAN JACINTO VALLEY POST ACUTE" }),
    ).not.toBeInTheDocument();
  });

  it("shows a lookup-failure message with the facility id link and remove button", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network");
      }),
    );
    saveFacility("015009");
    render(<RealShortlistWorkspace candidates={[]} submittedNames={[]} />);
    await waitFor(() => {
      expect(screen.getByText(/Couldn't load details for this facility/)).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: "CMS ID 015009" })).toHaveAttribute(
      "href",
      "/facility/cms/015009/facility",
    );
    expect(screen.getByRole("button", { name: "Remove 015009" })).toBeInTheDocument();
  });
});
