"use client";

import { useEffect, useState } from "react";
import { TopBar } from "@/components/TopBar";
import { apiFetch } from "@/lib/supabase/client";

interface Entitlements {
  plan: "free" | "pro" | "studio";
  billing_interval: "monthly" | "annual";
  active_entitlements: string[];
  current_period_end: string | null;
  limits: { workspaces: number; repoScans: number; executions: number; priceMonthly: number };
}

const PLAN_CARDS = [
  { tier: "Free", blurb: "Everything you need to scan one project and learn the workflow." },
  { tier: "Pro", blurb: "Production gating, PR automation, and 10 parallel workspaces." },
  { tier: "Studio", blurb: "Agencies and platform teams running SUPAgent across portfolios." }
] as const;

export default function BillingPage() {
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [annual, setAnnual] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const data = await apiFetch<Entitlements>("/api/v1/billing/entitlements");
        setEntitlements(data);
        setAnnual(data.billing_interval === "annual");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load entitlements");
      }
    })();
  }, []);

  const checkout = async (plan: "pro" | "studio") => {
    setBusy(plan);
    setError(null);
    try {
      const res = await apiFetch<{ checkout_url: string }>("/api/v1/billing/checkout", {
        method: "POST",
        json: { plan, interval: annual ? "annual" : "monthly" }
      });
      window.location.href = res.checkout_url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Checkout failed");
      setBusy(null);
    }
  };

  const portal = async () => {
    setBusy("portal");
    setError(null);
    try {
      const res = await apiFetch<{ portal_url: string }>("/api/v1/billing/portal", { method: "POST", json: {} });
      window.location.href = res.portal_url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Portal failed");
      setBusy(null);
    }
  };

  return (
    <div className="min-h-screen bg-black">
      <TopBar />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-white">Billing</h1>
            <p className="mt-1 text-sm text-[#94A3B8]">Self-billing via Stripe Checkout, Customer Portal, and Entitlements reconciliation.</p>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-[#1E293B] bg-[#0B0F19] p-1">
            {(["monthly", "annual"] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setAnnual(mode === "annual")}
                className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${annual === (mode === "annual") ? "bg-[#2563EB] text-white shadow-royal" : "text-[#94A3B8] hover:text-white"}`}
              >
                {mode === "monthly" ? "Monthly" : "Annual"}
              </button>
            ))}
          </div>
        </div>

        {error && <div className="panel mt-6 border-[#FF2A55]/40 p-4 text-sm text-[#FF2A55]">{error}</div>}

        {entitlements && (
          <div className="panel mt-8 flex flex-wrap items-center justify-between gap-4 p-5">
            <div>
              <p className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Current plan</p>
              <p className="mt-1 text-2xl font-extrabold text-white">{entitlements.plan.toUpperCase()}</p>
              {entitlements.current_period_end && (
                <p className="mt-1 text-xs text-[#94A3B8]">Renews {new Date(entitlements.current_period_end).toLocaleDateString()}</p>
              )}
            </div>
            <div className="text-right">
              <p className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Active Stripe entitlements</p>
              <div className="mt-2 flex flex-wrap justify-end gap-2">
                {entitlements.active_entitlements.length === 0 ? (
                  <span className="badge-silver">none</span>
                ) : (
                  entitlements.active_entitlements.map((e) => (
                    <span key={e} className="badge-cyan mono text-[10px]">{e}</span>
                  ))
                )}
              </div>
            </div>
            <button onClick={portal} disabled={busy === "portal"} className="btn-secondary">Open Billing Portal</button>
          </div>
        )}

        <div className="mt-8 grid gap-6 md:grid-cols-3">
          {PLAN_CARDS.map((card) => {
            const isCurrent = entitlements?.plan.toLowerCase() === card.tier.toLowerCase();
            const price = card.tier === "Free" ? 0 : annual ? (card.tier === "Pro" ? 290 : 990) : card.tier === "Pro" ? 29 : 99;
            return (
              <div key={card.tier} className={`panel p-6 ${isCurrent ? "border-[#00F0FF]/50" : ""}`}>
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold text-white">{card.tier}</h2>
                  {isCurrent && <span className="badge-cyan">CURRENT</span>}
                </div>
                <p className="mt-4">
                  <span className="text-4xl font-extrabold text-white">${price}</span>
                  <span className="text-sm text-[#94A3B8]"> /{annual ? "yr" : "mo"}</span>
                </p>
                <p className="mt-3 text-sm text-[#94A3B8]">{card.blurb}</p>
                {card.tier !== "Free" ? (
                  <button
                    onClick={() => checkout(card.tier.toLowerCase() as "pro" | "studio")}
                    disabled={busy === card.tier.toLowerCase()}
                    className={`mt-6 w-full ${isCurrent ? "btn-secondary" : "btn-primary"}`}
                  >
                    {busy === card.tier.toLowerCase() ? "Redirecting…" : isCurrent ? "Change plan" : `Choose ${card.tier}`}
                  </button>
                ) : (
                  <div className="mt-6 rounded-lg border border-[#1E293B] bg-black/40 p-3 text-center text-xs text-[#94A3B8]">
                    Included forever — $0/mo on the Supabase Free tier
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
