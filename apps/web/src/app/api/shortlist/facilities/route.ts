import { providerHref } from "@/server/care/consumer";
import { isRealProviderUiEnabled } from "@/server/care/feature-flags";
import { getProvidersByCcns } from "@/server/care/repository";
import { parsePublicProviderSelection } from "@/server/care/shortlist-contract";

export const dynamic = "force-dynamic";

/** Public CMS names for saved shortlist CCNs. No family notes or account data. */
export async function GET(request: Request) {
  if (!isRealProviderUiEnabled()) {
    return new Response("Not found", { status: 404 });
  }
  const ccns = parsePublicProviderSelection(
    new URL(request.url).searchParams.get("ccns") ?? "",
    10,
  );
  try {
    const providers = await getProvidersByCcns(ccns);
    return Response.json(
      {
        facilities: providers.map((provider) => ({
          ccn: provider.ccn,
          providerName: provider.providerName,
          href: providerHref(provider),
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      { error: "shortlist_lookup_unavailable", facilities: [] },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
