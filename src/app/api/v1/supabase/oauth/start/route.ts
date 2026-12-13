import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";
import { OAuthStart } from "@/lib/supagent/openapi";
import { signState } from "@/lib/supagent/crypto";

export async function POST(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const parsed = OAuthStart.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "Invalid OAuth start payload", 400, parsed.error.flatten());

  const workspace = await assertOwned("workspaces", parsed.data.workspace_id, auth.userId);
  if (!workspace) return fail("NOT_FOUND", "Workspace not found", 404);

  const clientId = process.env.SUPABASE_OAUTH_CLIENT_ID;
  const appUrl = process.env.SUPAGENT_APP_URL ?? "http://localhost:3000";
  if (!clientId) return fail("OAUTH_NOT_CONFIGURED", "SUPABASE_OAUTH_CLIENT_ID is not configured", 500);

  const state = signState({
    workspace_id: parsed.data.workspace_id,
    user_id: auth.userId,
    environment: parsed.data.environment,
    project_ref: parsed.data.project_ref ?? null,
    organization_slug: parsed.data.organization_slug ?? null,
    platform: parsed.data.platform
  });

  const redirectUri =
    parsed.data.platform === "android"
      ? `supagent://auth/supabase/callback`
      : `${appUrl}/api/v1/supabase/oauth/callback`;

  const authorizeUrl = new URL("https://api.supabase.com/v1/oauth/authorize");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("scope", "default");

  await controlPlaneAdmin().from("audit_logs").insert({
    user_id: auth.userId,
    workspace_id: parsed.data.workspace_id,
    action: "supabase_oauth.start",
    target_type: "workspace",
    target_id: parsed.data.workspace_id,
    environment: parsed.data.environment,
    metadata: { platform: parsed.data.platform }
  });

  return ok({ authorize_url: authorizeUrl.toString(), redirect_uri: redirectUri });
}
