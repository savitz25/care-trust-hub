import { describe, expect, it } from "vitest";
import { mySeniorPathWithReturn, safeCentralReturn } from "./central-return";

describe("central return", () => {
  it("Return to My TrustHub accepts only a safe mth_return", () => {
    const safe = "https://www.asktrusthub.com/my/saved?token=secret#frag";
    expect(safeCentralReturn(safe, "production")).toBe("https://www.asktrusthub.com/my/saved");
    expect(safeCentralReturn("https://www.asktrusthub.com/lenders", "production")).toBeNull();
    expect(safeCentralReturn("https://evil.example/my", "production")).toBeNull();
    expect(safeCentralReturn("http://localhost:3000/my", "production")).toBeNull();
    expect(safeCentralReturn("http://localhost:3000/my", "development")).toBe(
      "http://localhost:3000/my",
    );
    expect(safeCentralReturn("https://user:pass@www.asktrusthub.com/my", "production")).toBeNull();
    expect(mySeniorPathWithReturn("https://asktrusthub.com/my", "production")).toBe(
      "/my-senior?mth_return=https%3A%2F%2Fasktrusthub.com%2Fmy",
    );
    expect(mySeniorPathWithReturn("https://evil.example/my", "production")).toBe("/my-senior");
  });
});
