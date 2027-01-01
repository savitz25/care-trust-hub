import { describe, expect, it } from "vitest";
import {
  isWorkspaceTombstone,
  makeWorkspaceTombstone,
  staleWriteAfterDelete,
} from "./workspace-tombstone";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";

describe("workspace deletion tombstone", () => {
  it("rejects a post-delete upsert from another tab or device", () => {
    const tombstone = makeWorkspaceTombstone(ACCOUNT_A, "2026-06-01T00:00:01.000Z");
    expect(isWorkspaceTombstone(tombstone)).toBe(true);
    expect(
      staleWriteAfterDelete(
        { payload: tombstone, client_updated_at: tombstone.deletedAt },
        "2026-06-01T00:00:00.000Z",
      ),
    ).toBe(true);
    expect(
      staleWriteAfterDelete(
        { payload: tombstone, client_updated_at: tombstone.deletedAt },
        "2026-06-01T00:00:02.000Z",
      ),
    ).toBe(false);
  });
});
