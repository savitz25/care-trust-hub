import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const signInWithOtp = vi.fn();

vi.mock("@/lib/supabase/config", () => ({
  isSupabaseConfigured: () => true,
  missingSupabaseEnvNames: () => [],
}));

vi.mock("@/lib/supabase/server", () => ({
  createClientIfConfigured: async () => ({
    auth: { signInWithOtp },
  }),
}));

import {
  MAGIC_LINK_RATE_LIMIT_MESSAGE,
  isMagicLinkRateLimitError,
  requestMagicLink,
} from "./request-magic-link";

describe("magic-link rate-limit mapping", () => {
  beforeEach(() => {
    signInWithOtp.mockReset();
  });

  it("recognizes Supabase too-many-emails and rate-limit errors", () => {
    expect(isMagicLinkRateLimitError({ message: "too many emails" })).toBe(true);
    expect(isMagicLinkRateLimitError({ message: "Email rate limit exceeded" })).toBe(true);
    expect(isMagicLinkRateLimitError({ status: 429, message: "Too Many Requests" })).toBe(true);
    expect(isMagicLinkRateLimitError({ code: "over_email_send_rate_limit" })).toBe(true);
    expect(isMagicLinkRateLimitError({ message: "Invalid email" })).toBe(false);
  });

  it("returns a friendly 500 instead of the raw Supabase rate-limit text", async () => {
    signInWithOtp.mockResolvedValue({
      error: { message: "too many emails", status: 429, code: "over_email_send_rate_limit" },
    });
    await expect(requestMagicLink("family@example.com", "/my-senior")).resolves.toEqual({
      ok: false,
      status: 500,
      error: MAGIC_LINK_RATE_LIMIT_MESSAGE,
    });
    expect(MAGIC_LINK_RATE_LIMIT_MESSAGE).toBe(
      "Too many email requests. Please wait a few minutes and try again.",
    );
  });
});
