import { describe, expect, it } from "vitest";
import {
  isWorkspaceTombstone,
  makeWorkspaceTombstone,
  staleGeneration,
} from "./workspace-tombstone";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";

describe("workspace deletion tombstone", () => {
  it("rejects a stale generation after deletion", () => {
    const tombstone = makeWorkspaceTombstone(ACCOUNT_A, "2026-06-01T00:00:01.000Z");
    expect(isWorkspaceTombstone(tombstone)).toBe(true);
    expect(staleGeneration(1, 0, true)).toBe(true);
    expect(staleGeneration(1, 1, false)).toBe(false);
  });
});
