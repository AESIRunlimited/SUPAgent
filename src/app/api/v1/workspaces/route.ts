import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin } from "@/lib/supabase/server";
import { WorkspaceCreate } from "@/lib/supagent/openapi";

export async function GET(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const { data, error } = await controlPlaneAdmin()
    .from("workspaces")
    .select("*")
    .eq("user_id", auth.userId)
    .order("created_at", { ascending: false });
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok(data);
}

export async function POST(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const parsed = WorkspaceCreate.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "Invalid workspace payload", 400, parsed.error.flatten());
  if (parsed.data.source_type === "github" && !parsed.data.repo_full_name) {
    return fail("INVALID_BODY", "github workspaces require repo_full_name", 400);
  }
  const { data, error } = await controlPlaneAdmin()
    .from("workspaces")
    .insert({ ...parsed.data, user_id: auth.userId })
    .select()
    .single();
  if (error) return fail("DB_ERROR", error.message, 500);
  await controlPlaneAdmin().from("audit_logs").insert({
    user_id: auth.userId,
    workspace_id: data.id,
    action: "workspace.create",
    target_type: "workspace",
    target_id: data.id
  });
  return ok(data, { status: 201 });
}
