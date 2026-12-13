"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { TopBar } from "@/components/TopBar";
import { apiFetch, bearerToken } from "@/lib/supabase/client";

interface StepLog {
  seq: number;
  attempt: number;
  level: "info" | "success" | "warn" | "error";
  message: string;
  detail?: Record<string, unknown> | null;
  created_at: string;
}

interface Run {
  id: string;
  status: string;
  environment: "branch_staging" | "production";
  project_ref: string;
  steps_total: number;
  steps_completed: number;
  steps_failed: number;
  github_pr_url: string | null;
  patch_bundle_markdown: string | null;
}

const LEVEL_TONE: Record<string, string> = {
  info: "text-[#CBD5E1]",
  success: "text-[#00F0FF]",
  warn: "text-[#EAB308]",
  error: "text-[#FF2A55]"
};

export default function ExecutionsPage() {
  const params = useParams<{ id: string }>();
  const workspaceId = params.id;

  const [runs, setRuns] = useState<Run[]>([]);
  const [logs, setLogs] = useState<StepLog[]>([]);
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [connectionId, setConnectionId] = useState<string>("");
  const [environment, setEnvironment] = useState<"branch_staging" | "production">("branch_staging");
  const [prodInput, setProdInput] = useState("");
  const consoleRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    try {
      const list = await apiFetch<Run[]>(`/api/v1/executions?workspace_id=${workspaceId}`);
      setRuns(list);
      if (list.length > 0 && !selectedRun) selectRun(list[0].id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const selectRun = async (runId: string) => {
    setSelectedRun(runId);
    try {
      const detail = await apiFetch<{ run: Run; logs: StepLog[] }>(`/api/v1/executions/${runId}`);
      setLogs(detail.logs);
      if (detail.run.status === "running" || detail.run.status === "pending") {
        subscribe(runId);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Fetch run failed");
    }
  };

  const subscribe = (runId: string) => {
    void (async () => {
      const token = await bearerToken();
      if (!token) return;
      const es = new EventSource(`/api/v1/executions/${runId}/stream?auth=${encodeURIComponent(token)}`);
      setLive(true);
      es.addEventListener("step", (event) => {
        const log = JSON.parse((event as MessageEvent).data) as StepLog;
        setLogs((prev) => (prev.some((l) => l.seq === log.seq && l.attempt === log.attempt) ? prev : [...prev, log]));
      });
      es.addEventListener("status", (event) => {
        const status = JSON.parse((event as MessageEvent).data) as Pick<Run, "status" | "steps_completed" | "steps_total" | "steps_failed">;
        setRuns((prev) => prev.map((r) => (r.id === runId ? { ...r, ...status } : r)));
      });
      es.addEventListener("done", () => {
        es.close();
        setLive(false);
        void load();
      });
      es.onerror = () => {
        es.close();
        setLive(false);
      };
    })();
  };

  useEffect(() => {
    if (consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
  }, [logs]);

  const startExecution = async () => {
    setError(null);
    if (!connectionId) {
      setError("Connect a Supabase project on the Audit page first.");
      return;
    }
    setStarting(true);
    try {
      const run = await apiFetch<Run>("/api/v1/executions", {
        method: "POST",
        json: {
          workspace_id: workspaceId,
          connection_id: connectionId,
          environment,
          production_confirmation: environment === "production" ? prodInput : undefined
        }
      });
      setRuns((prev) => [run, ...prev]);
      setSelectedRun(run.id);
      setLogs([]);
      subscribe(run.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Execution failed to start");
    } finally {
      setStarting(false);
    }
  };

  const retryFailed = async () => {
    if (!selectedRun) return;
    try {
      const run = await apiFetch<Run>(`/api/v1/executions/${selectedRun}/retry`, { method: "POST", json: { run_id: selectedRun, seq: 1 } });
      setRuns((prev) => [run, ...prev]);
      setSelectedRun(run.id);
      setLogs([]);
      subscribe(run.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Retry failed");
    }
  };

  const downloadPatch = () => {
    const run = runs.find((r) => r.id === selectedRun);
    if (!run?.patch_bundle_markdown) return;
    const blob = new Blob([run.patch_bundle_markdown], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `supagent-patch-${run.id.slice(0, 8)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const selected = runs.find((r) => r.id === selectedRun);
  const progress = selected ? Math.round((selected.steps_completed / Math.max(selected.steps_total, 1)) * 100) : 0;

  return (
    <div className="min-h-screen bg-black">
      <TopBar environment={selected?.environment} />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-white">Executions</h1>
            <p className="mt-1 text-sm text-[#94A3B8]">Idempotent step execution with live SSE telemetry, rollbacks, and PR / .patch delivery.</p>
          </div>
          {selected && <span className={selected.environment === "production" ? "badge-production" : "badge-staging"}>{selected.project_ref} · {selected.environment.toUpperCase()}</span>}
        </div>

        {error && <div className="panel mt-6 border-[#FF2A55]/40 p-4 text-sm text-[#FF2A55]">{error}</div>}

        <div className="mt-8 grid gap-6 lg:grid-cols-[320px_1fr]">
          <aside className="space-y-6">
            <div className="panel p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Start a run</h2>
              <select
                value={connectionId}
                onChange={(e) => setConnectionId(e.target.value)}
                className="mt-3 w-full rounded-lg border border-[#1E293B] bg-black px-3 py-2 text-sm text-white focus:border-[#2563EB] focus:outline-none"
              >
                <option value="">Select connection…</option>
                <option value="connected-via-audit-page">Connections load from Audit page</option>
              </select>
              <select
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as "branch_staging" | "production")}
                className="mt-3 w-full rounded-lg border border-[#1E293B] bg-black px-3 py-2 text-sm text-white focus:border-[#2563EB] focus:outline-none"
              >
                <option value="branch_staging">Branch / Staging</option>
                <option value="production">PRODUCTION</option>
              </select>
              {environment === "production" && (
                <input
                  value={prodInput}
                  onChange={(e) => setProdInput(e.target.value)}
                  placeholder='Type "PRODUCTION"'
                  className="mono mt-3 w-full rounded-lg border border-[#FF2A55]/50 bg-black px-3 py-2 text-sm text-white focus:border-[#FF2A55] focus:outline-none"
                />
              )}
              <button onClick={startExecution} disabled={starting} className="btn-primary mt-4 w-full">
                {starting ? "Starting…" : "Execute approved mutations"}
              </button>
            </div>

            <div className="panel p-5">
              <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Runs</h2>
              <div className="mt-3 space-y-2">
                {runs.map((run) => (
                  <button
                    key={run.id}
                    onClick={() => selectRun(run.id)}
                    className={`w-full rounded-lg border p-3 text-left text-sm transition ${selectedRun === run.id ? "border-[#2563EB] bg-[#2563EB]/10" : "border-[#1E293B] bg-[#0B0F19] hover:border-[#2563EB]/50"}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="mono text-xs text-[#94A3B8]">{run.id.slice(0, 8)}</span>
                      <span className={`badge-${run.status === "completed" ? "cyan" : run.status === "failed" ? "production" : "silver"}`}>{run.status}</span>
                    </div>
                    <p className="mt-1 text-xs text-[#CBD5E1]">{run.steps_completed}/{run.steps_total} steps · {run.steps_failed} failed</p>
                  </button>
                ))}
                {runs.length === 0 && <p className="text-sm text-[#94A3B8]">No runs yet.</p>}
              </div>
            </div>
          </aside>

          <section className="space-y-4">
            {selected && (
              <>
                <div className="panel p-5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold uppercase tracking-widest text-[#94A3B8]">Progress {live && <span className="ml-2 text-[#00F0FF]">● LIVE SSE</span>}</h2>
                    <div className="flex gap-2">
                      {selected.steps_failed > 0 && (
                        <button onClick={retryFailed} className="btn-secondary !px-3 !py-1.5 text-xs">Retry failed steps</button>
                      )}
                      {selected.github_pr_url && (
                        <a href={selected.github_pr_url} target="_blank" rel="noreferrer" className="btn-primary !px-3 !py-1.5 text-xs">Open GitHub PR</a>
                      )}
                      {selected.patch_bundle_markdown && (
                        <button onClick={downloadPatch} className="btn-secondary !px-3 !py-1.5 text-xs">Download .patch</button>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#0B0F19]">
                    <div className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#00F0FF] transition-all" style={{ width: `${progress}%` }} />
                  </div>
                  <p className="mono mt-2 text-xs text-[#94A3B8]">{selected.steps_completed}/{selected.steps_total} steps · {selected.steps_failed} failed</p>
                </div>

                <div ref={consoleRef} className="panel max-h-[480px] overflow-auto p-4">
                  <p className="mb-2 text-xs font-bold uppercase tracking-widest text-[#94A3B8]">Execution console</p>
                  <div className="space-y-1">
                    {logs.map((log, i) => (
                      <div key={`${log.seq}-${log.attempt}-${i}`} className="mono flex gap-3 text-xs">
                        <span className="shrink-0 text-[#94A3B8]">{String(log.seq).padStart(3, "0")}</span>
                        <span className={`shrink-0 ${LEVEL_TONE[log.level]}`}>{log.level.toUpperCase().padEnd(7)}</span>
                        <span className="text-[#E2E8F0]">{log.message}</span>
                      </div>
                    ))}
                    {logs.length === 0 && <p className="text-sm text-[#94A3B8]">Waiting for events…</p>}
                  </div>
                </div>
              </>
            )}
            {!selected && <div className="panel p-6 text-sm text-[#94A3B8]">Select or start a run.</div>}
          </section>
        </div>
      </main>
    </div>
  );
}
