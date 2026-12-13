import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";
import { ScanRequest } from "@/lib/supagent/openapi";
import { scanRepository } from "@/lib/supagent/repoScanner";

const SCANNABLE = /\.(ts|tsx|js|jsx|mjs|cjs|sql)$/i;
const MAX_FILES = 150;

async function fetchGithubFiles(repo: string, ref: string): Promise<Array<{ path: string; content: string }>> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "supagent"
  };
  const token = process.env.GITHUB_TOKEN;
  if (token && !token.includes("placeholder")) headers.Authorization = `Bearer ${token}`;

  const treeRes = await fetch(`https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, { headers });
  if (!treeRes.ok) throw new Error(`GitHub tree fetch failed: ${treeRes.status}`);
  const tree = (await treeRes.json()) as { tree: Array<{ path: string; type: string; sha: string }> };

  const candidates = tree.tree
    .filter((n) => n.type === "blob" && SCANNABLE.test(n.path) && !n.path.includes("node_modules/"))
    .slice(0, MAX_FILES);

  const files: Array<{ path: string; content: string }> = [];
  for (const node of candidates) {
    const blobRes = await fetch(`https://api.github.com/repos/${repo}/git/blobs/${node.sha}`, { headers });
    if (!blobRes.ok) continue;
    const blob = (await blobRes.json()) as { content: string; encoding: string };
    if (blob.encoding === "base64") {
      files.push({ path: node.path, content: Buffer.from(blob.content, "base64").toString("utf8") });
    }
  }
  return files;
}

export async function GET(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const workspaceId = new URL(request.url).searchParams.get("workspace_id");
  if (!workspaceId) return fail("INVALID_QUERY", "workspace_id required", 400);
  const workspace = await assertOwned("workspaces", workspaceId, auth.userId);
  if (!workspace) return fail("NOT_FOUND", "Workspace not found", 404);
  const { data, error } = await controlPlaneAdmin()
    .from("repo_scan_runs")
    .select("*")
    .eq("user_id", auth.userId)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok(data);
}

export async function POST(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const parsed = ScanRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "Invalid scan request", 400, parsed.error.flatten());

  const workspace = await assertOwned("workspaces", parsed.data.workspace_id, auth.userId);
  if (!workspace) return fail("NOT_FOUND", "Workspace not found", 404);

  const { data: run, error } = await controlPlaneAdmin()
    .from("repo_scan_runs")
    .insert({ workspace_id: workspace.id, user_id: auth.userId, status: "running" })
    .select()
    .single();
  if (error) return fail("DB_ERROR", error.message, 500);

  try {
    let files: Array<{ path: string; content: string }>;
    if (parsed.data.snapshot) {
      files = parsed.data.snapshot.files;
    } else if (parsed.data.github_repo) {
      files = await fetchGithubFiles(parsed.data.github_repo, parsed.data.github_ref);
    } else if (workspace.source_type === "github" && workspace.repo_full_name) {
      files = await fetchGithubFiles(String(workspace.repo_full_name), String(workspace.default_branch ?? "main"));
    } else {
      return fail("INVALID_REQUEST", "Provide a snapshot, github_repo, or a github-backed workspace", 400);
    }

    const result = scanRepository(files);
    const { data: updated, error: updateError } = await controlPlaneAdmin()
      .from("repo_scan_runs")
      .update({
        status: "completed",
        files_scanned: result.filesScanned,
        uses_supabase_sdk: result.usesSupabaseSdk,
        detected_sdks: result.detectedSdks,
        code_scan_signals: result.codeScanSignals,
        security_gaps: result.securityGaps,
        raw_ast_findings: result.rawAstFindings,
        completed_at: new Date().toISOString()
      })
      .eq("id", run.id)
      .select()
      .single();
    if (updateError) return fail("DB_ERROR", updateError.message, 500);
    return ok(updated, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await controlPlaneAdmin()
      .from("repo_scan_runs")
      .update({ status: "failed", error: message, completed_at: new Date().toISOString() })
      .eq("id", run.id);
    return fail("SCAN_FAILED", message, 502);
  }
}
