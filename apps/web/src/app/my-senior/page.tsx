import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthCallbackError } from "@/components/my-senior/auth-callback-error";
import { GuestSeniorHq } from "@/components/my-senior/guest-senior-hq";
import { ReturnToMyTrustHub } from "@/components/my-senior/return-to-my-trusthub";
import { brand } from "@/config/brand";

export const metadata: Metadata = {
  title: "My Senior",
  description:
    "Guest-first senior care research on this device. Optional sign-in keeps one account's saved facilities and notes apart from the next account on a shared browser.",
  robots: { index: false, follow: false },
};

export default async function MySeniorPage({
  searchParams,
}: {
  searchParams: Promise<{ auth?: string }>;
}) {
  const authFailed = (await searchParams).auth === "error";
  return (
    <div className="page-shell narrow-shell">
      <header className="page-intro">
        <p className="eyebrow">My Senior</p>
        <h1>Research workspace for this account</h1>
        <p className="lede">
          Saved facilities and private Family Workspace notes stay on this device in guest mode.
          Signing in keeps that account&apos;s research apart from the next person on a shared
          browser.
          {brand.philosophy}
        </p>
      </header>
      <AuthCallbackError failed={authFailed} />
      <Suspense fallback={null}>
        <ReturnToMyTrustHub />
      </Suspense>
      <p>
        <Link href="/search">Find care</Link>
        {" · "}
        <Link href="/workspace">Family Workspace</Link>
        {" · "}
        <Link href="/shortlist">Shortlist</Link>
      </p>
      <GuestSeniorHq />
    </div>
  );
}
