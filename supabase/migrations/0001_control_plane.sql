-- SUPAgent control plane schema (Supabase Free Tier PostgreSQL)
-- Strict owner RLS everywhere: auth.uid() = user_id
-- Token vault: AES-256-GCM ciphertext columns, never plaintext tokens.

create extension if not exists "pgcrypto";

-- ============ 1. WORKSPACES ============
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  source_type text not null check (source_type in ('github', 'snapshot')),
  repo_full_name text,
  default_branch text default 'main',
  detected_frameworks jsonb not null default '[]'::jsonb,
  tenancy_model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);
alter table public.workspaces enable row level security;

create index if not exists workspaces_user_id_idx on public.workspaces (user_id);

create policy "workspaces_owner_all" on public.workspaces
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============ 2. INTAKE (26-question / 11-category state) ============
create table if not exists public.intake_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  answers jsonb not null default '{}'::jsonb,
  visible_question_ids jsonb not null default '[]'::jsonb,
  progress int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.intake_sessions enable row level security;

create index if not exists intake_sessions_workspace_idx on public.intake_sessions (workspace_id);
create index if not exists intake_sessions_user_idx on public.intake_sessions (user_id);

create policy "intake_sessions_owner_all" on public.intake_sessions
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.intake_answers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.intake_sessions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  question_id text not null,
  selected jsonb not null default '[]'::jsonb,
  custom text,
  updated_at timestamptz not null default now(),
  unique (session_id, question_id)
);
alter table public.intake_answers enable row level security;

create index if not exists intake_answers_session_idx on public.intake_answers (session_id);
create index if not exists intake_answers_user_idx on public.intake_answers (user_id);

create policy "intake_answers_owner_all" on public.intake_answers
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============ 3. REPO SCAN RUNS ============
create table if not exists public.repo_scan_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'running', 'completed', 'failed')),
  files_scanned int not null default 0,
  uses_supabase_sdk boolean not null default false,
  detected_sdks jsonb not null default '[]'::jsonb,
  code_scan_signals jsonb not null default '{}'::jsonb,
  security_gaps jsonb not null default '[]'::jsonb,
  raw_ast_findings jsonb not null default '[]'::jsonb,
  error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.repo_scan_runs enable row level security;

create index if not exists repo_scan_runs_workspace_idx on public.repo_scan_runs (workspace_id);
create index if not exists repo_scan_runs_user_idx on public.repo_scan_runs (user_id);

create policy "repo_scan_runs_owner_all" on public.repo_scan_runs
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============ 4. ARCHITECTURE PLANS & MUTATIONS ============
create table if not exists public.architecture_plans (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  session_id uuid references public.intake_sessions (id) on delete set null,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'approved', 'executing', 'executed', 'failed')),
  ddl_sql text not null default '',
  rls_policies jsonb not null default '[]'::jsonb,
  indexes jsonb not null default '[]'::jsonb,
  infra_steps jsonb not null default '[]'::jsonb,
  conflicts jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  quota_estimate jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.architecture_plans enable row level security;

create index if not exists architecture_plans_workspace_idx on public.architecture_plans (workspace_id);
create index if not exists architecture_plans_user_idx on public.architecture_plans (user_id);

create policy "architecture_plans_owner_all" on public.architecture_plans
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.plan_mutations (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.architecture_plans (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  seq int not null,
  kind text not null check (kind in ('ddl', 'rls', 'index', 'trigger', 'auth_config', 'storage', 'edge_function', 'realtime')),
  title text not null,
  description text,
  environment text not null default 'branch_staging' check (environment in ('branch_staging', 'production')),
  up_sql text not null,
  down_sql text not null,
  idempotency_key text not null,
  approval_state text not null default 'pending' check (approval_state in ('pending', 'approved', 'rejected', 'executed', 'failed')),
  approved_platform text check (approved_platform in ('web', 'android')),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (plan_id, seq)
);
alter table public.plan_mutations enable row level security;

create index if not exists plan_mutations_plan_idx on public.plan_mutations (plan_id);
create index if not exists plan_mutations_user_idx on public.plan_mutations (user_id);

create policy "plan_mutations_owner_all" on public.plan_mutations
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============ 5. SUPABASE OAUTH CONNECTIONS (AES-256-GCM token vault) ============
create table if not exists public.supabase_oauth_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  organization_slug text not null,
  project_ref text not null,
  environment text not null default 'branch_staging' check (environment in ('branch_staging', 'production')),
  scope text not null default 'default',
  encrypted_access_token text not null,
  encrypted_refresh_token text,
  token_expires_at timestamptz,
  status text not null default 'connected' check (status in ('connected', 'expired', 'revoked')),
  connected_platform text not null default 'web' check (connected_platform in ('web', 'android')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, project_ref, environment)
);
alter table public.supabase_oauth_connections enable row level security;

