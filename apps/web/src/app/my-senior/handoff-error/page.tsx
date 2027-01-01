import type { Metadata } from "next";
import Link from "next/link";

import { brand } from "@/config/brand";
import { ASK_MY_TRUSTHUB_URL, handoffErrorCopy } from "@/lib/my-senior/linking/handoff-error-copy";

export const metadata: Metadata = {
  title: `Ask sign-in did not finish — My Senior`,
  description: `The Ask Trust Hub sign-in to ${brand.publicName} did not finish.`,
  robots: { index: false, follow: false },
};

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function MySeniorHandoffErrorPage({ searchParams }: Props) {
  const params = await searchParams;
  const raw = params.reason;
  const reason = typeof raw === "string" ? raw : null;
  const copy = handoffErrorCopy(reason);

  return (
    <div className="page-shell narrow-shell">
      <header className="page-intro">
        <p className="eyebrow">My Senior</p>
        <h1>{copy.title}</h1>
        <p className="lede">{copy.body}</p>
      </header>
      <p className="journey-next__actions">
        <a className="button button--primary" href={ASK_MY_TRUSTHUB_URL}>
          Open My TrustHub on Ask Trust Hub
        </a>
        <Link className="button button--secondary" href="/my-senior">
          Sign in to {brand.publicName}
        </Link>
      </p>
    </div>
  );
}
