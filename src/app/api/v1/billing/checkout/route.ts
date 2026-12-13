import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin } from "@/lib/supabase/server";
import { BillingCheckout } from "@/lib/supagent/openapi";
import { createCheckoutSession, ensureStripeCustomer } from "@/lib/supagent/billing";

export async function POST(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const parsed = BillingCheckout.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "plan and interval required", 400, parsed.error.flatten());

  const origin = process.env.SUPAGENT_APP_URL ?? new URL(request.url).origin;
  const customer = await ensureStripeCustomer(auth.email ?? `${auth.userId}@supagent.local`, auth.userId);
  if (!customer) {
    return fail("STRIPE_NOT_CONFIGURED", "Stripe is not configured; set STRIPE_SECRET_KEY and price IDs", 503);
  }

  const { data: existing } = await controlPlaneAdmin()
    .from("billing_customers")
    .select("*")
    .eq("user_id", auth.userId)
    .maybeSingle();

  if (existing) {
    await controlPlaneAdmin()
      .from("billing_customers")
      .update({ billing_interval: parsed.data.interval, updated_at: new Date().toISOString() })
      .eq("user_id", auth.userId);
  } else {
    await controlPlaneAdmin()
      .from("billing_customers")
      .insert({ user_id: auth.userId, stripe_customer_id: customer, plan: "free", billing_interval: parsed.data.interval });
  }

  const url = await createCheckoutSession({
    customerId: customer,
    plan: parsed.data.plan,
    interval: parsed.data.interval,
    origin
  });
  if (!url) return fail("STRIPE_NOT_CONFIGURED", "Missing price ID for the selected plan/interval", 503);
  return ok({ checkout_url: url });
}
