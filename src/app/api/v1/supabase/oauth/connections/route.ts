import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const workspaceId = new URL(request.url).searchParams.get("workspace_id");
  if (!workspaceId) return fail("INVALID_QUERY", "workspace_id required", 400);
  const workspace = await assertOwned("workspaces", workspaceId, auth.userId);
  if (!workspace) return fail("NOT_FOUND", "Workspace not found", 404);
  const { data, error } = await controlPlaneAdmin()
    .from("supabase_oauth_connections")
    .select("id, project_ref, organization_slug, environment, status, connected_platform, created_at")
    .eq("user_id", auth.userId)
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok(data);
}
