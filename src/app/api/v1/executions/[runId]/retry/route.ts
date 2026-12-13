import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";
import { RetryStepRequest } from "@/lib/supagent/openapi";
import { executePlan } from "@/lib/supagent/executionEngine";
import type { ManagementConnection } from "@/lib/supagent/managementApi";

export async function POST(request: Request, ctx: { params: Promise<{ runId: string }> }) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const { runId } = await ctx.params;
  const parsed = RetryStepRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "run_id and seq required", 400);

  const run = await assertOwned("execution_runs", runId, auth.userId);
  if (!run) return fail("NOT_FOUND", "Execution run not found", 404);
  if (!run.connection_id) return fail("NO_CONNECTION", "Run has no stored connection", 400);

  const connection = await assertOwned("supabase_oauth_connections", run.connection_id as string, auth.userId);
  if (!connection || connection.status !== "connected") return fail("CONNECTION_INACTIVE", "Connection is not active", 400);

  const failedLogs = await controlPlaneAdmin()
    .from("execution_step_logs")
    .select("*")
    .eq("run_id", runId)
    .eq("level", "error")
    .order("seq");
  if (failedLogs.error) return fail("DB_ERROR", failedLogs.error.message, 500);

  const { data: mutations } = await controlPlaneAdmin()
    .from("plan_mutations")
    .select("*")
    .eq("plan_id", run.plan_id)
    .eq("approval_state", "approved")
    .order("seq");

  const retryable = mutations ?? [];
  if (retryable.length === 0) return fail("NOTHING_TO_RETRY", "No approved mutations left to retry", 400);

  const { data: newRun, error } = await controlPlaneAdmin()
    .from("execution_runs")
    .insert({
      plan_id: run.plan_id,
      workspace_id: run.workspace_id,
      user_id: auth.userId,
      connection_id: run.connection_id,
      project_ref: run.project_ref,
      environment: run.environment,
      status: "running",
      steps_total: retryable.length
    })
    .select()
    .single();
  if (error) return fail("DB_ERROR", error.message, 500);

  const mgmtConnection: ManagementConnection = {
    id: run.connection_id as string,
    projectRef: run.project_ref as string,
    environment: run.environment as "branch_staging" | "production",
    encryptedAccessToken: connection.encrypted_access_token as string
  };

  const logger = {
    log: async (entry: { seq: number; attempt: number; level: string; message: string; detail?: Record<string, unknown> }) => {
      await controlPlaneAdmin().from("execution_step_logs").insert({
        run_id: newRun.id,
        user_id: auth.userId,
        seq: entry.seq,
        attempt: entry.attempt,
        level: entry.level,
        message: entry.message,
        detail: entry.detail ?? null
      });
    }
  };

  const execution = executePlan({
    connection: mgmtConnection,
    mutations: retryable.map((m) => ({
      seq: m.seq,
      kind: m.kind,
      title: m.title,
      description: m.description,
      environment: run.environment as "branch_staging" | "production",
      upSql: m.up_sql,
      downSql: m.down_sql,
      idempotencyKey: m.idempotency_key
    })),
    mutationIds: retryable.map((m) => m.id),
    environment: run.environment as "branch_staging" | "production",
    workspaceName: "workspace-retry",
    repoFullName: null,
    logger,
    appliedMutationIds: (run.idempotency_keys as string[]) ?? []
  });

  void execution.then(async (outcome) => {
    await controlPlaneAdmin()
      .from("execution_runs")
      .update({
        status: outcome.status,
        steps_completed: outcome.stepsCompleted,
        steps_failed: outcome.stepsFailed,
        database_types_ts: outcome.databaseTypesTs,
        patch_bundle_markdown: outcome.patchBundleMarkdown,
        idempotency_keys: outcome.appliedMutationIds,
        completed_at: new Date().toISOString()
      })
      .eq("id", newRun.id);
  }).catch(async () => {
    await controlPlaneAdmin().from("execution_runs").update({ status: "failed" }).eq("id", newRun.id);
  });

  return ok(newRun, { status: 202 });
}
