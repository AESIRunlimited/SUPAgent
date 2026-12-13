import { controlPlaneAdmin } from "@/lib/supabase/server";
import { reconcileEntitlements } from "@/lib/supagent/billing";

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return Response.json({ ok: false, error: { code: "STRIPE_NOT_CONFIGURED", message: "STRIPE_WEBHOOK_SECRET missing" } }, { status: 503 });

  const signature = request.headers.get("stripe-signature");
  if (!signature) return Response.json({ ok: false, error: { code: "NO_SIGNATURE", message: "Missing stripe-signature" } }, { status: 400 });

  const body = await request.text();
  const stripe = (await import("stripe")).default;
  const stripeClient = new stripe(process.env.STRIPE_SECRET_KEY ?? "", { apiVersion: "2025-03-31.basil" as never });

  let event: { id: string; type: string; data: { object: Record<string, unknown> } };
  try {
    event = stripeClient.webhooks.constructEvent(body, signature, secret) as unknown as typeof event;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid signature";
    return Response.json({ ok: false, error: { code: "INVALID_SIGNATURE", message } }, { status: 400 });
  }

  const { error: dedupError } = await controlPlaneAdmin()
    .from("stripe_webhook_events")
    .insert({ id: event.id, type: event.type, payload: event as unknown });
  if (dedupError && dedupError.code === "23505") {
    return Response.json({ ok: true, data: { deduplicated: true } });
  }

  if (event.type === "entitlements.active_entitlement_summary.updated") {
    const object = event.data.object as { customer?: string };
    if (object.customer) {
      const summary = await reconcileEntitlements(object.customer);
      await controlPlaneAdmin()
        .from("user_entitlements")
        .upsert(
          {
            user_id: await userIdForCustomer(object.customer),
            plan: summary.plan,
            active_entitlements: summary.activeEntitlements,
            current_period_end: summary.currentPeriodEnd,
            reconciled_at: new Date().toISOString()
          },
          { onConflict: "user_id" }
        );
    }
  } else if (event.type === "checkout.session.completed" || event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const object = event.data.object as { customer?: string; status?: string };
    if (object.customer) {
      const summary = await reconcileEntitlements(object.customer);
      const userId = await userIdForCustomer(object.customer);
      if (userId) {
        await controlPlaneAdmin()
          .from("user_entitlements")
          .upsert(
            {
              user_id: userId,
              plan: summary.plan,
              active_entitlements: summary.activeEntitlements,
              current_period_end: summary.currentPeriodEnd,
              reconciled_at: new Date().toISOString()
            },
            { onConflict: "user_id" }
          );
        await controlPlaneAdmin()
          .from("billing_customers")
          .update({ plan: summary.plan, updated_at: new Date().toISOString() })
          .eq("stripe_customer_id", object.customer);
      }
    }
  }

  await controlPlaneAdmin().from("stripe_webhook_events").update({ processed_at: new Date().toISOString() }).eq("id", event.id);
  return Response.json({ ok: true, data: { received: event.type } });
}

async function userIdForCustomer(customerId: string): Promise<string | null> {
  const { data } = await controlPlaneAdmin()
    .from("billing_customers")
    .select("user_id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();
  return data?.user_id ?? null;
}
