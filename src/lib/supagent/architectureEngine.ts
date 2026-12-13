import { INTAKE_CATEGORIES, INTAKE_QUESTIONS, TOTAL_QUESTIONS } from "./catalog";
import type {
  ArchitecturePlanSynthesis,
  ConflictFinding,
  IntakeAnswers,
  PlanMutationDraft,
  QuotaDimension,
  QuotaEstimate
} from "./types";

export function normalizeAnswers(raw: unknown): IntakeAnswers {
  const out: IntakeAnswers = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(value)) {
      out[key] = value.map(String);
    } else if (typeof value === "string") {
      out[key] = [value];
    } else if (value == null) {
      out[key] = [];
    }
  }
  return out;
}

export function evaluateVisibility(answers: IntakeAnswers): string[] {
  return INTAKE_QUESTIONS.filter((q) => !q.showWhen || q.showWhen(answers)).map((q) => q.id);
}

export function intakeProgress(answers: IntakeAnswers, visibleIds: string[]): number {
  const answered = visibleIds.filter((id) => (answers[id] ?? []).length > 0).length;
  return Math.round((answered / Math.max(visibleIds.length, 1)) * 100);
}

const has = (answers: IntakeAnswers, id: string, value: string) => (answers[id] ?? []).includes(value);
const anyOf = (answers: IntakeAnswers, id: string, values: string[]) =>
  (answers[id] ?? []).some((v) => values.includes(v));

const SENSITIVE_SUFFIXES = ["token", "secret", "password", "key"];

function shaLikeKey(kind: string, title: string): string {
  let h = 0;
  const s = `${kind}:${title}`;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return `${kind.slice(0, 3)}_${(h >>> 0).toString(16).padStart(8, "0")}`;
}

interface TableSpec {
  name: string;
  columns: string[];
  tenancy: "user" | "org" | "public_read";
}

function tableSpecs(answers: IntakeAnswers): TableSpec[] {
  const entities = answers.q07 ?? [];
  const tenancy = (answers.q02 ?? ["user_scoped"])[0];
  const softDelete = has(answers, "q09", "soft_delete");
  const cols: string[] = [];
  if (softDelete) cols.push("deleted_at timestamptz");

  const specs: TableSpec[] = [];
  const mk = (name: string, extra: string[], tenancyMode: TableSpec["tenancy"]): void => {
    specs.push({ name, columns: [...extra, ...cols], tenancy: tenancyMode });
  };

  if (entities.includes("orgs")) {
    specs.push({ name: "organizations", columns: ["name text not null"], tenancy: "public_read" });
    specs.push({
      name: "org_memberships",
      columns: [
        "org_id uuid not null references public.organizations (id) on delete cascade",
        "user_id uuid not null references auth.users (id) on delete cascade",
        "role text not null default 'member'"
      ],
      tenancy: "user"
    });
  }
  if (entities.includes("users_profiles")) {
    mk("profiles", ["id uuid primary key references auth.users (id) on delete cascade", "display_name text", "avatar_url text"], "user");
  }
  if (entities.includes("projects")) {
    mk(
      "projects",
      [
        "id uuid primary key default gen_random_uuid()",
        tenancy === "organization_scoped" || (tenancy === "hybrid" && entities.includes("orgs"))
          ? "org_id uuid not null references public.organizations (id) on delete cascade"
          : "user_id uuid not null references auth.users (id) on delete cascade",
        "name text not null"
      ],
      tenancy === "user_scoped" ? "user" : "org"
    );
  }
  if (entities.includes("orders")) {
    mk(
      "orders",
      [
        "id uuid primary key default gen_random_uuid()",
        "user_id uuid not null references auth.users (id) on delete cascade",
        "total_cents bigint not null default 0",
        "status text not null default 'pending'"
      ],
      "user"
    );
  }
  if (entities.includes("documents")) {
    mk(
      "documents",
      [
        "id uuid primary key default gen_random_uuid()",
        tenancy === "user_scoped"
          ? "user_id uuid not null references auth.users (id) on delete cascade"
          : "org_id uuid not null references public.organizations (id) on delete cascade",
        "title text not null",
        "content text"
      ],
      tenancy === "user_scoped" ? "user" : "org"
    );
  }
  if (entities.includes("events_logs")) {
    mk(
      "event_logs",
      [
        "id bigint generated always as identity primary key",
        "user_id uuid references auth.users (id) on delete set null",
        "event_type text not null",
        "payload jsonb not null default '{}'::jsonb",
        "occurred_at timestamptz not null default now()"
      ],
      "user"
    );
  }
  return specs;
}

