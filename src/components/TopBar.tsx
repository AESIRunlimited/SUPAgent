"use client";

import Link from "next/link";
import { supabaseBrowser } from "@/lib/supabase/client";

const NAV = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/settings/billing", label: "Billing" }
];

export function TopBar({ environment }: { environment?: "branch_staging" | "production" }) {
  const signOut = async () => {
    await supabaseBrowser().auth.signOut();
    window.location.href = "/dashboard";
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#1E293B] bg-black/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-4">
        <Link href="/" className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-[#2563EB] shadow-royal" />
          <span className="text-sm font-bold tracking-widest text-white">SUPAGENT</span>
        </Link>
        <nav className="ml-4 hidden items-center gap-1 md:flex">
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className="rounded-md px-3 py-1.5 text-sm text-[#94A3B8] transition hover:bg-[#0B0F19] hover:text-white">
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {environment ? (
            environment === "production" ? (
              <span className="badge-production">● PRODUCTION</span>
            ) : (
              <span className="badge-staging">● BRANCH / STAGING</span>
            )
          ) : (
            <span className="badge-silver">NO PROJECT CONNECTED</span>
          )}
          <button onClick={signOut} className="text-xs text-[#94A3B8] transition hover:text-white">
            Sign out
          </button>
        </div>
      </div>
    </header>
  );
}
