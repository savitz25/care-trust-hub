"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { BrandLogo } from "@/components/brand-logo";
import { PublishedStateNavigation } from "@/components/published-state-navigation";
import { SwitchHubMenu } from "@/components/switch-hub-menu";

const MY_TRUSTHUB_ACCOUNT_URL = "https://www.asktrusthub.com/my/sign-in";

const PRIMARY_NAV = [
  { href: "/ask", label: "Ask" },
  { href: "/search", label: "Find care" },
  { href: "/compare", label: "Compare" },
] as const;

const DRAWER_NAV = [
  { href: "/ask", label: "Ask" },
  { href: "/search", label: "Find care" },
  { href: "/compare", label: "Compare" },
  { href: "/assisted-living", label: "Assisted living" },
  { href: "/research", label: "Research" },
  { href: "/tools/care-needs-navigator", label: "Care Needs Navigator" },
  { href: "/tools/senior-care-cost-planner", label: "Cost planner" },
  { href: "/tools/facility-tour-interview-builder", label: "Tour interview builder" },
  { href: "/methodology", label: "Methodology" },
  { href: "/independence", label: "Independence" },
] as const;

function MenuIcon({ open }: { open: boolean }) {
  if (open) {
    return (
      <svg className="th-menu-glyph" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
        <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
      </svg>
    );
  }
  return (
    <svg className="th-menu-glyph" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <path
        fillRule="evenodd"
        d="M2 5.75A.75.75 0 012.75 5h14.5a.75.75 0 010 1.5H2.75A.75.75 0 012 5.75zm0 4.25a.75.75 0 01.75-.75h14.5a.75.75 0 010 1.5H2.75A.75.75 0 012 10zm.75 3.5a.75.75 0 000 1.5h14.5a.75.75 0 000-1.5H2.75z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function navActive(href: string, pathname: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SiteHeader() {
  const pathname = usePathname() || "/";
  const [open, setOpen] = useState(false);
  const [pathForMenu, setPathForMenu] = useState(pathname);
  const drawerId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  if (pathname !== pathForMenu) {
    setPathForMenu(pathname);
    setOpen(false);
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = menuRef.current;
    if (!open || !dialog) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>("button")?.focus();
    const wide = window.matchMedia("(min-width: 1200px)");
    const resize = () => {
      if (wide.matches) setOpen(false);
    };
    wide.addEventListener("change", resize);
    return () => {
      wide.removeEventListener("change", resize);
      dialog.close();
      document.body.style.overflow = previous;
      trigger?.focus();
    };
  }, [open]);

  return (
    <>
      <header data-hub="senior" className="th-header">
        <div className="th-header-inner th-shell">
          <BrandLogo />
          <nav aria-label="Primary" className="th-header-nav">
            {PRIMARY_NAV.filter((item) => item.href !== "/compare").map((item) => (
              <Link
                key={item.href}
                prefetch={false}
                href={item.href}
                className={`th-nav-link${navActive(item.href, pathname) ? " is-active" : ""}`}
                aria-current={navActive(item.href, pathname) ? "page" : undefined}
              >
                {item.label}
              </Link>
            ))}
            <PublishedStateNavigation />
            <Link
              href="/compare"
              prefetch={false}
              className="th-nav-link"
              aria-current={navActive("/compare", pathname) ? "page" : undefined}
            >
              Compare
            </Link>
          </nav>
          <div className="th-header-actions">
            <a href={MY_TRUSTHUB_ACCOUNT_URL} className="th-btn-secondary">
              My TrustHub account
            </a>
            <Link
              href="/my-senior"
              prefetch={false}
              className={`th-nav-link${navActive("/my-senior", pathname) ? " is-active" : ""}`}
              aria-current={navActive("/my-senior", pathname) ? "page" : undefined}
            >
              My Senior
            </Link>
            <Link href="/shortlist" prefetch={false} className="th-btn-primary">
              Shortlist
            </Link>
            <SwitchHubMenu />
          </div>
          <div className="th-header-mobile-actions">
            <button
              ref={menuRef}
              type="button"
              className="th-btn-icon"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              aria-controls={drawerId}
              aria-label={open ? "Close menu" : "Open menu"}
            >
              <MenuIcon open={open} />
            </button>
          </div>
        </div>
      </header>
      <dialog
        ref={dialogRef}
        id={drawerId}
        className="th-compact-dialog"
        aria-label="SeniorTrustHub menu"
        onCancel={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = [
            ...event.currentTarget.querySelectorAll<HTMLElement>(
              'a[href],button,select,input,textarea,[tabindex="0"]',
            ),
          ].filter(
            (element) => element.getClientRects().length && !element.hasAttribute("disabled"),
          );
          const first = controls[0],
            last = controls.at(-1);
          if (
            event.shiftKey &&
            (document.activeElement === first ||
              !controls.includes(document.activeElement as HTMLElement))
          ) {
            event.preventDefault();
            last?.focus();
          } else if (
            !event.shiftKey &&
            (document.activeElement === last ||
              !controls.includes(document.activeElement as HTMLElement))
          ) {
            event.preventDefault();
            first?.focus();
          }
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget || (e.target as Element).closest("a")) setOpen(false);
        }}
      >
        <div className="th-compact-panel">
          <button type="button" className="th-btn-secondary" onClick={() => setOpen(false)}>
            Close menu
          </button>
          <nav aria-label="Mobile" className="th-drawer-nav">
            <a
              href={MY_TRUSTHUB_ACCOUNT_URL}
              className="th-drawer-link"
              onClick={() => setOpen(false)}
            >
              My TrustHub account
            </a>
            <Link
              href="/my-senior"
              className="th-drawer-link"
              aria-current={navActive("/my-senior", pathname) ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              My Senior
            </Link>
            <Link
              href="/shortlist"
              className="th-btn-primary th-drawer-cta"
              onClick={() => setOpen(false)}
            >
              Shortlist
            </Link>
            <PublishedStateNavigation />
            {DRAWER_NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="th-drawer-link"
                aria-current={navActive(item.href, pathname) ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                {item.label}
              </Link>
            ))}
            <div className="th-drawer-network">
              <SwitchHubMenu variant="embedded" />
            </div>
          </nav>
        </div>
      </dialog>
    </>
  );
}
