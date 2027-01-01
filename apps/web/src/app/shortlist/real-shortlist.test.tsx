import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { listSavedFacilities, saveFacility } from "@/lib/my-trusthub/saved-store";
import { RealShortlistWorkspace } from "./real-shortlist";

describe("shortlist hydration-safe saved state", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("does not read browser storage during the initial render", () => {
    const source = readFileSync(resolve(__dirname, "real-shortlist.tsx"), "utf8");
    expect(source).toContain("useState<string[]>([])");
    expect(source).not.toMatch(/useState<string\[]>\(\(\) =>/);
    expect(source).toContain("replaceSavedFacilities(next)");
  });

  it("loads saved facilities after mount without wiping device storage", async () => {
    expect(saveFacility("015009")).toBe("saved");
    render(<RealShortlistWorkspace candidates={[]} submittedNames={[]} />);
    await waitFor(() => {
      expect(screen.getByText(/1 confirmed facilities/)).toBeInTheDocument();
    });
    expect(listSavedFacilities()).toEqual(["015009"]);
  });
});
