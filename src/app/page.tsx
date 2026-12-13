"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { INTAKE_CATEGORIES, INTAKE_QUESTIONS } from "@/lib/supagent/catalog";
import { estimateQuota, synthesizePlan } from "@/lib/supagent/architectureEngine";

const SchemaTelemetryCore = dynamic(() => import("@/components/three/SchemaTelemetryCore"), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 flex items-center justify-center">
      <span className="text-xs uppercase tracking-widest text-[#94A3B8]">Initializing telemetry core…</span>
    </div>
  )
});

const SAMPLE_CODE_BEFORE = `const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
export async function GET() {
  return Response.json(await supabase.from("documents").select("*"));
}`;

const SAMPLE_CODE_AFTER = `const supabase = createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);
-- documents: ENABLE ROW LEVEL SECURITY
create policy "documents_owner_all" on public.documents
  for all to authenticated
  using (auth.uid() = user_id);`;

const PLANS = [
  {
    tier: "Free",
    priceMonthly: 0,
    priceAnnual: 0,
    features: ["1 workspace", "5 repo scans / mo", "2 executions / mo", "26-question intake", "Community support"]
  },
  {
    tier: "Pro",
    priceMonthly: 29,
    priceAnnual: 290,
    features: ["10 workspaces", "200 repo scans / mo", "60 executions / mo", "Production environment gating", "GitHub PR automation", "Priority support"]
  },
  {
    tier: "Studio",
    priceMonthly: 99,
    priceAnnual: 990,
    features: ["100 workspaces", "2,000 repo scans / mo", "1,000 executions / mo", "Team audit log export", "Custom intake rules", "SSO for SUPAgent itself"]
  }
];

