import { beforeEach, describe, expect, it, vi } from "vitest";

const isRealProviderUiEnabled = vi.fn();
const getProvidersByCcns = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("@/server/care/feature-flags", () => ({ isRealProviderUiEnabled }));
vi.mock("@/server/care/repository", () => ({ getProvidersByCcns }));
vi.mock("@/server/care/consumer", () => ({
  providerHref: (provider: { ccn: string; providerName: string }) =>
    `/facility/cms/${provider.ccn}/slug`,
}));

describe("shortlist facility lookup API", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    isRealProviderUiEnabled.mockReturnValue(true);
  });

  it("returns public names and profile links for requested CCNs", async () => {
    getProvidersByCcns.mockResolvedValue([
      { ccn: "015009", providerName: "BURNS NURSING HOME, INC." },
    ]);
    const { GET } = await import("./route");
    const response = await GET(
      new Request("http://localhost/api/shortlist/facilities?ccns=015009"),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      facilities: [
        {
          ccn: "015009",
          providerName: "BURNS NURSING HOME, INC.",
          href: "/facility/cms/015009/slug",
        },
      ],
    });
  });

  it("returns 503 when lookup fails", async () => {
    getProvidersByCcns.mockRejectedValue(new Error("db"));
    const { GET } = await import("./route");
    const response = await GET(
      new Request("http://localhost/api/shortlist/facilities?ccns=015009"),
    );
    expect(response.status).toBe(503);
  });
});
