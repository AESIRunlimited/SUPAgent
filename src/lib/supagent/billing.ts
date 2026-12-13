import Stripe from "stripe";

export type SupagentPlan = "free" | "pro" | "studio";

export const PLAN_LIMITS: Record<SupagentPlan, { workspaces: number; repoScans: number; executions: number; priceMonthly: number }> = {
  free: { workspaces: 1, repoScans: 5, executions: 2, priceMonthly: 0 },
  pro: { workspaces: 10, repoScans: 200, executions: 60, priceMonthly: 29 },
  studio: { workspaces: 100, repoScans: 2000, executions: 1000, priceMonthly: 99 }
};

export function stripeClient(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || key.includes("placeholder")) return null;
  return new Stripe(key);
}

export function priceIdFor(plan: SupagentPlan, interval: "monthly" | "annual"): string | undefined {
  if (plan === "pro") return interval === "monthly" ? process.env.STRIPE_PRICE_PRO_MONTHLY : process.env.STRIPE_PRICE_PRO_ANNUAL;
  if (plan === "studio") return interval === "monthly" ? process.env.STRIPE_PRICE_STUDIO_MONTHLY : process.env.STRIPE_PRICE_STUDIO_ANNUAL;
  return undefined;
}

export async function ensureStripeCustomer(email: string, userId: string): Promise<string | null> {
  const stripe = stripeClient();
  if (!stripe) return null;
  const existing = await stripe.customers.list({ email, limit: 1 });
  if (existing.data.length > 0) return existing.data[0].id;
  const customer = await stripe.customers.create({ email, metadata: { supagent_user_id: userId } });
  return customer.id;
}

export async function createCheckoutSession(options: {
  customerId: string;
  plan: Exclude<SupagentPlan, "free">;
  interval: "monthly" | "annual";
  origin: string;
}): Promise<string | null> {
  const stripe = stripeClient();
  const priceId = priceIdFor(options.plan, options.interval);
  if (!stripe || !priceId) return null;
  const session = await stripe.checkout.sessions.create({
    customer: options.customerId,
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${options.origin}/settings/billing?checkout=success`,
    cancel_url: `${options.origin}/settings/billing?checkout=cancelled`,
    subscription_data: { metadata: { supagent_plan: options.plan } }
  });
  return session.url;
}

export async function createPortalSession(customerId: string, origin: string): Promise<string | null> {
  const stripe = stripeClient();
  if (!stripe) return null;
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: `${origin}/settings/billing`
  });
  return session.url;
}

export interface EntitlementSummary {
  plan: SupagentPlan;
  activeEntitlements: string[];
  currentPeriodEnd: string | null;
}

/**
 * Reconciles a Stripe customer's entitlements by fully paginating
 * entitlements.activeEntitlements.list, driven by the
 * entitlements.active_entitlement_summary.updated webhook event.
 */
export async function reconcileEntitlements(customerId: string): Promise<EntitlementSummary> {
  const stripe = stripeClient();
  if (!stripe) {
    return { plan: "free", activeEntitlements: [], currentPeriodEnd: null };
  }

  const activeEntitlements: string[] = [];
  let page = await stripe.entitlements.activeEntitlements.list({ customer: customerId, limit: 100 });
  activeEntitlements.push(...page.data.map((e) => e.lookup_key ?? e.id));
  while (page.has_more) {
    page = await stripe.entitlements.activeEntitlements.list({
      customer: customerId,
      limit: 100,
      starting_after: page.data[page.data.length - 1].id
    });
    activeEntitlements.push(...page.data.map((e) => e.lookup_key ?? e.id));
  }

  const subs = await stripe.subscriptions.list({ customer: customerId, status: "active", limit: 1 });
  const sub = subs.data[0];
  const plan: SupagentPlan = activeEntitlements.includes("studio")
    ? "studio"
    : activeEntitlements.includes("pro")
      ? "pro"
      : "free";

  const periodEndRaw = sub ? (sub as unknown as { current_period_end?: number }).current_period_end : undefined;

  return {
    plan,
    activeEntitlements,
    currentPeriodEnd: periodEndRaw ? new Date(periodEndRaw * 1000).toISOString() : null
  };
}
