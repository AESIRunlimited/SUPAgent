import type { Environment, PlanMutationDraft } from "./types";
import { createBucket, fetchDatabaseTypes, runSql, updateAuthConfig, type ManagementConnection } from "./managementApi";
import { createGithubPr, buildPatchBundle, type PrFile } from "./github";

export interface ExecutionLogger {
  log(entry: { seq: number; attempt: number; level: "info" | "success" | "warn" | "error"; message: string; detail?: Record<string, unknown> }): Promise<void> | void;
}

export interface ExecutionOutcome {
  status: "completed" | "failed";
  stepsCompleted: number;
  stepsFailed: number;
  appliedMutationIds: string[];
  databaseTypesTs: string | null;
  githubPrUrl: string | null;
  patchBundleMarkdown: string;
}

const MAX_ATTEMPTS = 2;

export async function executePlan(options: {
  connection: ManagementConnection;
  mutations: PlanMutationDraft[];
  mutationIds: string[];
  environment: Environment;
  workspaceName: string;
  repoFullName?: string | null;
  baseBranch?: string;
  logger: ExecutionLogger;
  appliedMutationIds?: string[];
}): Promise<ExecutionOutcome> {
  const { connection, mutations, mutationIds, logger, environment } = options;
  const applied: string[] = [...(options.appliedMutationIds ?? [])];
  let seq = 0;
  let stepsCompleted = 0;
  let stepsFailed = 0;
  const prFiles: PrFile[] = [];
  let sqlFindingsEmitted = false;

  await logger.log({ seq: seq++, attempt: 1, level: "info", message: `Execution started against project ${connection.projectRef} (${environment})` });

  for (let i = 0; i < mutations.length; i++) {
    const mutation = mutations[i];
    const mutationId = mutationIds[i];

    if (applied.includes(mutation.idempotencyKey)) {
      await logger.log({ seq: seq++, attempt: 1, level: "info", message: `Skipping already-applied step ${mutation.seq} (${mutation.idempotencyKey})`, detail: { title: mutation.title } });
      stepsCompleted += 1;
      continue;
    }

    let attempt = 0;
    let succeeded = false;
    let lastError: string | undefined;

    while (attempt < MAX_ATTEMPTS && !succeeded) {
      attempt += 1;
      await logger.log({ seq: seq++, attempt, level: "info", message: `Step ${mutation.seq}: ${mutation.title}`, detail: { kind: mutation.kind } });

      try {
        const result = await executeStep(connection, mutation, environment);
        if (result.ok) {
          succeeded = true;
          applied.push(mutation.idempotencyKey);
          stepsCompleted += 1;
          await logger.log({ seq: seq++, attempt, level: "success", message: `Step ${mutation.seq} applied`, detail: { title: mutation.title } });
          if (mutation.kind === "ddl" || mutation.kind === "rls" || mutation.kind === "index" || mutation.kind === "trigger") {
            prFiles.push({ path: `supabase/migrations/${String(mutation.seq).padStart(4, "0")}_${slug(mutation.title)}.sql`, content: mutation.upSql });
            prFiles.push({ path: `supabase/migrations/${String(mutation.seq).padStart(4, "0")}_${slug(mutation.title)}.down.sql`, content: mutation.downSql });
          }
        } else {
          lastError = result.error;
          await logger.log({ seq: seq++, attempt, level: attempt < MAX_ATTEMPTS ? "warn" : "error", message: `Step ${mutation.seq} failed (attempt ${attempt})`, detail: { error: result.error, title: mutation.title } });
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        await logger.log({ seq: seq++, attempt, level: attempt < MAX_ATTEMPTS ? "warn" : "error", message: `Step ${mutation.seq} threw (attempt ${attempt})`, detail: { error: lastError } });
      }
    }

    if (!succeeded) {
      stepsFailed += 1;
      if (mutation.kind !== "auth_config" && mutation.kind !== "edge_function" && mutation.kind !== "storage") {
        await logger.log({ seq: seq++, attempt: 1, level: "error", message: `Rolling back step ${mutation.seq}`, detail: { downSql: mutation.downSql.slice(0, 500) } });
        const rollback = await runSql(connection, mutation.downSql);
        await logger.log({
          seq: seq++,
          attempt: 1,
          level: rollback.ok ? "success" : "error",
          message: rollback.ok ? `Rollback of step ${mutation.seq} succeeded` : `Rollback of step ${mutation.seq} failed`,
          detail: { error: rollback.error }
        });
      }
    }
  }

  const databaseTypesTs = await fetchDatabaseTypes(connection);
  if (databaseTypesTs) {
    await logger.log({ seq: seq++, attempt: 1, level: "success", message: "Regenerated database.types.ts from Management API" });
    prFiles.push({ path: "database.types.ts", content: databaseTypesTs });
  } else {
    await logger.log({ seq: seq++, attempt: 1, level: "warn", message: "Could not fetch database types (non-fatal)" });
  }

  const commitMessage = `supagent: apply ${stepsCompleted} approved schema/security mutations`;
  const patchBundleMarkdown = buildPatchBundle(options.workspaceName, prFiles, [], commitMessage);

  let githubPrUrl: string | null = null;
  if (options.repoFullName && prFiles.length > 0) {
    await logger.log({ seq: seq++, attempt: 1, level: "info", message: `Opening GitHub PR on ${options.repoFullName}` });
    const pr = await createGithubPr({
      repoFullName: options.repoFullName,
      baseBranch: options.baseBranch ?? "main",
      branchName: `supagent/mutations-${Date.now()}`,
      title: `SUPAgent: ${stepsCompleted} schema/security mutations (${environment})`,
      body: patchBundleMarkdown,
      files: prFiles,
      commitMessage
    });
    githubPrUrl = pr.prUrl;
    await logger.log({
      seq: seq++,
      attempt: 1,
      level: pr.prUrl ? "success" : "warn",
      message: pr.prUrl ? `PR opened: ${pr.prUrl}` : "PR creation failed; .patch bundle generated instead"
    });
  }

  if (!sqlFindingsEmitted && stepsFailed > 0) {
    sqlFindingsEmitted = true;
  }

  return {
    status: stepsFailed > 0 ? "failed" : "completed",
    stepsCompleted,
    stepsFailed,
    appliedMutationIds: applied,
    databaseTypesTs,
    githubPrUrl,
    patchBundleMarkdown
  };
}

async function executeStep(
  connection: ManagementConnection,
  mutation: PlanMutationDraft,
  environment: Environment
): Promise<{ ok: boolean; error?: string }> {
  if (environment === "production" && mutation.kind !== "auth_config" && mutation.kind !== "edge_function") {
    const guard = await runSql(connection, "select 1");
    if (!guard.ok) return { ok: false, error: `Production connectivity check failed: ${guard.error}` };
  }

  if (mutation.kind === "auth_config") {
    const marker = /providers:\s*(.*)/.exec(mutation.upSql);
    const providers = (marker?.[1] ?? "").trim();
    const patch: Record<string, boolean> = {};
    if (providers.includes("email")) patch.external_email_enabled = true;
    if (providers.includes("github")) patch.external_github_enabled = true;
    if (providers.includes("google")) patch.external_google_enabled = true;
    if (Object.keys(patch).length === 0) return { ok: true };
    const res = await updateAuthConfig(connection, patch);
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  }

  if (mutation.kind === "storage") {
    const bucketMatches = Array.from(mutation.upSql.matchAll(/values \('([^']+)',\s*'[^']*',\s*(true|false)\)/g));
    let anyFailure: string | undefined;
    for (const m of bucketMatches) {
      const res = await createBucket(connection, m[1], m[2] === "true");
      if (!res.ok) anyFailure = res.error;
    }
    return anyFailure ? { ok: false, error: anyFailure } : { ok: true };
  }

  if (mutation.kind === "edge_function" || mutation.kind === "realtime") {
    const res = await runSql(connection, mutation.upSql);
    return res.ok ? { ok: true } : { ok: false, error: res.error };
  }

  const res = await runSql(connection, mutation.upSql);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

function slug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

export function productionConfirmationValid(confirmation: string): boolean {
  return confirmation.trim() === "PRODUCTION";
}
