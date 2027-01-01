/**
 * Which dashboard payload the signed-in visitor may see, and whether to load.
 * The row held now decides. The server-rendered id does not.
 */

export const DASHBOARD_DEMO_USER_ID = "demo-user";

export type DashboardDataChoice = {
  /** Null means the held payload is not shown. */
  showUserId: string | null;
  skipFetch: boolean;
  clearSelection: boolean;
};

export function dashboardDataChoice(input: {
  dataUserId: string | null;
  userId: string | null;
  demo?: boolean;
  retryToken?: number;
  /** Present so callers can pass the SSR id. The decision does not use it. */
  initialDataUserId: string | null;
  /** Undefined until this tab has observed a user. Null is a signed-out observation. */
  previousUserId: string | null | undefined;
}): DashboardDataChoice {
  void input.initialDataUserId;
  void input.retryToken;
  const demo = input.demo === true;
  const demoData = demo && input.dataUserId === DASHBOARD_DEMO_USER_ID;
  const owned = input.userId != null && input.dataUserId === input.userId;
  return {
    showUserId: demoData || owned ? input.dataUserId : null,
    skipFetch: owned,
    clearSelection: input.previousUserId != null && input.previousUserId !== input.userId,
  };
}
