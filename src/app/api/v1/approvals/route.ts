import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";
import { ApprovalPatch } from "@/lib/supagent/openapi";

export async function PATCH(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const parsed = ApprovalPatch.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "Invalid approval payload", 400, parsed.error.flatten());

  const mutation = await assertOwned("plan_mutations", parsed.data.mutation_id, auth.userId);
  if (!mutation) return fail("NOT_FOUND", "Mutation not found", 404);

  const { data, error } = await controlPlaneAdmin()
    .from("plan_mutations")
    .update({
      approval_state: parsed.data.approval_state,
      approved_platform: parsed.data.approved_platform,
      approved_at: new Date().toISOString()
    })
    .eq("id", parsed.data.mutation_id)
    .select()
    .single();
  if (error) return fail("DB_ERROR", error.message, 500);

  await controlPlaneAdmin().from("audit_logs").insert({
    user_id: auth.userId,
    action: `mutation.${parsed.data.approval_state}`,
    target_type: "plan_mutation",
    target_id: parsed.data.mutation_id,
    metadata: { platform: parsed.data.approved_platform }
  });

  return ok(data);
}

export async function GET(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const planId = new URL(request.url).searchParams.get("plan_id");
  if (!planId) return fail("INVALID_QUERY", "plan_id required", 400);
  const plan = await assertOwned("architecture_plans", planId, auth.userId);
  if (!plan) return fail("NOT_FOUND", "Plan not found", 404);
  const { data, error } = await controlPlaneAdmin()
    .from("plan_mutations")
    .select("*")
    .eq("plan_id", planId)
    .order("seq");
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok({ plan, mutations: data });
}
