import { requireBearer, ok, fail } from "@/lib/supagent/api";
import { controlPlaneAdmin, assertOwned } from "@/lib/supabase/server";
import { OAuthRevoke } from "@/lib/supagent/openapi";
import { decryptToken } from "@/lib/supagent/crypto";

export async function POST(request: Request) {
  const auth = await requireBearer(request);
  if (!auth) return fail("UNAUTHORIZED", "Bearer JWT required", 401);
  const parsed = OAuthRevoke.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("INVALID_BODY", "connection_id required", 400);

  const connection = await assertOwned("supabase_oauth_connections", parsed.data.connection_id, auth.userId);
  if (!connection) return fail("NOT_FOUND", "Connection not found", 404);

  try {
    const token = decryptToken(connection.encrypted_access_token as string);
    await fetch("https://api.supabase.com/v1/oauth/revoke", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: process.env.SUPABASE_OAUTH_CLIENT_ID ?? "" })
    }).catch(() => undefined);
  } catch {
    // token already undecryptable (key rotated); mark revoked regardless
  }

  const { data, error } = await controlPlaneAdmin()
    .from("supabase_oauth_connections")
    .update({ status: "revoked" })
    .eq("id", parsed.data.connection_id)
    .select()
    .single();
  if (error) return fail("DB_ERROR", error.message, 500);
  return ok(data);
}
