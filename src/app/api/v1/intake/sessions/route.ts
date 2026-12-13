import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";
import { z } from "zod";
import { evaluateVisibility, intakeProgress, normalizeAnswers } from "@/lib/supagent/architectureEngine";

const CreateSession = z.object({ workspace_id: z.string().uuid() });

export async function POST(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const parsed = CreateSession.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "workspace_id required", 400);
  const workspace = await assertOwned("workspaces", parsed.data.workspace_id, auth.userId);
  if (!workspace) return fail("NOT_FOUND", "Workspace not found", 404);

  const { data, error } = await controlPlaneAdmin()
    .from("intake_sessions")
    .insert({ workspace_id: parsed.data.workspace_id, user_id: auth.userId })
    .select()
    .single();
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok(data, { status: 201 });
}

export async function GET(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const workspaceId = new URL(request.url).searchParams.get("workspace_id");
  if (!workspaceId) return fail("INVALID_QUERY", "workspace_id required", 400);
  const { data, error } = await controlPlaneAdmin()
    .from("intake_sessions")
    .select("*")
    .eq("user_id", auth.userId)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok(data);
}

export async function PATCH(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id");
  if (!sessionId) return fail("INVALID_QUERY", "session_id required", 400);
  const body = (await request.json().catch(() => ({}))) as { answers?: Record<string, string | string[]> };
  const answers = normalizeAnswers(body.answers ?? {});
  const visible = evaluateVisibility(answers);

  const session = await assertOwned("intake_sessions", sessionId, auth.userId);
  if (!session) return fail("NOT_FOUND", "Session not found", 404);

  const rows = Object.entries(answers)
    .filter(([, selected]) => selected.length > 0)
    .map(([questionId, selected]) => ({
      session_id: sessionId,
      user_id: auth.userId,
      question_id: questionId,
      selected
    }));

  if (rows.length > 0) {
    const { error } = await controlPlaneAdmin()
      .from("intake_answers")
      .upsert(rows, { onConflict: "session_id,question_id" });
    if (error) return fail("DB_ERROR", error.message, 500);
  }

  const { data, error } = await controlPlaneAdmin()
    .from("intake_sessions")
    .update({
      answers,
      visible_question_ids: visible,
      progress: intakeProgress(answers, visible),
      status: intakeProgress(answers, visible) === 100 ? "completed" : "in_progress"
    })
    .eq("id", sessionId)
    .select()
    .single();
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok(data);
}
