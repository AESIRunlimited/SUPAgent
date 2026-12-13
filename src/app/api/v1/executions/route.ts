import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";
import { ExecuteRequest } from "@/lib/supagent/openapi";
import { executePlan, productionConfirmationValid } from "@/lib/supagent/executionEngine";
import { decryptToken } from "@/lib/supagent/crypto";
import type { ManagementConnection } from "@/lib/supagent/managementApi";

export async function GET(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const planId = new URL(request.url).searchParams.get("plan_id");
  const workspaceId = new URL(request.url).searchParams.get("workspace_id");
  let query = controlPlaneAdmin().from("execution_runs").select("*").eq("user_id", auth.userId).order("created_at", { ascending: false });
  if (planId) query = query.eq("plan_id", planId);
  if (workspaceId) query = query.eq("workspace_id", workspaceId);
  const { data, error } = await query;
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok(data);
}

export async function POST(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const parsed = ExecuteRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "Invalid execution request", 400, parsed.error.flatten());

  const { plan_id: planIdRaw, workspace_id, connection_id, environment } = parsed.data;

  let planId: string;
  if (planIdRaw) {
    planId = planIdRaw;
  } else {
    if (!workspace_id) return fail("INVALID_BODY", "plan_id or workspace_id required", 400);
    const { data: plans } = await controlPlaneAdmin()
      .from("architecture_plans")
      .select("id, workspace_id")
      .eq("user_id", auth.userId)
      .eq("workspace_id", workspace_id)
      .order("created_at", { ascending: false })
      .limit(1);
    if (!plans || plans.length === 0) return fail("NOT_FOUND", "Generate an architecture plan for this workspace first", 404);
    planId = String(plans[0].id);
  }

  const plan = await assertOwned("architecture_plans", planId, auth.userId);
  if (!plan) return fail("NOT_FOUND", "Plan not found", 404);

  const connection = (await assertOwned("supabase_oauth_connections", connection_id, auth.userId)) as
    | (Record<string, unknown> & {
        project_ref: string;
        environment: string;
        encrypted_access_token: string;
      })
    | null;
  if (!connection) return fail("NOT_FOUND", "OAuth connection not found", 404);
  if (connection.status !== "connected") return fail("CONNECTION_INACTIVE", "Connection is not active", 400);

  if (environment === "production") {
    if (!productionConfirmationValid(parsed.data.production_confirmation ?? "")) {
      return fail("PRODUCTION_CONFIRMATION_REQUIRED", 'Type PRODUCTION to confirm executing against a production project', 403);
    }
    if (connection.environment !== "production") {
      return fail("ENVIRONMENT_MISMATCH", "The selected connection is not a production connection", 400);
    }
  } else if (connection.environment !== "branch_staging") {
    return fail("ENVIRONMENT_MISMATCH", "The selected connection is not a branch/staging connection", 400);
  }

  const { data: mutations, error: mutationError } = await controlPlaneAdmin()
    .from("plan_mutations")
    .select("*")
    .eq("plan_id", planId)
    .eq("approval_state", "approved")
    .order("seq");
  if (mutationError) return fail("DB_ERROR", mutationError.message, 500);
  if (mutations.length === 0) return fail("NOTHING_APPROVED", "Approve at least one mutation first", 400);

  const workspace = await assertOwned("workspaces", plan.workspace_id as string, auth.userId);
  const { data: run, error: runError } = await controlPlaneAdmin()
    .from("execution_runs")
    .insert({
      plan_id: planId,
      workspace_id: plan.workspace_id as string,
      user_id: auth.userId,
      connection_id,
      project_ref: connection.project_ref,
      environment,
      status: "running",
      steps_total: mutations.length
    })
    .select()
    .single();
  if (runError) return fail("DB_ERROR", runError.message, 500);

  const mgmtConnection: ManagementConnection = {
    id: connection_id,
    projectRef: connection.project_ref,
    environment,
    encryptedAccessToken: connection.encrypted_access_token
  };

  const logger = {
    log: async (entry: { seq: number; attempt: number; level: string; message: string; detail?: Record<string, unknown> }) => {
      await controlPlaneAdmin().from("execution_step_logs").insert({
        run_id: run.id,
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
    mutations: mutations.map((m) => ({
      seq: m.seq,
      kind: m.kind,
      title: m.title,
      description: m.description,
      environment,
      upSql: m.up_sql,
      downSql: m.down_sql,
      idempotencyKey: m.idempotency_key
    })),
    mutationIds: mutations.map((m) => m.id),
    environment,
    workspaceName: (workspace?.name as string) ?? "workspace",
    repoFullName: (workspace?.repo_full_name as string) ?? null,
    baseBranch: (workspace?.default_branch as string) ?? "main",
    logger
  });

  void execution.then(async (outcome) => {
    await controlPlaneAdmin()
      .from("execution_runs")
      .update({
        status: outcome.status,
        steps_completed: outcome.stepsCompleted,
        steps_failed: outcome.stepsFailed,
        database_types_ts: outcome.databaseTypesTs,
        github_pr_url: outcome.githubPrUrl,
        patch_bundle_markdown: outcome.patchBundleMarkdown,
        idempotency_keys: outcome.appliedMutationIds,
        completed_at: new Date().toISOString()
      })
      .eq("id", run.id);
    await controlPlaneAdmin()
      .from("plan_mutations")
      .update({ approval_state: "executed" })
      .in("id", mutations.map((m) => m.id))
      .eq("approval_state", "approved");
    await controlPlaneAdmin().from("architecture_plans").update({ status: outcome.status === "completed" ? "executed" : "failed" }).eq("id", planId);
    await controlPlaneAdmin().from("audit_logs").insert({
      user_id: auth.userId,
      workspace_id: plan.workspace_id as string,
      action: "execution.completed",
      target_type: "execution_run",
      target_id: run.id,
      environment,
      metadata: { steps_completed: outcome.stepsCompleted, steps_failed: outcome.stepsFailed }
    });
  }).catch(async (error: unknown) => {
    await controlPlaneAdmin()
      .from("execution_runs")
      .update({ status: "failed", completed_at: new Date().toISOString() })
      .eq("id", run.id);
    await controlPlaneAdmin().from("execution_step_logs").insert({
      run_id: run.id,
      user_id: auth.userId,
      seq: 999_999,
      attempt: 1,
      level: "error",
      message: error instanceof Error ? error.message : String(error)
    });
  });

  return ok(run, { status: 202 });
}
