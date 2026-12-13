import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";

export async function GET(request: Request, ctx: { params: Promise<{ runId: string }> }) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const { runId } = await ctx.params;
  const run = await assertOwned("execution_runs", runId, auth.userId);
  if (!run) return fail("NOT_FOUND", "Execution run not found", 404);

  const { data: logs, error } = await controlPlaneAdmin()
    .from("execution_step_logs")
    .select("*")
    .eq("run_id", runId)
    .order("seq");
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok({ run, logs });
}
