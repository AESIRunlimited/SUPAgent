import { describe, expect, it } from "vitest";

import { scanRepository } from "@/lib/supagent/repoScanner";

const serviceRoleLeak = {
  path: "src/app/api/route.ts",
  content: `
import { createClient } from "@supabase/supabase-js";
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);
export async function GET() {
  return Response.json(await supabase.from("documents").select("*"));
}
`
};

const deprecatedHelpers = {
  path: "src/lib/session.ts",
  content: `import { createMiddlewareSupabaseClient } from "@supabase/auth-helpers-nextjs";\nexport const x = 1;`
};

const untypedClient = {
  path: "src/lib/db.ts",
  content: `import { createClient } from "@supabase/supabase-js";\nexport const client = createClient("https://x.supabase.co", "anon");`
};

const badSql = {
  path: "supabase/migrations/0001_init.sql",
  content: `
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  title text not null
);

create policy "documents_open" on public.documents
  for select using (true);

create policy "documents_user" on public.orders
  for all to authenticated
  using (auth.uid() = user_id);
`
};

describe("repoScanner", () => {
  it("detects service-role key exposure in client code", () => {
    const result = scanRepository([serviceRoleLeak]);
    expect(result.usesSupabaseSdk).toBe(true);
    const leak = result.securityGaps.find((f) => f.code === "CRITICAL_SERVICE_ROLE_EXPOSURE");
    expect(leak).toBeDefined();
    expect(leak!.file).toBe(serviceRoleLeak.path);
    expect(leak!.line).toBeGreaterThan(1);
  });

  it("detects createClient initialized with a service-role env var", () => {
    const result = scanRepository([serviceRoleLeak]);
    expect(result.rawAstFindings.filter((f) => f.code === "CRITICAL_SERVICE_ROLE_EXPOSURE").length).toBeGreaterThanOrEqual(2);
  });

  it("detects tables without RLS", () => {
    const result = scanRepository([badSql]);
    const gap = result.securityGaps.find((f) => f.code === "CRITICAL_RLS_DISABLED");
    expect(gap).toBeDefined();
    expect(gap!.detail).toContain("documents");
  });

  it("detects USING (true) permissive policies", () => {
    const result = scanRepository([badSql]);
    const gap = result.securityGaps.find((f) => f.code === "CRITICAL_PERMISSIVE_POLICY");
    expect(gap).toBeDefined();
    expect(gap!.title).toContain("documents_open");
  });

  it("detects unindexed RLS policy columns", () => {
    const result = scanRepository([badSql]);
    const gap = result.securityGaps.find((f) => f.code === "PERF_UNINDEXED_RLS_COLUMN");
    expect(gap).toBeDefined();
    expect(gap!.detail).toContain("user_id");
  });

  it("detects deprecated auth-helpers drift", () => {
    const result = scanRepository([deprecatedHelpers]);
    const gap = result.securityGaps.find((f) => f.code === "DRIFT_DEPRECATED_AUTH_HELPERS");
    expect(gap).toBeDefined();
    expect(gap!.detail).toContain("@supabase/ssr");
  });

  it("flags untyped Supabase clients", () => {
    const result = scanRepository([untypedClient]);
    const gap = result.securityGaps.find((f) => f.code === "MISSING_TYPE_SAFETY");
    expect(gap).toBeDefined();
  });

  it("counts scanned files and signal histogram", () => {
    const result = scanRepository([serviceRoleLeak, deprecatedHelpers, untypedClient, badSql]);
    expect(result.filesScanned).toBe(4);
    expect(result.codeScanSignals["CRITICAL_RLS_DISABLED"]).toBe(1);
  });

  it("ignores node_modules", () => {
    const result = scanRepository([{ path: "node_modules/x/index.ts", content: "createClient(process.env.SUPABASE_SERVICE_ROLE_KEY)" }]);
    expect(result.filesScanned).toBe(0);
    expect(result.rawAstFindings.length).toBe(0);
  });
});
