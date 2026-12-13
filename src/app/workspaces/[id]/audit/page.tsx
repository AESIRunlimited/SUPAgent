"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { TopBar } from "@/components/TopBar";
import { apiFetch } from "@/lib/supabase/client";

interface ScanRun {
  id: string;
  status: string;
  files_scanned: number;
  uses_supabase_sdk: boolean;
  detected_sdks: string[];
  code_scan_signals: Record<string, number>;
  security_gaps: Array<{ code: string; severity: string; file: string; line: number; title: string; detail: string }>;
}

interface Connection {
  id: string;
  project_ref: string;
  organization_slug: string;
  environment: "branch_staging" | "production";
  status: string;
}

const FINDING_TONE: Record<string, string> = {
  CRITICAL_SERVICE_ROLE_EXPOSURE: "border-[#FF2A55]/50 text-[#FF2A55]",
  CRITICAL_RLS_DISABLED: "border-[#FF2A55]/50 text-[#FF2A55]",
  CRITICAL_PERMISSIVE_POLICY: "border-[#FF2A55]/50 text-[#FF2A55]",
  PERF_UNINDEXED_RLS_COLUMN: "border-[#EAB308]/50 text-[#EAB308]",
  DRIFT_DEPRECATED_AUTH_HELPERS: "border-[#EAB308]/50 text-[#EAB308]",
  MISSING_TYPE_SAFETY: "border-[#94A3B8]/50 text-[#94A3B8]"
};

export default function AuditPage() {
  const params = useParams<{ id: string }>();
  const workspaceId = params.id;

  const [runs, setRuns] = useState<ScanRun[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);

  const load = async () => {
    try {
      setRuns(await apiFetch<ScanRun[]>(`/api/v1/scan?workspace_id=${workspaceId}`));
      setConnections(await apiFetch<Connection[]>(`/api/v1/supabase/oauth/connections?workspace_id=${workspaceId}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const runScan = async () => {
    setScanning(true);
    setError(null);
    try {
      await apiFetch("/api/v1/scan", { method: "POST", json: { workspace_id: workspaceId } });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Scan failed");
    } finally {
      setScanning(false);
    }
  };

  const connect = async (environment: "branch_staging" | "production") => {
    setOauthBusy(true);
    try {
      const res = await apiFetch<{ authorize_url: string }>("/api/v1/supabase/oauth/start", {
        method: "POST",
        json: { workspace_id: workspaceId, environment, platform: "web" }
      });
      window.location.href = res.authorize_url;
    } catch (e) {
      setError(e instanceof Error ? e.message : "OAuth start failed");
      setOauthBusy(false);
    }
  };

  const revoke = async (connectionId: string) => {
    try {
      await apiFetch("/api/v1/supabase/oauth/revoke", { method: "POST", json: { connection_id: connectionId } });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Revoke failed");
    }
  };

  const latest = runs[0];

  return (
    <div className="min-h-screen bg-black">
      <TopBar />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-white">Security Audit</h1>
            <p className="mt-1 text-sm text-[#94A3B8]">Deterministic AST + SQL scan: service-role leaks, missing RLS, permissive policies, unindexed policy columns, helper drift, untyped clients.</p>
          </div>
          <button onClick={runScan} disabled={scanning} className="btn-primary">{scanning ? "Scanning…" : "Run branch scan"}</button>
        </div>

        {error && <div className="panel mt-6 border-[#FF2A55]/40 p-4 text-sm text-[#FF2A55]">{error}</div>}

        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <section className="panel p-5">
            <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Latest scan</h2>
            {!latest && <p className="mt-3 text-sm text-[#94A3B8]">No scans yet.</p>}
            {latest && (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="badge-cyan">{latest.status}</span>
                  <span className="badge-silver">{latest.files_scanned} files scanned</span>
                  <span className="badge-silver">{latest.uses_supabase_sdk ? "Supabase SDK detected" : "No Supabase SDK"}</span>
                </div>
                {latest.detected_sdks.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {latest.detected_sdks.map((sdk) => (
                      <span key={sdk} className="badge-silver mono text-[10px]">{sdk}</span>
                    ))}
                  </div>
                )}
                <div className="mt-5 space-y-3">
                  {latest.security_gaps.length === 0 && <p className="text-sm text-[#00F0FF]">✓ No security gaps detected.</p>}
                  {latest.security_gaps.map((gap, i) => (
                    <div key={i} className={`rounded-lg border bg-black/50 p-4 ${FINDING_TONE[gap.code] ?? "border-[#1E293B] text-[#CBD5E1]"}`}>
                      <p className="mono text-xs font-bold">{gap.code}</p>
                      <p className="mt-1 text-sm font-semibold text-white">{gap.title}</p>
                      <p className="mono mt-1 text-xs text-[#94A3B8]">{gap.file}:{gap.line}</p>
                      <p className="mt-2 text-sm text-[#CBD5E1]">{gap.detail}</p>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          <section className="space-y-6">
            <div className="panel p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Supabase Management API connections</h2>
              <p className="mt-2 text-xs text-[#94A3B8]">OAuth 2.0 · AES-256-GCM token vault · Branch/Staging default, Production typed.</p>
              <div className="mt-4 space-y-3">
                {connections.map((c) => (
                  <div key={c.id} className="flex items-center justify-between rounded-lg border border-[#1E293B] bg-[#0B0F19] p-3">
                    <div>
                      <p className="mono text-sm text-white">{c.project_ref}</p>
                      <p className="text-xs text-[#94A3B8]">{c.organization_slug}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {c.environment === "production" ? <span className="badge-production">PRODUCTION</span> : <span className="badge-staging">STAGING</span>}
                      <button onClick={() => revoke(c.id)} className="text-xs text-[#FF2A55] hover:underline">revoke</button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex gap-3">
                <button onClick={() => connect("branch_staging")} disabled={oauthBusy} className="btn-primary flex-1">Connect Branch / Staging</button>
                <button onClick={() => connect("production")} disabled={oauthBusy} className="btn-danger flex-1">Connect Production</button>
              </div>
            </div>

            <div className="panel p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Signal histogram</h2>
              {!latest || Object.keys(latest.code_scan_signals).length === 0 ? (
                <p className="mt-3 text-sm text-[#94A3B8]">Run a scan to populate signals.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {Object.entries(latest.code_scan_signals).map(([code, count]) => (
                    <div key={code} className="flex items-center justify-between">
                      <span className="mono text-xs text-[#CBD5E1]">{code}</span>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-[#0B0F19]">
                          <div className="h-full bg-[#00F0FF]" style={{ width: `${Math.min(count * 12, 100)}%` }} />
                        </div>
                        <span className="mono w-6 text-right text-xs text-[#00F0FF]">{count}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