function identityColumn(spec: TableSpec, answers: IntakeAnswers): "user_id" | "org_id" | null {
  const policyStyle = (answers.q11 ?? ["user_id_direct"])[0];
  if (spec.name === "org_memberships") return "user_id";
  if (spec.name === "organizations") return null;
  if (policyStyle === "user_id_direct") return spec.columns.some((c) => c.startsWith("user_id")) ? "user_id" : null;
  if (policyStyle === "org_membership_join") return spec.columns.some((c) => c.startsWith("org_id")) ? "org_id" : null;
  return spec.columns.some((c) => c.startsWith("user_id")) ? "user_id" : spec.columns.some((c) => c.startsWith("org_id")) ? "org_id" : null;
}

function rlsPolicySql(spec: TableSpec, answers: IntakeAnswers): string {
  const posture = (answers.q10 ?? ["all_tables_authenticated_only"])[0];
  const idCol = identityColumn(spec, answers);
  const publicRead = posture === "public_read_private_write" || spec.tenancy === "public_read";
  const lines: string[] = [];

  if (publicRead && idCol === null) {
    lines.push(
      `create policy "${spec.name}_public_select" on public.${spec.name} for select using (true);`,
      `create policy "${spec.name}_auth_write" on public.${spec.name} for all to authenticated using (true) with check (true);`
    );
    return lines.join("\n");
  }

  const scoping = (op: string): string => {
    if (!idCol) return `to authenticated using (true) with check (true)`;
    if (idCol === "user_id") return `to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id)`;
    const roleCheck = anyOf(answers, "q03", ["owner_admin_member", "owner_member", "custom_roles"])
      ? ` and exists (select 1 from public.org_memberships m where m.org_id = ${spec.name}.org_id and m.user_id = auth.uid() and m.role in ('owner','admin','member'))`
      : ` and exists (select 1 from public.org_memberships m where m.org_id = ${spec.name}.org_id and m.user_id = auth.uid())`;
    return `to authenticated using (exists (select 1 from public.org_memberships m where m.org_id = ${spec.name}.org_id and m.user_id = auth.uid())${roleCheck}) with check (exists (select 1 from public.org_memberships m where m.org_id = ${spec.name}.org_id and m.user_id = auth.uid()))`;
  };

  if (publicRead) {
    lines.push(`create policy "${spec.name}_public_select" on public.${spec.name} for select using (true);`);
    lines.push(`create policy "${spec.name}_auth_${op2verb("all")}" on public.${spec.name} for all ${scoping("all")};`);
  } else if (posture === "service_role_only_writes") {
    lines.push(`create policy "${spec.name}_owner_select" on public.${spec.name} for select ${scoping("select")};`);
    lines.push(`-- writes happen via service role only; no client write policy is created.`);
  } else {
    lines.push(`create policy "${spec.name}_owner_all" on public.${spec.name} for all ${scoping("all")};`);
  }

  const elevated = (answers.q12 ?? []).filter((v) => v !== "none");
  for (const role of elevated) {
    lines.push(
      `create policy "${spec.name}_${role}_read" on public.${spec.name} for select to authenticated using (public.has_role(auth.uid(), '${role}'));`
    );
  }
  return lines.join("\n");
}

function op2verb(op: string): string {
  return op;
}

