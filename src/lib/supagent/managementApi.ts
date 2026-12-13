import { decryptToken } from "./crypto";

export const SUPABASE_API_BASE = "https://api.supabase.com/v1";

export interface ManagementConnection {
  id: string;
  projectRef: string;
  environment: "branch_staging" | "production";
  encryptedAccessToken: string;
  tokenExpiresAt?: string | null;
}

export async function getAccessToken(connection: ManagementConnection): Promise<string> {
  return decryptToken(connection.encryptedAccessToken);
}

export async function mgmtFetch(
  connection: ManagementConnection,
  path: string,
  init?: { method?: string; body?: unknown }
): Promise<Response> {
  const token = await getAccessToken(connection);
  return fetch(`${SUPABASE_API_BASE}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined
  });
}

export interface QueryResult {
  ok: boolean;
  status: number;
  error?: string;
  rows?: unknown[];
}

export async function runSql(connection: ManagementConnection, sql: string): Promise<QueryResult> {
  const res = await mgmtFetch(connection, `/projects/${connection.projectRef}/database/query`, {
    method: "POST",
    body: { query: sql }
  });
  if (!res.ok) {
    const text = await res.text();
    return { ok: false, status: res.status, error: text.slice(0, 2000) };
  }
  const rows = (await res.json().catch(() => [])) as unknown[];
  return { ok: true, status: res.status, rows };
}

export async function fetchDatabaseTypes(connection: ManagementConnection): Promise<string | null> {
  const res = await mgmtFetch(connection, `/projects/${connection.projectRef}/database/types?included_schemas=public`);
  if (!res.ok) return null;
  const payload = (await res.json().catch(() => null)) as { types?: string } | string[] | null;
  if (payload && typeof payload === "object" && "types" in payload && typeof payload.types === "string") {
    return payload.types;
  }
  return null;
}

export interface AuthConfigPatch {
  external_email_enabled?: boolean;
  external_github_enabled?: boolean;
  external_google_enabled?: boolean;
  mailer_autoconfirm?: boolean;
  mfa_totp_enrolled_enabled?: boolean;
  disable_signup?: boolean;
}

export async function updateAuthConfig(connection: ManagementConnection, patch: AuthConfigPatch): Promise<QueryResult> {
  const res = await mgmtFetch(connection, `/projects/${connection.projectRef}/config/auth`, {
    method: "PATCH",
    body: patch
  });
  if (!res.ok) {
    return { ok: false, status: res.status, error: (await res.text()).slice(0, 2000) };
  }
  return { ok: true, status: res.status };
}

export async function createBucket(
  connection: ManagementConnection,
  name: string,
  isPublic: boolean,
  fileSizeLimitBytes?: number
): Promise<QueryResult> {
  const res = await mgmtFetch(connection, `/projects/${connection.projectRef}/storage/buckets`, {
    method: "POST",
    body: { name, public: isPublic, file_size_limit: fileSizeLimitBytes }
  });
  if (!res.ok && res.status !== 409) {
    return { ok: false, status: res.status, error: (await res.text()).slice(0, 2000) };
  }
  return { ok: true, status: res.status };
}

export async function listProjectBranches(connection: ManagementConnection): Promise<Array<{ id: string; name: string; status: string }>> {
  const res = await mgmtFetch(connection, `/projects/${connection.projectRef}/branches`);
  if (!res.ok) return [];
  return (await res.json().catch(() => [])) as Array<{ id: string; name: string; status: string }>;
}
