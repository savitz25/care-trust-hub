import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PrivacyAnalytics } from "./privacy-analytics";

describe("Senior analytics loader", () => {
  it("does not mount Vercel Analytics or request a hashed script path", () => {
    const { container } = render(<PrivacyAnalytics />);
    expect(container).toBeEmptyDOMElement();
    const source = readFileSync(resolve(__dirname, "privacy-analytics.tsx"), "utf8");
    const layout = readFileSync(resolve(__dirname, "../app/layout.tsx"), "utf8");
    expect(source).not.toMatch(/from ["']@vercel\/analytics|script\.js|810cda1967b7fab3/);
    expect(layout).not.toMatch(/from ["']@vercel\/analytics|810cda1967b7fab3/);
    expect(layout).toContain("<PrivacyAnalytics />");
  });
});