function indexSql(spec: TableSpec, answers: IntakeAnswers): string[] {
  const out: string[] = [];
  const idCol = identityColumn(spec, answers);
  if (idCol) {
    out.push(`create index if not exists ${spec.name}_${idCol}_idx on public.${spec.name} (${idCol});`);
  }
  if ((answers.q15 ?? []).includes("time_series_ranges") && spec.columns.some((c) => c.startsWith("occurred_at"))) {
    out.push(`create index if not exists ${spec.name}_occurred_at_idx on public.${spec.name} (occurred_at desc);`);
  }
  return out;
}

export function synthesizePlan(rawAnswers: unknown): ArchitecturePlanSynthesis {
  const answers = normalizeAnswers(rawAnswers);
  const visibleQuestionIds = evaluateVisibility(answers);
  const mutations: PlanMutationDraft[] = [];
  const conflicts: ConflictFinding[] = [];
  let seq = 1;
  const ddlChunks: string[] = [];

  const push = (m: Omit<PlanMutationDraft, "seq" | "idempotencyKey">) => {
    mutations.push({ ...m, seq, idempotencyKey: shaLikeKey(m.kind, m.title) });
    seq += 1;
  };

  const specs = tableSpecs(answers);
  const orgsNeeded = specs.some((s) => s.name === "organizations");

  if (orgsNeeded) {
    push({
      kind: "ddl",
      title: "Create organizations and org_memberships tables",
      description: "Tenancy backbone: organizations plus the membership join table policies key on.",
      environment: "branch_staging",
      upSql: `create table if not exists public.organizations (\n  id uuid primary key default gen_random_uuid(),\n  name text not null,\n  created_by uuid references auth.users (id) on delete set null,\n  created_at timestamptz not null default now()\n);\n\ncreate table if not exists public.org_memberships (\n  id uuid primary key default gen_random_uuid(),\n  org_id uuid not null references public.organizations (id) on delete cascade,\n  user_id uuid not null references auth.users (id) on delete cascade,\n  role text not null default 'member' check (role in ('owner', 'admin', 'member', 'support_staff', 'analytics_readonly')),\n  created_at timestamptz not null default now(),\n  unique (org_id, user_id)\n);\n\nalter table public.organizations enable row level security;\nalter table public.org_memberships enable row level security;\n\ncreate index if not exists org_memberships_user_id_idx on public.org_memberships (user_id);\ncreate index if not exists org_memberships_org_id_idx on public.org_memberships (org_id);\n\ncreate policy "organizations_public_select" on public.organizations for select using (true);\ncreate policy "org_memberships_owner_all" on public.org_memberships for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);`,
      downSql: `drop table if exists public.org_memberships;\ndrop table if exists public.organizations;`
    });
  }

  if (specs.length > 0) {
    const ddl = specs
      .map((s) => {
        const cols = s.columns.join(",\n  ");
        return `create table if not exists public.${s.name} (\n  ${cols}\n);\n\nalter table public.${s.name} enable row level security;`;
      })
      .join("\n\n");
    ddlChunks.push(ddl);
    push({
      kind: "ddl",
      title: "Create core tables with RLS enabled",
      description: "Deterministic DDL derived from your 26-question intake answers.",
      environment: "branch_staging",
      upSql: ddl,
      downSql: specs
        .map((s) => `drop table if exists public.${s.name};`)
        .reverse()
        .join("\n")
    });

    const policies = specs.map((s) => rlsPolicySql(s, answers)).join("\n\n");
    push({
      kind: "rls",
      title: "Apply owner-scoped RLS policies",
      description: "SELECT/INSERT/UPDATE/DELETE policies scoped to authenticated, keyed on auth.uid() or org membership.",
      environment: "branch_staging",
      upSql: policies,
      downSql: specs
        .flatMap((s) => [
          `drop policy if exists "${s.name}_owner_all" on public.${s.name};`,
          `drop policy if exists "${s.name}_owner_select" on public.${s.name};`,
          `drop policy if exists "${s.name}_public_select" on public.${s.name};`,
          `drop policy if exists "${s.name}_auth_all" on public.${s.name};`,
          `drop policy if exists "${s.name}_auth_all" on public.${s.name};`,
          `drop policy if exists "${s.name}_${"support_staff"}_read" on public.${s.name};`,
          `drop policy if exists "${s.name}_analytics_readonly_read" on public.${s.name};`
        ])
        .join("\n")
    });

    const idx = specs.flatMap((s) => indexSql(s, answers)).join("\n");
    if (idx.length > 0) {
      push({
        kind: "index",
        title: "Create B-tree indexes on RLS policy columns",
        description: "Every foreign-key / policy column referenced by RLS predicates gets a B-tree index.",
        environment: "branch_staging",
        upSql: idx,
        downSql: specs
          .flatMap((s) => {
            const c = identityColumn(s, answers);
            return c ? [`drop index if exists ${s.name}_${c}_idx;`] : [];
          })
          .join("\n")
      });
    }
  }

  if (has(answers, "q08", "yes_trigger")) {
    push({
      kind: "trigger",
      title: "Create handle_new_user() profile trigger",
      description: "Security-definer trigger inserting a public.profiles row whenever a new auth user appears.",
      environment: "branch_staging",
      upSql: `create or replace function public.handle_new_user()\nreturns trigger\nlanguage plpgsql\nsecurity definer\nset search_path = ''\nas $$\nbegin\n  insert into public.profiles (id, display_name, avatar_url)\n  values (new.id, new.raw_user_meta_data ->> 'display_name', new.raw_user_meta_data ->> 'avatar_url')\n  on conflict (id) do nothing;\n  return new;\nend;\n$$;\n\ncreate trigger on_auth_user_created\n  after insert on auth.users\n  for each row execute function public.handle_new_user();`,
      downSql: `drop trigger if exists on_auth_user_created on auth.users;\ndrop function if exists public.handle_new_user();`
    });
  }

  if ((answers.q12 ?? []).some((v) => v !== "none")) {
    push({
      kind: "rls",
      title: "Create has_role() helper for elevated read policies",
      description: "Security-definer helper so elevated read policies avoid recursive RLS lookups.",
      environment: "branch_staging",
      upSql: `create or replace function public.has_role(uid uuid, role text)\nreturns boolean\nlanguage sql\nsecurity definer\nset search_path = ''\nstable\nas $$\n  select exists (select 1 from public.org_memberships m where m.user_id = uid and m.role = has_role.role);\n$$;`,
      downSql: `drop function if exists public.has_role(uuid, text);`
    });
  }

  const buckets = (answers.q16 ?? []).filter((v) => v !== "none");
  if (buckets.length > 0) {
    const bucketDefs: Array<{ name: string; isPublic: boolean }> = [];
    if (buckets.includes("public_assets")) bucketDefs.push({ name: "public_assets", isPublic: true });
    if (buckets.includes("private_user_files")) bucketDefs.push({ name: "user_files", isPublic: false });
    if (buckets.includes("org_documents")) bucketDefs.push({ name: "org_documents", isPublic: false });
    const upSql = `${bucketDefs
      .map(
        (b) =>
          `insert into storage.buckets (id, name, public)\nvalues ('${b.name}', '${b.name}', ${b.isPublic})\non conflict (id) do nothing;`
      )
      .join("\n\n")}\n\n${bucketDefs
      .filter((b) => !b.isPublic)
      .map(
        (b) =>
          `create policy "${b.name}_user_read" on storage.objects for select to authenticated\nusing (bucket_id = '${b.name}' and (storage.foldername(name))[1] = auth.uid()::text);\n\ncreate policy "${b.name}_user_write" on storage.objects for insert to authenticated\nwith check (bucket_id = '${b.name}' and (storage.foldername(name))[1] = auth.uid()::text);`
      )
      .join("\n\n")}`;
    push({
      kind: "storage",
      title: `Create Storage buckets: ${bucketDefs.map((b) => b.name).join(", ")}`,
      description: "Bucket rows plus folder-scoped storage.objects policies for private buckets.",
      environment: "branch_staging",
      upSql,
      downSql: `${bucketDefs.map((b) => `delete from storage.objects where bucket_id = '${b.name}';`).join("\n")}\n${bucketDefs
        .map((b) => `delete from storage.buckets where id = '${b.name}';`)
        .join("\n")}`
    });
  }

  if (anyOf(answers, "q22", ["pgvector_hnsw", "pgvector_ivfflat"])) {
    const dims = (answers.q23 ?? ["1536"])[0];
    const method = has(answers, "q22", "pgvector_ivfflat") ? "ivfflat (vector_cosine_ops, lists = 100)" : "hnsw (vector_cosine_ops, m = 16, ef_construction = 64)";
    push({
      kind: "ddl",
      title: `Enable pgvector with ${has(answers, "q22", "pgvector_hnsw") ? "HNSW" : "IVFFlat"} index (${dims} dims)`,
      description: "Extension, embedding column, and approximate-nearest-neighbor index.",
      environment: "branch_staging",
      upSql: `create extension if not exists vector;\n\ncreate table if not exists public.embeddings (\n  id uuid primary key default gen_random_uuid(),\n  user_id uuid not null references auth.users (id) on delete cascade,\n  content text not null,\n  embedding vector(${dims}) not null,\n  created_at timestamptz not null default now()\n);\n\nalter table public.embeddings enable row level security;\n\ncreate policy "embeddings_owner_all" on public.embeddings for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);\ncreate index if not exists embeddings_user_id_idx on public.embeddings (user_id);\ncreate index if not exists embeddings_embedding_idx on public.embeddings using ${method};`,
      downSql: `drop table if exists public.embeddings;`
    });
  }

  if ((answers.q20 ?? []).includes("table_changes")) {
    const hotTables = specs.filter((s) => s.tenancy !== "public_read").map((s) => `public.${s.name}`);
    push({
      kind: "realtime",
      title: "Add tables to supabase_realtime publication",
      description: "RLS-filtered realtime: clients only receive rows their policies allow.",
      environment: "branch_staging",
      upSql: `alter publication supabase_realtime add table ${hotTables.join(", ")};`,
      downSql: `alter publication supabase_realtime drop table ${hotTables.join(", ")};`
    });
  }

  if ((answers.q18 ?? []).some((v) => v !== "none")) {
    const verify = (answers.q19 ?? ["enforce"])[0];
    push({
      kind: "edge_function",
      title: "Register Edge Function checklist",
      description: `Deploy functions via Management API with verify_jwt=${verify === "enforce" ? "true" : verify === "disabled" ? "false" : "per-function"}.`,
      environment: "branch_staging",
      upSql: `-- Edge functions are not SQL. This step records the deployment contract:\n-- functions: ${(answers.q18 ?? []).filter((v) => v !== "none").join(", ")}\n-- verify_jwt: ${verify}\nselect 'supagent_edge_function_contract' as marker;`,
      downSql: `select 'supagent_edge_function_contract_rollback' as marker;`
    });
  }

  const authMethods = (answers.q04 ?? []).filter((v) => v !== "none");
  if (authMethods.length > 0) {
    const providers = authMethods.filter((v) => v.startsWith("oauth_")).map((v) => v.replace("oauth_", ""));
    push({
      kind: "auth_config",
      title: `Configure Auth providers: ${authMethods.join(", ")}`,
      description: "Auth config steps executed through the Supabase Management API (not SQL).",
      environment: "branch_staging",
      upSql: `-- Auth config is applied via POST /v1/projects/{ref}/config/auth\n-- providers: ${providers.length > 0 ? providers.join(", ") : "email"}\nselect 'supagent_auth_config_contract' as marker;`,
      downSql: `select 'supagent_auth_config_contract_rollback' as marker;`
    });
  }

  // ---- Conflict & warning rules (deterministic) ----
  if (has(answers, "q14", "direct_5432") && (answers.q01 ?? []).some((v) => v !== "internal_tool")) {
    conflicts.push({
      severity: "conflict",
      code: "POOLER_SERVERLESS",
      title: "Direct :5432 connection with a serverless deployment",
      detail: "Serverless platforms open and close connections per invocation, exhausting max_connections on :5432.",
      resolution: "Use the Supavisor transaction pooler on port 6543 for serverless runtimes; reserve :5432 for long-lived servers."
    });
  }
  if (buckets.includes("public_assets") && anyOf(answers, "q02", ["organization_scoped", "hybrid"])) {
    conflicts.push({
      severity: "warning",
      code: "PUBLIC_BUCKET_ORG_DATA",
      title: "Public bucket in a multi-tenant app",
      detail: "public_assets is world-readable; anything uploaded there leaks across tenant boundaries.",
      resolution: "Keep tenant-owned media in private buckets with folder-scoped policies; use public buckets only for non-sensitive static assets."
    });
  }
  if ((answers.q20 ?? []).includes("table_changes") && has(answers, "q21", "full_broadcast_careful") && has(answers, "q13", "gt_1m")) {
    conflicts.push({
      severity: "conflict",
      code: "UNFILTERED_REALTIME_HIGH_WRITE",
      title: "Unfiltered Realtime on high-write tables",
      detail: "Full-table broadcast at >1M row scale floods clients and the realtime service.",
      resolution: "Scope the publication behind RLS filters, or move fan-out to broadcast channels with explicit room scoping."
    });
  }
  if ((answers.q24 ?? []).includes("pitr_pro") === false && has(answers, "q13", "gt_1m")) {
    conflicts.push({
      severity: "warning",
      code: "NO_PITR_LARGE_SCALE",
      title: "No PITR at production scale",
      detail: "Weekly logical backups alone can lose up to 7 days of writes at this scale.",
      resolution: "Enable Point-in-Time Recovery (Pro add-on) and keep logical backups as a second layer."
    });
  }
  if ((answers.q06 ?? []).includes("browser_cookie_ssr") === false && (answers.q25 ?? []).includes("nextjs_app_router")) {
    conflicts.push({
      severity: "warning",
      code: "SSR_SESSION_MISMATCH",
      title: "Next.js App Router without @supabase/ssr cookie sessions",
      detail: "App Router server components cannot read native-token sessions.",
      resolution: "Use @supabase/ssr cookie handling for the web client; native clients keep Bearer tokens."
    });
  }
  if ((answers.q04 ?? []).includes("sso_saml")) {
    conflicts.push({
      severity: "warning",
      code: "SSO_REQUIRES_PRO",
      title: "SSO/SAML requires a paid plan",
      detail: "Supabase SSO (SAML 2.0) is unavailable on the Free tier.",
      resolution: "Budget for the Pro plan or remove SSO from scope."
    });
  }

  for (const spec of specs) {
    for (const col of spec.columns) {
      const base = col.split(" ")[0];
      if (SENSITIVE_SUFFIXES.some((s) => base.endsWith(s))) {
        conflicts.push({
          severity: "warning",
          code: "SENSITIVE_COLUMN_PLAINTEXT",
          title: `Column "${spec.name}.${base}" looks secret-like`,
          detail: "Secret-shaped columns should be hashed or encrypted at rest, and never exposed via broad SELECT policies.",
          resolution: "Store a hash (or use pgsodium/Vault), and exclude the column from public read policies."
        });
      }
    }
  }

  const quota = estimateQuota(answers);
  const ddlSql = [...specs.map((s) => `create table if not exists public.${s.name} (\n  ${s.columns.join(",\n  ")}\n);`)].join("\n\n");

  return { ddlSql, mutations, conflicts, quota, visibleQuestionIds };
}

