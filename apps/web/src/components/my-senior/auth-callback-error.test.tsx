import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuthCallbackError } from "./auth-callback-error";

describe("failed auth callback notice", () => {
  it("shows a clear error and a retry sign-in link", () => {
    render(<AuthCallbackError failed />);
    expect(screen.getByRole("alert")).toHaveTextContent(/invalid or expired/i);
    expect(screen.getByRole("link", { name: "Request a new sign-in link" })).toHaveAttribute(
      "href",
      "#senior-account-email",
    );
  });

  it("renders nothing when the callback succeeded", () => {
    const { container } = render(<AuthCallbackError failed={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});
