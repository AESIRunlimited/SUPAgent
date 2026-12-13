"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { TopBar } from "@/components/TopBar";
import { apiFetch } from "@/lib/supabase/client";

interface QuotaEstimate {
  freeMonthlyCostUsd: number;
  proMonthlyCostUsd: number;
  recommendedPlan: string;
  exceedsFree: boolean;
  dimensions: Array<{ key: string; label: string; projected: number; unit: string; freeLimit: number }>;
  rationale: string;
}

interface Mutation {
  id: string;
  seq: number;
  kind: string;
  title: string;
  description: string | null;
  environment: "branch_staging" | "production";
  up_sql: string;
  down_sql: string;
  approval_state: string;
  approved_platform: string | null;
}

interface PlanData {
  plan: { id: string; status: string; quota_estimate: QuotaEstimate; conflicts: Array<{ severity: string; code: string; title: string; detail: string; resolution: string }> };
  mutations: Mutation[];
}

export default function ApprovalsPage() {
  const params = useParams<{ id: string }>();
  const workspaceId = params.id;

  const [data, setData] = useState<PlanData | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [prodConfirm, setProdConfirm] = useState<{ mutation: Mutation; input: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const sessions = await apiFetch<Array<{ id: string }>>(`/api/v1/intake/sessions?workspace_id=${workspaceId}`);
      if (sessions.length === 0) return;
      const plans = await apiFetch<Array<{ id: string }>>(`/api/v1/plans?workspace_id=${workspaceId}`);
      if (plans.length === 0) return;
      setData(await apiFetch<PlanData>(`/api/v1/approvals?plan_id=${plans[0].id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const approve = async (mutation: Mutation, state: "approved" | "rejected", environment?: string, confirmation?: string) => {
    if (environment === "production" && confirmation !== "PRODUCTION") return;
    try {
      await apiFetch("/api/v1/approvals", {
        method: "PATCH",
        json: { mutation_id: mutation.id, approval_state: state, approved_platform: "web" }
      });
      setProdConfirm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Approval failed");
    }
  };

  if (!data) {
    return (
      <div className="min-h-screen bg-black">
        <TopBar />
        <main className="mx-auto max-w-7xl px-6 py-10">
          <h1 className="text-3xl font-bold text-white">Approvals</h1>
          {error ? <div className="panel mt-6 border-[#FF2A55]/40 p-4 text-sm text-[#FF2A55]">{error}</div> : <p className="mt-4 text-sm text-[#94A3B8]">Complete the intake and generate a plan first.</p>}
        </main>
      </div>
    );
  }

  const { plan, mutations } = data;
  const pending = mutations.filter((m) => m.approval_state === "pending");

  return (
    <div className="min-h-screen bg-black">
      <TopBar />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-white">Approvals</h1>
            <p className="mt-1 text-sm text-[#94A3B8]">Every mutation carries an up.sql / down.sql pair. Production steps require typing PRODUCTION.</p>
          </div>
          <span className="badge-cyan">{pending.length} pending · {mutations.length - pending.length} decided</span>
        </div>

        {error && <div className="panel mt-6 border-[#FF2A55]/40 p-4 text-sm text-[#FF2A55]">{error}</div>}

        <div className="mt-8 grid gap-6 lg:grid-cols-[320px_1fr]">
          <aside className="space-y-6">
            <div className="panel p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Quota / Cost estimate</h2>
              <div className="mt-3 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-[#00F0FF]">${plan.quota_estimate?.freeMonthlyCostUsd ?? 0}</span>
                <span className="text-xs text-[#94A3B8]">Free tier projection</span>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white">${plan.quota_estimate?.proMonthlyCostUsd ?? 25}</span>
                <span className="text-xs text-[#94A3B8]">Pro tier projection</span>
              </div>
              <p className="mt-3 text-xs text-[#CBD5E1]">{plan.quota_estimate?.rationale}</p>
              <div className="mt-4 space-y-2">
                {(plan.quota_estimate?.dimensions ?? []).map((d) => (
                  <div key={d.key} className="flex items-center justify-between text-xs">
                    <span className="text-[#94A3B8]">{d.label}</span>
                    <span className={`mono ${d.projected > d.freeLimit ? "text-[#FF2A55]" : "text-[#00F0FF]"}`}>
                      {d.projected.toLocaleString()} {d.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Conflicts &amp; warnings</h2>
              {(plan.conflicts ?? []).length === 0 && <p className="mt-3 text-sm text-[#00F0FF]">✓ None detected.</p>}
              <div className="mt-3 space-y-3">
                {(plan.conflicts ?? []).map((c, i) => (
                  <div key={i} className={`rounded-lg border p-3 text-xs ${c.severity === "conflict" ? "border-[#FF2A55]/40" : "border-[#EAB308]/40"}`}>
                    <p className={`font-bold ${c.severity === "conflict" ? "text-[#FF2A55]" : "text-[#EAB308]"}`}>{c.code}</p>
                    <p className="mt-1 font-semibold text-white">{c.title}</p>
                    <p className="mt-1 text-[#CBD5E1]">{c.detail}</p>
                    <p className="mt-1 text-[#94A3B8]">→ {c.resolution}</p>
                  </div>
                ))}
              </div>
            </div>
          </aside>

          <section className="space-y-3">
            {mutations.map((m) => (
              <div key={m.id} className={`panel p-4 ${m.approval_state === "approved" ? "border-[#00F0FF]/40" : m.approval_state === "rejected" ? "opacity-50" : ""}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="mono text-sm text-[#00F0FF]">{String(m.seq).padStart(2, "0")}</span>
                    <span className="badge-silver mono text-[10px]">{m.kind}</span>
                    {m.environment === "production" ? <span className="badge-production">PRODUCTION</span> : <span className="badge-staging">STAGING</span>}
                    <p className="font-semibold text-white">{m.title}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`badge-${m.approval_state === "approved" ? "cyan" : "silver"}`}>{m.approval_state}</span>
                    <button onClick={() => setExpanded(expanded === m.id ? null : m.id)} className="btn-secondary !px-3 !py-1.5 text-xs">
                      {expanded === m.id ? "Hide SQL" : "Inspect SQL"}
                    </button>
                  </div>
                </div>
                {m.description && <p className="mt-2 text-sm text-[#94A3B8]">{m.description}</p>}
                {expanded === m.id && (
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <div>
                      <p className="mb-1 text-xs font-bold text-[#00F0FF]">up.sql</p>
                      <pre className="mono max-h-64 overflow-auto rounded-lg border border-[#1E293B] bg-black/70 p-3 text-xs text-[#E2E8F0]">{m.up_sql}</pre>
                    </div>
                    <div>
                      <p className="mb-1 text-xs font-bold text-[#FF2A55]">down.sql (rollback)</p>
                      <pre className="mono max-h-64 overflow-auto rounded-lg border border-[#1E293B] bg-black/70 p-3 text-xs text-[#E2E8F0]">{m.down_sql}</pre>
                    </div>
                  </div>
                )}
                {m.approval_state === "pending" && (
                  <div className="mt-3 flex gap-2">
                    {m.environment === "production" ? (
                      <button onClick={() => setProdConfirm({ mutation: m, input: "" })} className="btn-danger !px-4 !py-1.5 text-xs">Approve PRODUCTION step</button>
                    ) : (
                      <button onClick={() => approve(m, "approved")} className="btn-primary !px-4 !py-1.5 text-xs">Approve</button>
                    )}
                    <button onClick={() => approve(m, "rejected")} className="btn-secondary !px-4 !py-1.5 text-xs">Reject</button>
                  </div>
                )}
              </div>
            ))}
          </section>
        </div>
      </main>

      {prodConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur">
          <div className="panel-elevated w-full max-w-md border-[#FF2A55]/60 p-6">
            <h3 className="text-lg font-bold text-[#FF2A55]">PRODUCTION confirmation</h3>
            <p className="mt-2 text-sm text-[#CBD5E1]">
              You are approving <span className="font-semibold text-white">{prodConfirm.mutation.title}</span> against a production Supabase project. This mutates live data.
            </p>
            <input
              value={prodConfirm.input}
              onChange={(e) => setProdConfirm({ ...prodConfirm, input: e.target.value })}
              placeholder='Type "PRODUCTION"'
              className="mono mt-4 w-full rounded-lg border border-[#FF2A55]/50 bg-black px-3 py-2 text-sm text-white focus:border-[#FF2A55] focus:outline-none"
            />
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => approve(prodConfirm.mutation, "approved", "production", prodConfirm.input)}
                disabled={prodConfirm.input.trim() !== "PRODUCTION"}
                className="btn-danger flex-1 disabled:opacity-40"
              >
                Confirm PRODUCTION
              </button>
              <button onClick={() => setProdConfirm(null)} className="btn-secondary flex-1">Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