create index if not exists supabase_oauth_connections_workspace_idx on public.supabase_oauth_connections (workspace_id);
create index if not exists supabase_oauth_connections_user_idx on public.supabase_oauth_connections (user_id);

create policy "supabase_oauth_connections_owner_all" on public.supabase_oauth_connections
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ============ 6. EXECUTION RUNS / STEP LOGS / AUDIT LOGS ============
create table if not exists public.execution_runs (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.architecture_plans (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  connection_id uuid references public.supabase_oauth_connections (id) on delete set null,
  project_ref text not null,
  environment text not null default 'branch_staging' check (environment in ('branch_staging', 'production')),
  status text not null default 'pending' check (status in ('pending', 'running', 'completed', 'failed', 'rolled_back')),
  steps_total int not null default 0,
  steps_completed int not null default 0,
  steps_failed int not null default 0,
  database_types_ts text,
  github_pr_url text,
  patch_bundle_markdown text,
  idempotency_keys jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.execution_runs enable row level security;

create index if not exists execution_runs_plan_idx on public.execution_runs (plan_id);
create index if not exists execution_runs_user_idx on public.execution_runs (user_id);

create policy "execution_runs_owner_all" on public.execution_runs
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.execution_step_logs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.execution_runs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  mutation_id uuid references public.plan_mutations (id) on delete set null,
  seq int not null,
  attempt int not null default 1,
  level text not null default 'info' check (level in ('info', 'success', 'warn', 'error')),
  message text not null,
  detail jsonb,
  created_at timestamptz not null default now(),
  unique (run_id, seq, attempt)
);
alter table public.execution_step_logs enable row level security;

create index if not exists execution_step_logs_run_idx on public.execution_step_logs (run_id);
create index if not exists execution_step_logs_user_idx on public.execution_step_logs (user_id);

create policy "execution_step_logs_owner_all" on public.execution_step_logs
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid references public.workspaces (id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  environment text check (environment in ('branch_staging', 'production')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.audit_logs enable row level security;

create index if not exists audit_logs_user_idx on public.audit_logs (user_id);
create index if not exists audit_logs_workspace_idx on public.audit_logs (workspace_id);

create policy "audit_logs_owner_select" on public.audit_logs
  for select to authenticated
  using (auth.uid() = user_id);

-- Audit logs are append-only via service role / server routes; no client insert policy.

-- ============ 7. SELF-BILLING & FEATURE GATING ============
create table if not exists public.billing_customers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text not null unique,
  plan text not null default 'free' check (plan in ('free', 'pro', 'studio')),
  billing_interval text not null default 'monthly' check (billing_interval in ('monthly', 'annual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.billing_customers enable row level security;

create policy "billing_customers_owner_select" on public.billing_customers
  for select to authenticated
  using (auth.uid() = user_id);

create table if not exists public.user_entitlements (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'pro', 'studio')),
  active_entitlements jsonb not null default '[]'::jsonb,
  current_period_end timestamptz,
  reconciled_at timestamptz not null default now()
);
alter table public.user_entitlements enable row level security;

create policy "user_entitlements_owner_select" on public.user_entitlements
  for select to authenticated
  using (auth.uid() = user_id);

create table if not exists public.usage_periods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  intake_sessions_used int not null default 0,
  repo_scans_used int not null default 0,
  executions_used int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, period_start)
);
alter table public.usage_periods enable row level security;

create index if not exists usage_periods_user_idx on public.usage_periods (user_id);

create policy "usage_periods_owner_all" on public.usage_periods
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.stripe_webhook_events (
  id text primary key,
  type text not null,
  payload jsonb not null,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.stripe_webhook_events enable row level security;

-- No client policies: webhook dedup rows are written by the server route (service role) only.

-- ============ updated_at triggers ============
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['workspaces', 'intake_sessions', 'architecture_plans', 'supabase_oauth_connections', 'billing_customers'] loop
    execute format('drop trigger if exists %I_touch_updated_at on public.%I', t, t);
    execute format(
      'create trigger %I_touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()',
      t, t
    );
  end loop;
end;
$$;
