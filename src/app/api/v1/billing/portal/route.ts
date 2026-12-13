import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin } from "@/lib/supabase/server";
import { createPortalSession, ensureStripeCustomer } from "@/lib/supagent/billing";

export async function POST(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);

  const origin = process.env.SUPAGENT_APP_URL ?? new URL(request.url).origin;
  const { data: existing } = await controlPlaneAdmin()
    .from("billing_customers")
    .select("stripe_customer_id")
    .eq("user_id", auth.userId)
    .maybeSingle();

  const customerId = existing?.stripe_customer_id ?? (await ensureStripeCustomer(auth.email ?? `${auth.userId}@supagent.local`, auth.userId));
  if (!customerId) return fail("STRIPE_NOT_CONFIGURED", "Stripe is not configured", 503);

  const url = await createPortalSession(customerId, origin);
  if (!url) return fail("STRIPE_NOT_CONFIGURED", "Stripe Customer Portal is not configured", 503);
  return ok({ portal_url: url });
}
