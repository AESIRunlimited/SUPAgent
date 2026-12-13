"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { TopBar } from "@/components/TopBar";
import { apiFetch } from "@/lib/supabase/client";
import { INTAKE_CATEGORIES, INTAKE_QUESTIONS } from "@/lib/supagent/catalog";
import { evaluateVisibility, intakeProgress, normalizeAnswers } from "@/lib/supagent/architectureEngine";

export default function IntakePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const workspaceId = params.id;

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [activeCategory, setActiveCategory] = useState(1);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const normalized = useMemo(() => normalizeAnswers(answers), [answers]);
  const visible = useMemo(() => evaluateVisibility(normalized), [normalized]);
  const progress = intakeProgress(normalized, visible);

  useEffect(() => {
    (async () => {
      try {
        const sessions = await apiFetch<Array<{ id: string; answers: Record<string, string[]> }>>(`/api/v1/intake/sessions?workspace_id=${workspaceId}`);
        if (sessions.length > 0) {
          setSessionId(sessions[0].id);
          setAnswers(sessions[0].answers ?? {});
        } else {
          const created = await apiFetch<{ id: string }>("/api/v1/intake/sessions", { method: "POST", json: { workspace_id: workspaceId } });
          setSessionId(created.id);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to open intake session");
      }
    })();
  }, [workspaceId]);

  const save = async (next: Record<string, string[]>) => {
    if (!sessionId) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/intake/sessions?session_id=${sessionId}`, { method: "PATCH", json: { answers: next } });
      setSavedAt(new Date().toLocaleTimeString());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Auto-save failed");
    } finally {
      setSaving(false);
    }
  };

  const toggle = (questionId: string, value: string, multiSelect: boolean) => {
    setAnswers((prev) => {
      const current = prev[questionId] ?? [];
      const next = multiSelect
        ? current.includes(value)
          ? current.filter((v) => v !== value)
          : [...current, value]
        : current.includes(value)
          ? []
          : [value];
      const updated = { ...prev, [questionId]: next };
      void save(updated);
      return updated;
    });
  };

  const addCustom = (questionId: string) => {
    const value = custom[questionId]?.trim();
    if (!value) return;
    toggle(questionId, value, true);
    setCustom((prev) => ({ ...prev, [questionId]: "" }));
  };

  const generatePlan = async () => {
    if (!sessionId) return;
    setGenerating(true);
    try {
      await apiFetch(`/api/v1/intake/sessions/${sessionId}/plan`, { method: "POST" });
      router.push(`/workspaces/${workspaceId}/approvals`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Plan generation failed");
    } finally {
      setGenerating(false);
    }
  };

  const categoryQuestions = INTAKE_QUESTIONS.filter((q) => q.categoryIndex === activeCategory && visible.includes(q.id));

  return (
    <div className="min-h-screen bg-black">
      <TopBar />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-white">Architecture Intake</h1>
            <p className="mt-1 text-sm text-[#94A3B8]">26 questions across 11 categories. Conditional questions appear as you answer. Auto-saved.</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="badge-silver">{saving ? "Saving…" : savedAt ? `Saved ${savedAt}` : "Auto-save on"}</span>
            <span className="badge-cyan">{progress}% complete</span>
            <button onClick={generatePlan} disabled={generating || progress < 60} className="btn-primary">
              {generating ? "Synthesizing…" : "Generate Architecture Plan"}
            </button>
          </div>
        </div>

        <div className="mt-6 h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F19]">
          <div className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#00F0FF] transition-all" style={{ width: `${progress}%` }} />
        </div>

        {error && <div className="panel mt-6 border-[#FF2A55]/40 p-4 text-sm text-[#FF2A55]">{error}</div>}

        <div className="mt-8 grid gap-6 lg:grid-cols-[240px_1fr]">
          <nav className="panel h-fit p-3">
            {INTAKE_CATEGORIES.map((c) => {
              const done = INTAKE_QUESTIONS.filter((q) => q.categoryIndex === c.index && visible.includes(q.id)).every((q) => (answers[q.id] ?? []).length > 0);
              return (
                <button
                  key={c.key}
                  onClick={() => setActiveCategory(c.index)}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${activeCategory === c.index ? "bg-[#2563EB]/15 text-white shadow-royal" : "text-[#94A3B8] hover:bg-[#0B0F19] hover:text-white"}`}
                >
                  <span>
                    <span className="mono mr-2 text-xs text-[#94A3B8]">{String(c.index).padStart(2, "0")}</span>
                    {c.label}
                  </span>
                  {done && <span className="text-[#00F0FF]">✓</span>}
                </button>
              );
            })}
          </nav>

          <div className="space-y-6">
            {categoryQuestions.length === 0 && <div className="panel p-6 text-sm text-[#94A3B8]">Answer earlier categories to unlock this one.</div>}
            {categoryQuestions.map((q) => {
              const selected = answers[q.id] ?? [];
              return (
                <div key={q.id} className={`panel p-5 ${selected.length > 0 ? "border-[#2563EB]/50" : ""}`}>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="font-semibold text-white">{q.prompt}</p>
                      <p className="mt-1 text-xs text-[#94A3B8]">{q.help}</p>
                    </div>
                    <span className="badge-silver shrink-0">{q.multiSelect ? "multi" : "single"}</span>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {q.options.map((o) => (
                      <button
                        key={o.value}
                        onClick={() => toggle(q.id, o.value, q.multiSelect)}
                        title={o.description}
                        className={`chip ${selected.includes(o.value) ? "chip-selected" : ""}`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  {q.allowCustom && (
                    <div className="mt-3 flex gap-2">
                      <input
                        value={custom[q.id] ?? ""}
                        onChange={(e) => setCustom((prev) => ({ ...prev, [q.id]: e.target.value }))}
                        onKeyDown={(e) => e.key === "Enter" && addCustom(q.id)}
                        placeholder="Custom answer…"
                        className="w-64 rounded-lg border border-[#1E293B] bg-black px-3 py-1.5 text-sm text-white placeholder-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                      />
                      <button onClick={() => addCustom(q.id)} className="btn-secondary !px-3 !py-1.5 text-xs">Add</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
