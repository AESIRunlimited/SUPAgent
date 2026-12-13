import { controlPlaneAdmin } from "@/lib/supabase/server";
import { encryptToken, verifyState } from "@/lib/supagent/crypto";

const TOKEN_URL = "https://api.supabase.com/v1/oauth/token";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const stateRaw = url.searchParams.get("state");

  const errorRedirect = (appUrl: string, platform: string, message: string) => {
    const target =
      platform === "android"
        ? `supagent://auth/supabase/result?status=error&message=${encodeURIComponent(message)}`
        : `${appUrl}/dashboard?supabase_oauth=error&message=${encodeURIComponent(message)}`;
    return Response.redirect(target, 302);
  };

  if (!code || !stateRaw) {
    return errorRedirect(process.env.SUPAGENT_APP_URL ?? "http://localhost:3000", "web", "Missing code or state");
  }
  const state = verifyState(stateRaw);
  if (!state || typeof state.workspace_id !== "string" || typeof state.user_id !== "string") {
    return errorRedirect(process.env.SUPAGENT_APP_URL ?? "http://localhost:3000", String(state?.platform ?? "web"), "Invalid or expired state");
  }

  const clientId = process.env.SUPABASE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.SUPABASE_OAUTH_CLIENT_SECRET;
  const redirectUri =
    state.platform === "android" ? "supagent://auth/supabase/callback" : `${process.env.SUPAGENT_APP_URL ?? "http://localhost:3000"}/api/v1/supabase/oauth/callback`;
  if (!clientId || !clientSecret) {
    return errorRedirect(process.env.SUPAGENT_APP_URL ?? "http://localhost:3000", String(state.platform), "OAuth client not configured");
  }

  const tokenRes = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri
    })
  });
  if (!tokenRes.ok) {
    return errorRedirect(process.env.SUPAGENT_APP_URL ?? "http://localhost:3000", String(state.platform), `Token exchange failed (${tokenRes.status})`);
  }
  const tokens = (await tokenRes.json()) as { access_token: string; refresh_token?: string; expires_in?: number };

  const metaRes = await fetch("https://api.supabase.com/v1/projects", {
    headers: { Authorization: `Bearer ${tokens.access_token}` }
  });
  let projectRef = (state.project_ref as string | null) ?? "";
  let organizationSlug = (state.organization_slug as string | null) ?? "";
  if (metaRes.ok) {
    const projects = (await metaRes.json()) as Array<{ id: string; organization_slug?: string }>;
    if (!projectRef && projects.length > 0) projectRef = projects[0].id;
    if (!organizationSlug && projects[0]?.organization_slug) organizationSlug = projects[0].organization_slug;
  }
  if (!projectRef) projectRef = "unknown-ref";

  const expiresAt = tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null;

  const row = {
    workspace_id: state.workspace_id,
    user_id: state.user_id,
    organization_slug: organizationSlug || "unknown-org",
    project_ref: projectRef,
    environment: (state.environment as string) === "production" ? "production" : "branch_staging",
    scope: "default",
    encrypted_access_token: encryptToken(tokens.access_token),
    encrypted_refresh_token: tokens.refresh_token ? encryptToken(tokens.refresh_token) : null,
    token_expires_at: expiresAt,
    status: "connected",
    connected_platform: state.platform === "android" ? "android" : "web"
  };

  await controlPlaneAdmin()
    .from("supabase_oauth_connections")
    .upsert(row, { onConflict: "workspace_id,project_ref,environment" });

  await controlPlaneAdmin().from("audit_logs").insert({
    user_id: state.user_id,
    workspace_id: state.workspace_id,
    action: "supabase_oauth.connected",
    target_type: "workspace",
    target_id: state.workspace_id,
    environment: row.environment,
    metadata: { project_ref: projectRef }
  });

  const appUrl = process.env.SUPAGENT_APP_URL ?? "http://localhost:3000";
  const target =
    state.platform === "android"
      ? `supagent://auth/supabase/result?status=connected&project_ref=${encodeURIComponent(projectRef)}`
      : `${appUrl}/workspaces/${state.workspace_id}/audit?supabase_oauth=connected&project_ref=${encodeURIComponent(projectRef)}`;
  return Response.redirect(target, 302);
}
