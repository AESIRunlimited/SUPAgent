import type { IntakeCategory, IntakeQuestion } from "./types";

export const INTAKE_CATEGORIES: IntakeCategory[] = [
  { index: 1, key: "app_tenancy", label: "App & Tenancy" },
  { index: 2, key: "authentication", label: "Authentication" },
  { index: 3, key: "core_data", label: "Core Data Model" },
  { index: 4, key: "rls", label: "Row-Level Security" },
  { index: 5, key: "performance", label: "Performance & Indexes" },
  { index: 6, key: "storage", label: "Storage & Media" },
  { index: 7, key: "edge_functions", label: "Edge Functions" },
  { index: 8, key: "realtime", label: "Realtime & Presence" },
  { index: 9, key: "ai_vector", label: "AI & pgvector" },
  { index: 10, key: "branching_backups", label: "Branching & Backups" },
  { index: 11, key: "client_sdk", label: "Client & SDK Guardrails" }
];

const opt = (value: string, label: string, description?: string) => ({ value, label, description });

export const INTAKE_QUESTIONS: IntakeQuestion[] = [
  {
    id: "q01",
    category: "app_tenancy",
    categoryIndex: 1,
    prompt: "What kind of application are you architecting?",
    help: "Select every surface this Supabase project must serve.",
    multiSelect: true,
    allowCustom: true,
    options: [
      opt("saas_dashboard", "SaaS web dashboard"),
      opt("mobile_backend", "Mobile app backend"),
      opt("ecommerce", "E-commerce"),
      opt("internal_tool", "Internal tool"),
      opt("ai_app", "AI application"),
      opt("api_service", "Headless API service")
    ]
  },
  {
    id: "q02",
    category: "app_tenancy",
    categoryIndex: 1,
    prompt: "Which tenancy model fits your data?",
    help: "Drives foreign keys, RLS identity columns, and index synthesis.",
    multiSelect: false,
    options: [
      opt("user_scoped", "User-scoped rows", "Every row belongs to one auth user."),
      opt("organization_scoped", "Organization-scoped", "Rows belong to orgs with member roles."),
      opt("hybrid", "Hybrid", "Some tables user-scoped, some org-scoped."),
      opt("public_content", "Mostly public content", "Public reads, authenticated writes.")
    ]
  },
  {
    id: "q03",
    category: "app_tenancy",
    categoryIndex: 1,
    prompt: "Which organization roles do you need?",
    help: "Only shown for organization-scoped or hybrid tenancy.",
    multiSelect: false,
    showWhen: (a) => (a.q02 ?? []).some((v) => v === "organization_scoped" || v === "hybrid"),
    options: [
      opt("none", "No roles", "Any org member can act on org rows."),
      opt("owner_member", "Owner + member"),
      opt("owner_admin_member", "Owner + admin + member"),
      opt("custom_roles", "Custom roles table")
    ]
  },
  {
    id: "q04",
    category: "authentication",
    categoryIndex: 2,
    prompt: "Which authentication methods will you enable?",
    help: "Multi-select; affects MAU projection and auth config steps.",
    multiSelect: true,
    allowCustom: true,
    options: [
      opt("email_password", "Email + password"),
      opt("magic_link", "Magic link"),
      opt("oauth_github", "OAuth: GitHub"),
      opt("oauth_google", "OAuth: Google"),
      opt("phone_otp", "Phone OTP"),
      opt("anonymous", "Anonymous sign-in"),
      opt("sso_saml", "SSO / SAML (Pro)")
    ]
  },
  {
    id: "q05",
    category: "authentication",
    categoryIndex: 2,
    prompt: "Do you need multi-factor authentication?",
    help: "TOTP is free; SMS factors cost per message on any tier.",
    multiSelect: false,
    options: [
      opt("none", "No MFA"),
      opt("totp", "TOTP authenticator app"),
      opt("sms", "SMS factor (metered)")
    ]
  },
  {
    id: "q06",
    category: "authentication",
    categoryIndex: 2,
    prompt: "How will clients hold sessions?",
    help: "Decides @supabase/ssr cookie handling vs native token storage.",
    multiSelect: false,
    options: [
      opt("browser_cookie_ssr", "Browser cookies via @supabase/ssr"),
      opt("native_token", "Native Bearer token (mobile/desktop)"),
      opt("both", "Both web SSR and native clients")
    ]
  },
  {
    id: "q07",
    category: "core_data",
    categoryIndex: 3,
    prompt: "Which core entities does the schema need?",
    help: "Multi-select; each becomes a table with tenancy columns and RLS.",
    multiSelect: true,
    allowCustom: true,
    options: [
      opt("users_profiles", "profiles (public.users)"),
      opt("orgs", "organizations + memberships"),
      opt("projects", "projects"),
      opt("orders", "orders"),
      opt("documents", "documents"),
      opt("events_logs", "event logs")
    ]
  },
  {
    id: "q08",
    category: "core_data",
    categoryIndex: 3,
    prompt: "Auto-create a profile row on signup?",
    help: "Synthesizes a security definer handle_new_user() trigger.",
    multiSelect: false,
    showWhen: (a) => (a.q07 ?? []).includes("users_profiles"),
    options: [
      opt("yes_trigger", "Yes, via auth.users trigger"),
      opt("no", "No, created explicitly")
    ]
  },
  {
    id: "q09",
    category: "core_data",
    categoryIndex: 3,
    prompt: "What deletion strategy should DDL enforce?",
    help: "Affects ON DELETE clauses and soft-delete columns.",
    multiSelect: false,
    options: [
      opt("hard_delete", "Hard delete with cascades"),
      opt("soft_delete", "Soft delete (deleted_at column)"),
      opt("cascade", "Cascade to dependents")
    ]
  },
  {
    id: "q10",
    category: "rls",
    categoryIndex: 4,
    prompt: "What is the default RLS posture?",
    help: "Every synthesized table gets ENABLE ROW LEVEL SECURITY.",
    multiSelect: false,
    options: [
      opt("all_tables_authenticated_only", "All tables private, authenticated only"),
      opt("public_read_private_write", "Public SELECT, authenticated writes"),
      opt("service_role_only_writes", "Reads authenticated, writes service role only"),
      opt("mixed", "Mixed per table")
    ]
  },
  {
    id: "q11",
    category: "rls",
    categoryIndex: 4,
    prompt: "Which identity should policies key on?",
    help: "Direct user_id columns are fastest; membership joins are more flexible.",
    multiSelect: false,
    options: [
      opt("user_id_direct", "auth.uid() = user_id", "Direct column comparison, index-friendly."),
      opt("org_membership_join", "Org membership join", "Policy joins public.org_memberships."),
      opt("both", "Both patterns", "User tables direct, org tables joined.")
    ]
  },
  {
    id: "q12",
    category: "rls",
    categoryIndex: 4,
    prompt: "Do any roles need elevated read access?",
    help: "Becomes extra SELECT policies scoped to specific roles.",
    multiSelect: true,
    options: [
      opt("none", "None"),
      opt("support_staff", "Support staff (read-only)"),
      opt("analytics_readonly", "Analytics read-only role")
    ]
  },
  {
    id: "q13",
    category: "performance",
    categoryIndex: 5,
    prompt: "What row scale do you expect on hot tables?",
    help: "Drives index strategy and tier recommendation.",
    multiSelect: false,
    options: [
      opt("lt_100k", "Under 100k rows"),
      opt("100k_1m", "100k – 1M rows"),
      opt("gt_1m", "Over 1M rows")
    ]
  },
  {
    id: "q14",
    category: "performance",
    categoryIndex: 5,
    prompt: "How will serverless functions connect to Postgres?",
    help: "Serverless platforms must use the Supavisor transaction pooler on :6543.",
    multiSelect: false,
    options: [
      opt("supavisor_transaction_6543", "Supavisor transaction pooler :6543"),
      opt("supavisor_session", "Supavisor session pooler :5432-pooler"),
      opt("direct_5432", "Direct :5432 connection")
    ]
  },
  {
    id: "q15",
    category: "performance",
    categoryIndex: 5,
    prompt: "Which heavy query patterns apply?",
    help: "Adds trigram/tsvector/HNSW index synthesis.",
    multiSelect: true,
    options: [
      opt("none", "None"),
      opt("full_text_search", "Full-text search"),
      opt("time_series_ranges", "Time-range scans"),
      opt("geo_queries", "Geo queries")
    ]
  },
  {
    id: "q16",
    category: "storage",
    categoryIndex: 6,
    prompt: "Which Storage buckets do you need?",
    help: "Bucket DDL plus storage.objects folder policies are synthesized.",
    multiSelect: true,
    allowCustom: true,
    options: [
      opt("none", "No file storage"),
      opt("public_assets", "Public assets bucket"),
      opt("private_user_files", "Private per-user files bucket"),
      opt("org_documents", "Private per-org documents bucket")
    ]
  },
  {
    id: "q17",
    category: "storage",
    categoryIndex: 6,
    prompt: "What is the largest single upload?",
    help: "Feeds the quota projection for Storage.",
    multiSelect: false,
    showWhen: (a) => !(a.q16 ?? []).includes("none") && (a.q16 ?? []).length > 0,
    options: [
      opt("5mb", "≤ 5 MB"),
      opt("50mb", "≤ 50 MB"),
      opt("250mb", "≤ 250 MB"),
      opt("1gb", "≤ 1 GB (Pro recommended)")
    ]
  },
  {
    id: "q18",
    category: "edge_functions",
    categoryIndex: 7,
    prompt: "Which Edge Functions will you deploy?",
    help: "Function scaffolds and secret steps are listed in the plan.",
    multiSelect: true,
    allowCustom: true,
    options: [
      opt("none", "None"),
      opt("webhook_processors", "Webhook processors"),
      opt("ai_inference", "AI inference proxy"),
      opt("scheduled_jobs", "Scheduled jobs")
    ]
  },
  {
    id: "q19",
    category: "edge_functions",
    categoryIndex: 7,
    prompt: "How should Edge Functions verify JWTs?",
    help: "verify_jwt = true rejects calls without a valid Supabase JWT.",
    multiSelect: false,
    showWhen: (a) => !(a.q18 ?? []).includes("none") && (a.q18 ?? []).length > 0,
    options: [
      opt("enforce", "Enforce verify_jwt globally"),
      opt("per_function", "Per-function choice"),
      opt("disabled", "Disabled (public webhooks only)")
    ]
  },
  {
    id: "q20",
    category: "realtime",
    categoryIndex: 8,
    prompt: "Which Realtime capabilities do you need?",
    help: "Table changes are added to the supabase_realtime publication.",
    multiSelect: true,
    options: [
      opt("none", "None"),
      opt("table_changes", "Postgres changes"),
      opt("broadcast", "Broadcast channels"),
      opt("presence", "Presence")
    ]
  },
  {
    id: "q21",
    category: "realtime",
    categoryIndex: 8,
    prompt: "How should Realtime exposure be scoped?",
    help: "Unfiltered realtime on high-write tables is a known footgun.",
    multiSelect: false,
    showWhen: (a) => (a.q20 ?? []).includes("table_changes"),
    options: [
      opt("filtered_by_user", "RLS-filtered per user"),
      opt("org_scoped", "Org-scoped"),
      opt("full_broadcast_careful", "Full table broadcast (careful)")
    ]
  },
  {
    id: "q22",
    category: "ai_vector",
    categoryIndex: 9,
    prompt: "Do you need vector search?",
    help: "Synthesizes pgvector extension, vector columns, and HNSW indexes.",
    multiSelect: false,
    options: [
      opt("none", "No embeddings"),
      opt("pgvector_hnsw", "pgvector with HNSW"),
      opt("pgvector_ivfflat", "pgvector with IVFFlat")
    ]
  },
  {
    id: "q23",
    category: "ai_vector",
    categoryIndex: 9,
    prompt: "Which embedding dimensions?",
    help: "Must match your embedding model exactly.",
    multiSelect: false,
    showWhen: (a) => (a.q22 ?? []).some((v) => v.startsWith("pgvector")),
    options: [
      opt("384", "384 (all-MiniLM)"),
      opt("768", "768 (nomic-embed)"),
      opt("1536", "1536 (text-embedding-3-small)"),
      opt("3072", "3072 (text-embedding-3-large)")
    ]
  },
  {
    id: "q24",
    category: "branching_backups",
    categoryIndex: 10,
    prompt: "What is your branching & backup posture?",
    help: "Multi-select; PITR is a Pro add-on.",
    multiSelect: true,
    options: [
      opt("supabase_branching", "Supabase branching for staging"),
      opt("weekly_logical_backup", "Weekly logical backups"),
      opt("pitr_pro", "PITR (Pro add-on)")
    ]
  },
  {
    id: "q25",
    category: "client_sdk",
    categoryIndex: 11,
    prompt: "Which client stacks talk to Supabase?",
    help: "Guards against untyped clients and deprecated helpers.",
    multiSelect: true,
    allowCustom: true,
    options: [
      opt("nextjs_app_router", "Next.js App Router (@supabase/ssr)"),
      opt("react_spa", "React SPA"),
      opt("react_native", "React Native"),
      opt("android_kotlin", "Android Kotlin"),
      opt("server_only", "Server-only (no browser client)")
    ]
  },
  {
    id: "q26",
    category: "client_sdk",
    categoryIndex: 11,
    prompt: "How will database.types.ts stay fresh?",
    help: "The execution engine regenerates types after every migration.",
    multiSelect: false,
    options: [
      opt("ci_generated", "Generated in CI after migrations"),
      opt("manual", "Manually via supabase gen types"),
      opt("none", "Not using typed clients")
    ]
  }
];

export const TOTAL_QUESTIONS = INTAKE_QUESTIONS.length;

export function questionById(id: string): IntakeQuestion | undefined {
  return INTAKE_QUESTIONS.find((q) => q.id === id);
}
