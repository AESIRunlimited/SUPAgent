import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";
import { synthesizePlan } from "@/lib/supagent/architectureEngine";

export async function POST(request: Request, ctx: { params: Promise<{ sessionId: string }> }) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const { sessionId } = await ctx.params;
  const session = await assertOwned("intake_sessions", sessionId, auth.userId);
  if (!session) return fail("NOT_FOUND", "Session not found", 404);

  const synthesis = synthesizePlan(session.answers as Record<string, string[]>);
  if (synthesis.mutations.length === 0) {
    return fail("EMPTY_PLAN", "Answer at least the core-data questions to synthesize a plan", 400);
  }

  const { data: plan, error } = await controlPlaneAdmin()
    .from("architecture_plans")
    .insert({
      workspace_id: session.workspace_id,
      session_id: sessionId,
      user_id: auth.userId,
      ddl_sql: synthesis.ddlSql,
      conflicts: synthesis.conflicts,
      warnings: synthesis.conflicts.filter((c) => c.severity === "warning"),
      quota_estimate: synthesis.quota
    })
    .select()
    .single();
  if (error) return fail("DB_ERROR", error.message, 500);

  const mutationRows = synthesis.mutations.map((m) => ({
    plan_id: plan.id,
    user_id: auth.userId,
    seq: m.seq,
    kind: m.kind,
    title: m.title,
    description: m.description,
    environment: m.environment,
    up_sql: m.upSql,
    down_sql: m.downSql,
    idempotency_key: m.idempotencyKey
  }));
  const { data: mutations, error: mutationError } = await controlPlaneAdmin()
    .from("plan_mutations")
    .insert(mutationRows)
    .select();
  if (mutationError) return fail("DB_ERROR", mutationError.message, 500);

  await controlPlaneAdmin().from("intake_sessions").update({ status: "completed" }).eq("id", sessionId);

  return ok({ plan, mutations, synthesis }, { status: 201 });
}
