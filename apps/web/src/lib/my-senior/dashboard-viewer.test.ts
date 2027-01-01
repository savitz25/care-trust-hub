import { describe, expect, it } from "vitest";
import { dashboardDataChoice } from "./dashboard-viewer";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

describe("dashboard viewer", () => {
  it("dashboard shows a payload only for the signed-in account", () => {
    const choice = dashboardDataChoice({
      dataUserId: ACCOUNT_A,
      userId: ACCOUNT_B,
      initialDataUserId: ACCOUNT_A,
      previousUserId: ACCOUNT_A,
      retryToken: 4,
    });
    expect(choice.showUserId).toBeNull();
    expect(choice.skipFetch).toBe(false);
    expect(choice.clearSelection).toBe(true);
    const owned = dashboardDataChoice({
      dataUserId: ACCOUNT_B,
      userId: ACCOUNT_B,
      initialDataUserId: ACCOUNT_A,
      previousUserId: ACCOUNT_B,
    });
    expect(owned.showUserId).toBe(ACCOUNT_B);
    expect(owned.skipFetch).toBe(true);
    expect(owned.clearSelection).toBe(false);
  });
});
