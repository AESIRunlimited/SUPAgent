"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { TopBar } from "@/components/TopBar";
import { apiFetch, supabaseBrowser } from "@/lib/supabase/client";

interface Workspace {
  id: string;
  name: string;
  source_type: "github" | "snapshot";
  repo_full_name: string | null;
  default_branch: string | null;
  detected_frameworks: string[];
  tenancy_model: string | null;
}

interface Entitlements {
  plan: string;
  limits: { workspaces: number; repoScans: number; executions: number };
}

export default function DashboardPage() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [entitlements, setEntitlements] = useState<Entitlements | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", repo_full_name: "", source_type: "github" as "github" | "snapshot" });

  useEffect(() => {
    (async () => {
      const supabase = supabaseBrowser();
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        const email = prompt("SUPAgent uses Supabase Auth. Enter your email to receive a magic link:");
        if (!email) {
          setAuthError("Sign in with a Supabase magic link to use the control plane.");
          return;
        }
        const { error } = await supabase.auth.signInWithOtp({ email });
        setAuthError(error ? error.message : `Magic link sent to ${email}. Open it, then reload this page.`);
        return;
      }
      try {
        setWorkspaces(await apiFetch<Workspace[]>("/api/v1/workspaces"));
        setEntitlements(await apiFetch<Entitlements>("/api/v1/billing/entitlements"));
      } catch (error) {
        setAuthError(error instanceof Error ? error.message : "Failed to load workspaces");
      }
    })();
  }, []);

  const create = async () => {
    if (!form.name) return;
    setCreating(true);
    try {
      await apiFetch("/api/v1/workspaces", { method: "POST", json: { ...form, default_branch: "main" } });
      setForm({ name: "", repo_full_name: "", source_type: "github" });
      setWorkspaces(await apiFetch<Workspace[]>("/api/v1/workspaces"));
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Create failed");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-black">
      <TopBar />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <h1 className="text-3xl font-bold text-white">Workspaces</h1>
        <p className="mt-2 text-[#94A3B8]">Connect a GitHub repo or upload a snapshot, then run intake → audit → approvals → execution.</p>

        {authError && <div className="panel mt-6 border-[#FF2A55]/40 p-4 text-sm text-[#FF2A55]">{authError}</div>}

        <div className="mt-8 grid gap-6 lg:grid-cols-3">
          <div className="panel p-5 lg:col-span-2">
            <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Your workspaces</h2>
            <div className="mt-4 space-y-3">
              {workspaces.length === 0 && <p className="text-sm text-[#94A3B8]">No workspaces yet — create one on the right.</p>}
              {workspaces.map((w) => (
                <div key={w.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1E293B] bg-[#0B0F19] p-4">
                  <div>
                    <p className="font-semibold text-white">{w.name}</p>
                    <p className="mono mt-1 text-xs text-[#94A3B8]">
                      {w.source_type === "github" ? w.repo_full_name : "uploaded snapshot"} · {w.default_branch ?? "main"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Link href={`/workspaces/${w.id}/intake`} className="btn-secondary !px-3 !py-1.5 text-xs">Intake</Link>
                    <Link href={`/workspaces/${w.id}/audit`} className="btn-secondary !px-3 !py-1.5 text-xs">Audit</Link>
                    <Link href={`/workspaces/${w.id}/approvals`} className="btn-secondary !px-3 !py-1.5 text-xs">Approvals</Link>
                    <Link href={`/workspaces/${w.id}/executions`} className="btn-secondary !px-3 !py-1.5 text-xs">Executions</Link>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-6">
            <div className="panel p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">New workspace</h2>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Workspace name"
                className="mt-3 w-full rounded-lg border border-[#1E293B] bg-black px-3 py-2 text-sm text-white placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
              />
              <select
                value={form.source_type}
                onChange={(e) => setForm({ ...form, source_type: e.target.value as "github" | "snapshot" })}
                className="mt-3 w-full rounded-lg border border-[#1E293B] bg-black px-3 py-2 text-sm text-white focus:border-[#2563EB] focus:outline-none"
              >
                <option value="github">GitHub repo</option>
                <option value="snapshot">Uploaded snapshot</option>
              </select>
              {form.source_type === "github" && (
                <input
                  value={form.repo_full_name}
                  onChange={(e) => setForm({ ...form, repo_full_name: e.target.value })}
                  placeholder="owner/repo"
                  className="mono mt-3 w-full rounded-lg border border-[#1E293B] bg-black px-3 py-2 text-sm text-white placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                />
              )}
              <button onClick={create} disabled={creating || !form.name} className="btn-primary mt-4 w-full">
                {creating ? "Creating…" : "Create workspace"}
              </button>
            </div>

            {entitlements && (
              <div className="panel p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Plan</h2>
                  <span className="badge-cyan">{entitlements.plan.toUpperCase()}</span>
                </div>
                <ul className="mt-3 space-y-1 text-sm text-[#CBD5E1]">
                  <li>{entitlements.limits.workspaces} workspace(s)</li>
                  <li>{entitlements.limits.repoScans} repo scans / mo</li>
                  <li>{entitlements.limits.executions} executions / mo</li>
                </ul>
                <Link href="/settings/billing" className="btn-secondary mt-4 w-full">Manage billing</Link>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
