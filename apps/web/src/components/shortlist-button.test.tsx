import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { listSavedFacilities, saveFacility } from "@/lib/my-trusthub/saved-store";
import { ShortlistButton } from "./shortlist-button";

describe("Save to shortlist", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("saves the facility to the same store the shortlist reads and shows Saved", () => {
    render(<ShortlistButton ccn="015009" />);
    const button = screen.getByRole("button", { name: "Save to shortlist" });
    fireEvent.click(button);
    expect(listSavedFacilities()).toEqual(["015009"]);
    expect(screen.getByRole("button", { name: "Saved" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows Saved when the facility is already in the shortlist store", () => {
    saveFacility("015009");
    render(<ShortlistButton ccn="015009" />);
    expect(screen.getByRole("button", { name: "Saved" })).toHaveAttribute(
      "data-shortlist-save",
      "saved",
    );
  });

  it("re-reads storage and removes only this facility when Saved is clicked again", () => {
    saveFacility("015009");
    saveFacility("055223");
    render(<ShortlistButton ccn="015009" />);
    fireEvent.click(screen.getByRole("button", { name: "Saved" }));
    expect(listSavedFacilities()).toEqual(["055223"]);
  });
});
