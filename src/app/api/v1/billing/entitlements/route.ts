import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin } from "@/lib/supabase/server";
import { PLAN_LIMITS } from "@/lib/supagent/billing";

export async function GET(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);

  const { data: entitlements } = await controlPlaneAdmin()
    .from("user_entitlements")
    .select("*")
    .eq("user_id", auth.userId)
    .maybeSingle();

  const { data: billing } = await controlPlaneAdmin()
    .from("billing_customers")
    .select("plan, billing_interval")
    .eq("user_id", auth.userId)
    .maybeSingle();

  const plan = entitlements?.plan ?? billing?.plan ?? "free";
  return ok({
    plan,
    billing_interval: billing?.billing_interval ?? "monthly",
    active_entitlements: entitlements?.active_entitlements ?? [],
    current_period_end: entitlements?.current_period_end ?? null,
    limits: PLAN_LIMITS[plan as keyof typeof PLAN_LIMITS] ?? PLAN_LIMITS.free
  });
}