export default function LandingPage() {
  const [liteMode, setLiteMode] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [annual, setAnnual] = useState(false);
  const [demoAnswers, setDemoAnswers] = useState<Record<string, string[]>>({
    q02: ["organization_scoped"],
    q07: ["users_profiles", "orgs", "projects"],
    q10: ["all_tables_authenticated_only"],
    q11: ["org_membership_join"],
    q22: ["pgvector_hnsw"]
  });

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const show3d = !liteMode && !reducedMotion;

  const demo = useMemo(() => {
    try {
      const synthesis = synthesizePlan(demoAnswers);
      return {
        mutationCount: synthesis.mutations.length,
        conflicts: synthesis.conflicts,
        quota: estimateQuota(demoAnswers),
        ddlPreview: synthesis.mutations[1]?.upSql.slice(0, 420) ?? ""
      };
    } catch {
      return null;
    }
  }, [demoAnswers]);

  const toggleChip = (id: string, value: string) => {
    setDemoAnswers((prev) => {
      const current = prev[id] ?? [];
      const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
      return { ...prev, [id]: next };
    });
  };

  return (
    <main className="relative bg-black">
      <div className="pointer-events-none fixed right-4 top-4 z-50 flex items-center gap-2">
        <button
          onClick={() => setLiteMode((v) => !v)}
          className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${liteMode ? "border-[#00F0FF] text-[#00F0FF]" : "border-[#1E293B] text-[#94A3B8] hover:text-white"}`}
        >
          {liteMode ? "LITE MODE ON" : "LITE MODE"}
        </button>
        <span className="badge-staging">BRANCH / STAGING DEFAULT</span>
        <span className="badge-production">PRODUCTION GATED</span>
      </div>

      {/* HERO */}
      <section className="relative flex min-h-screen items-center overflow-hidden">
        <div className="absolute inset-0 opacity-90">{show3d ? <SchemaTelemetryCore reducedMotion={false} /> : <SchemaTelemetryCore reducedMotion />}</div>
        <div className="relative z-10 mx-auto w-full max-w-7xl px-6 py-24">
          <div className="max-w-2xl">
            <span className="badge-silver mb-6 inline-flex">SUPABASE ACCOUNT COPILOT &amp; SCHEMA/SECURITY ARCHITECT</span>
            <h1 className="text-5xl font-extrabold leading-tight text-white md:text-6xl">
              Ship Supabase schemas that are <span className="text-[#3B82F6]">secure by construction</span>.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-[#CBD5E1]">
              SUPAgent turns a 26-question architecture intake into deterministic SQL DDL, RLS policies, and rollback-ready
              migrations — then scans your repo for leaked service-role keys, missing RLS, and unindexed policy columns
              before anything touches a database.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link href="/dashboard" className="btn-primary">Start Free Branch Scan</Link>
              <Link href="/dashboard?intake=1" className="btn-secondary">Launch 26-Q Intake</Link>
            </div>
            <div className="mt-10 grid max-w-xl grid-cols-3 gap-3">
              <MiniStat label="Intake questions" value="26" />
              <MiniStat label="Deterministic checks" value="6 classes" />
              <MiniStat label="Rollback pairs" value="up + down.sql" />
            </div>
          </div>
        </div>
      </section>

      {/* BEAT 1 — INTAKE */}
      <section className="relative border-t border-[#1E293B] bg-[#060911]/60 py-24">
        <div className="mx-auto grid max-w-7xl gap-10 px-6 lg:grid-cols-2">
          <div>
            <span className="text-xs font-bold uppercase tracking-[0.2em] text-[#00F0FF]">Beat 1 — Intake &amp; Quota Estimator</span>
            <h2 className="mt-3 text-3xl font-bold text-white md:text-4xl">26 questions. 11 categories. One deterministic plan.</h2>
            <p className="mt-4 text-[#CBD5E1]">
              Multi-select chips with conditional follow-ups ({INTAKE_CATEGORIES.length} categories, {INTAKE_QUESTIONS.length} questions)
              map your tenancy, auth, storage, and pgvector answers straight into SQL DDL, RLS policies, conflict checks, and a
              Free ($0/mo) vs Pro ($25/mo+) projection. Try it — click chips and watch the plan update.
            </p>
            <div className="mt-6 space-y-4">
              {["q02", "q07", "q22"].map((qid) => {
                const q = INTAKE_QUESTIONS.find((x) => x.id === qid)!;
                return (
                  <div key={qid}>
                    <p className="mb-2 text-sm font-semibold text-white">{q.prompt}</p>
                    <div className="flex flex-wrap gap-2">
                      {q.options.map((o) => (
                        <button key={o.value} onClick={() => toggleChip(qid, o.value)} className={`chip ${(demoAnswers[qid] ?? []).includes(o.value) ? "chip-selected" : ""}`}>
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          {demo && (
            <div className="panel p-6">
              <div className="mb-4 flex items-center justify-between">
                <span className="text-sm font-semibold text-white">Live plan preview</span>
                <span className="badge-cyan">{demo.mutationCount} mutations synthesized</span>
              </div>
              <pre className="mono max-h-56 overflow-auto rounded-lg border border-[#1E293B] bg-black/60 p-4 text-xs text-[#CBD5E1]">{demo.ddlPreview || "-- answer the data-model chips to see DDL"}</pre>
              <div className="mt-4 space-y-2">
                {demo.quota.dimensions.slice(0, 3).map((d) => (
                  <div key={d.key} className="flex items-center justify-between text-xs">
                    <span className="text-[#94A3B8]">{d.label}</span>
                    <span className={`mono ${d.projected > d.freeLimit ? "text-[#FF2A55]" : "text-[#00F0FF]"}`}>
                      {d.projected.toLocaleString()} {d.unit} / free limit {d.freeLimit.toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
              <div className="hairline mt-4 pt-4 text-sm">
                <span className="text-[#94A3B8]">Estimator verdict: </span>
                <span className={demo.quota.exceedsFree ? "text-[#FF2A55]" : "text-[#00F0FF]"}>
                  {demo.quota.rationale}
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* BEAT 2 — SCANNER */}
      <section className="relative border-t border-[#1E293B] bg-black py-24">
        <div className="mx-auto max-w-7xl px-6">
          <span className="text-xs font-bold uppercase tracking-[0.2em] text-[#00F0FF]">Beat 2 — Deterministic AST + SQL Audit</span>
          <h2 className="mt-3 text-3xl font-bold text-white md:text-4xl">Side-by-side diffs that catch what code review misses.</h2>
          <div className="mt-10 grid gap-6 lg:grid-cols-2">
            <DiffPanel title="Detected — dangerous" tone="danger" code={SAMPLE_CODE_BEFORE} />
            <DiffPanel title="Synthesized fix" tone="safe" code={SAMPLE_CODE_AFTER} />
          </div>
          <div className="mt-8 flex flex-wrap gap-2">
            {["CRITICAL_SERVICE_ROLE_EXPOSURE", "CRITICAL_RLS_DISABLED", "CRITICAL_PERMISSIVE_POLICY", "PERF_UNINDEXED_RLS_COLUMN", "DRIFT_DEPRECATED_AUTH_HELPERS", "MISSING_TYPE_SAFETY"].map((code) => (
              <span key={code} className="badge-silver mono">{code}</span>
            ))}
          </div>
        </div>
      </section>

      {/* BEAT 3 — EXECUTION */}
      <section className="relative border-t border-[#1E293B] bg-[#060911]/60 py-24">
        <div className="mx-auto max-w-7xl px-6">
          <span className="text-xs font-bold uppercase tracking-[0.2em] text-[#00F0FF]">Beat 3 — Management API OAuth &amp; SSE Execution</span>
          <h2 className="mt-3 text-3xl font-bold text-white md:text-4xl">Approve every step. Roll back every step.</h2>
          <div className="mt-10 grid gap-6 md:grid-cols-4">
            {[
              { step: "01", title: "OAuth connect", body: "Supabase Management API OAuth 2.0 with HMAC-signed state and AES-256-GCM token vault storage." },
              { step: "02", title: "Per-step approval", body: "Expand up.sql / down.sql pairs and TypeScript diffs. Type PRODUCTION to unlock prod." },
              { step: "03", title: "Idempotent run", body: "Steps execute sequentially with idempotency keys, live SSE logs, and automatic rollback on failure." },
              { step: "04", title: "Ship it", body: "database.types.ts regenerated, GitHub PR opened, or a .patch bundle downloaded." }
            ].map((s) => (
              <div key={s.step} className="panel p-5">
                <span className="mono text-sm text-[#00F0FF]">{s.step}</span>
                <h3 className="mt-2 font-semibold text-white">{s.title}</h3>
                <p className="mt-2 text-sm text-[#94A3B8]">{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* PRICING */}
      <section id="pricing" className="relative border-t border-[#1E293B] bg-black py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="flex items-center justify-between">
            <h2 className="text-3xl font-bold text-white md:text-4xl">Plans that scale with your schemas</h2>
            <div className="flex items-center gap-2 rounded-full border border-[#1E293B] bg-[#0B0F19] p-1">
              {(["monthly", "annual"] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setAnnual(mode === "annual")}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${annual === (mode === "annual") ? "bg-[#2563EB] text-white shadow-royal" : "text-[#94A3B8] hover:text-white"}`}
                >
                  {mode === "monthly" ? "Monthly" : "Annual −17%"}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {PLANS.map((plan) => {
              const price = annual ? plan.priceAnnual : plan.priceMonthly;
              const featured = plan.tier === "Pro";
              return (
                <div key={plan.tier} className={`panel p-6 ${featured ? "border-[#2563EB] shadow-royal" : ""}`}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-white">{plan.tier}</h3>
                    {featured && <span className="badge-cyan">MOST POPULAR</span>}
                  </div>
                  <p className="mt-4">
                    <span className="text-4xl font-extrabold text-white">${price}</span>
                    <span className="text-sm text-[#94A3B8]"> /{annual ? "yr" : "mo"}</span>
                  </p>
                  <ul className="mt-5 space-y-2 text-sm text-[#CBD5E1]">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <span className="mt-0.5 text-[#00F0FF]">✓</span>
                        {f}
                      </li>
                    ))}
                  </ul>
                  <Link href="/settings/billing" className={`mt-6 w-full ${featured ? "btn-primary" : "btn-secondary"}`}>
                    {plan.tier === "Free" ? "Start free" : `Choose ${plan.tier}`}
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <footer className="border-t border-[#1E293B] bg-black py-10">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 text-xs text-[#94A3B8]">
          <span>SUPAgent — dark, sleek, deterministic. Branch/Staging first. Production always typed.</span>
          <span className="mono">GET /api/v1/openapi.json → Kotlin DTOs</span>
        </div>
      </footer>
    </main>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="panel px-4 py-3">
      <p className="text-lg font-bold text-[#00F0FF]">{value}</p>
      <p className="text-xs text-[#94A3B8]">{label}</p>
    </div>
  );
}

function DiffPanel({ title, tone, code }: { title: string; tone: "danger" | "safe"; code: string }) {
  return (
    <div className={`panel p-5 ${tone === "danger" ? "border-[#FF2A55]/40" : "border-[#00F0FF]/40"}`}>
      <div className="mb-3 flex items-center justify-between">
        <span className={`text-xs font-bold uppercase tracking-widest ${tone === "danger" ? "text-[#FF2A55]" : "text-[#00F0FF]"}`}>{title}</span>
        <span className={`badge-${tone === "danger" ? "production" : "cyan"}`}>{tone === "danger" ? "3 findings" : "RLS enforced"}</span>
      </div>
      <pre className="mono overflow-auto rounded-lg border border-[#1E293B] bg-black/70 p-4 text-xs leading-relaxed text-[#E2E8F0]">{code}</pre>
    </div>
  );
}