const FREE_LIMITS = {
  databaseMb: 500,
  storageGb: 1,
  bandwidthGb: 5,
  mau: 50_000,
  edgeInvocations: 500_000,
  realtimeMessages: 2_000_000
};

const PRO_LIMITS = {
  databaseMb: 8 * 1024,
  storageGb: 100,
  bandwidthGb: 250,
  mau: 100_000,
  edgeInvocations: 2_000_000,
  realtimeMessages: 5_000_000
};

export function estimateQuota(rawAnswers: unknown): QuotaEstimate {
  const answers = normalizeAnswers(rawAnswers);
  const entities = (answers.q07 ?? []).length;
  const scale = (answers.q13 ?? ["lt_100k"])[0];
  const authCount = (answers.q04 ?? []).filter((v) => v !== "none").length;
  const vectors = anyOf(answers, "q22", ["pgvector_hnsw", "pgvector_ivfflat"]);
  const buckets = (answers.q16 ?? []).filter((v) => v !== "none").length;
  const functions = (answers.q18 ?? []).filter((v) => v !== "none").length;

  const rowsFactor = scale === "gt_1m" ? 24 : scale === "100k_1m" ? 6 : 1;
  const dbMb = Math.min(Math.round((entities * 40 + (vectors ? 220 : 0)) * rowsFactor + 80), 40_000);
  const storageMb = buckets === 0 ? 0 : Math.min(buckets * 900 * (has(answers, "q17", "1gb") ? 8 : has(answers, "q17", "250mb") ? 4 : 1), 200_000);
  const mau = Math.min(authCount * 8_000 + 2_000, 500_000);
  const bandwidthGb = Math.min(Math.round(dbMb / 40 + storageMb / 50 + 2), 5_000);
  const edgeInvocations = functions * 120_000;
  const realtimeMessages = (answers.q20 ?? []).includes("table_changes") ? rowsFactor * 150_000 : 10_000;

  const dimensions: QuotaDimension[] = [
    dim("database", "Database size", dbMb, "MB", FREE_LIMITS.databaseMb, PRO_LIMITS.databaseMb),
    dim("storage", "File storage", Math.round(storageMb / 1024), "GB", FREE_LIMITS.storageGb, PRO_LIMITS.storageGb),
    dim("bandwidth", "Bandwidth / egress", bandwidthGb, "GB", FREE_LIMITS.bandwidthGb, PRO_LIMITS.bandwidthGb),
    dim("mau", "Monthly active users", mau, "MAU", FREE_LIMITS.mau, PRO_LIMITS.mau),
    dim("edge", "Edge Function invocations", edgeInvocations, "/mo", FREE_LIMITS.edgeInvocations, PRO_LIMITS.edgeInvocations),
    dim("realtime", "Realtime messages", realtimeMessages, "/mo", FREE_LIMITS.realtimeMessages, PRO_LIMITS.realtimeMessages)
  ];

  const exceedsFree = dimensions.some((d) => d.projected > d.freeLimit);
  const proOverages = dimensions.filter((d) => d.projected > d.proLimit).length;
  let proCost = 25;
  if (proOverages > 0) {
    proCost += proOverages * 10;
  }
  if ((answers.q24 ?? []).includes("pitr_pro")) proCost += 17;

  const recommendedPlan: QuotaEstimate["recommendedPlan"] = proCost > 25 ? "pro" : exceedsFree ? "pro" : "free";
  const overFree = dimensions.filter((d) => d.projected > d.freeLimit).map((d) => d.label);

  return {
    freeMonthlyCostUsd: 0,
    proMonthlyCostUsd: proCost,
    recommendedPlan,
    exceedsFree,
    dimensions,
    rationale: exceedsFree
      ? `Projected usage exceeds the Free tier on: ${overFree.join(", ")}. Pro ($25/mo) covers this profile.`
      : "Projected usage fits inside the Supabase Free tier ($0/mo). Re-run the estimate as traffic grows."
  };
}

function dim(key: string, label: string, projected: number, unit: string, freeLimit: number, proLimit: number): QuotaDimension {
  return { key, label, projected, unit, freeLimit, proLimit };
}

export function categoryLabel(index: number): string {
  return INTAKE_CATEGORIES.find((c) => c.index === index)?.label ?? `Category ${index}`;
}

export { TOTAL_QUESTIONS, INTAKE_QUESTIONS, INTAKE_CATEGORIES };
