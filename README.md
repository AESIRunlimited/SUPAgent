# SUPAgent

**Supabase Account Copilot & Schema/Security Architect** — a dark, sleek, futuristic control plane that turns a 26-question architecture intake into deterministic SQL DDL + RLS policies, scans repositories for security drift, and executes idempotent migrations against the Supabase Management API with rollback pairs, live SSE telemetry, and GitHub PR / `.patch` delivery.

## Engines

| Engine | Entry point | What it does |
| --- | --- | --- |
| Architecture Intake | `src/lib/supagent/catalog.ts` + `architectureEngine.ts` | 26 questions across 11 categories with `showWhen` conditional logic, deterministic SQL/RLS/index synthesis, conflict rules, Free ($0/mo) vs Pro ($25/mo+) quota estimation |
| Repo Scanner | `src/lib/supagent/repoScanner.ts` | TypeScript AST + SQL statement scan for `CRITICAL_SERVICE_ROLE_EXPOSURE`, `CRITICAL_RLS_DISABLED`, `CRITICAL_PERMISSIVE_POLICY`, `PERF_UNINDEXED_RLS_COLUMN`, `DRIFT_DEPRECATED_AUTH_HELPERS`, `MISSING_TYPE_SAFETY` |
| Execution Engine | `src/lib/supagent/executionEngine.ts` | OAuth 2.0 (HMAC-signed state, AES-256-GCM token vault), idempotent sequential Management API execution with `down.sql` rollbacks, `database.types.ts` regeneration, GitHub PR or `.patch` bundles |
| Self-Billing | `src/lib/supagent/billing.ts` | Stripe Checkout, Customer Portal, Entitlements reconciliation (`entitlements.active_entitlement_summary.updated` via full pagination) |

## API (Bearer JWT, mobile-ready)

Every `/api/v1/*` route authenticates with `Authorization: Bearer <supabase-jwt>` — identical contract for the web control plane and a future Kotlin + Jetpack Compose Android client. The full OpenAPI 3.1 document is served at `GET /api/v1/openapi.json` (generated from Zod schemas).

Key routes: `/api/v1/workspaces`, `/api/v1/intake/sessions[/id[/plan]]`, `/api/v1/scan`, `/api/v1/plans`, `/api/v1/approvals`, `/api/v1/executions[/runId[/stream|/retry]]`, `/api/v1/supabase/oauth/{start,callback,revoke,connections}`, `/api/v1/billing/{checkout,portal,entitlements}`, `/api/v1/webhooks/stripe`.

## Safety model

- **Branch / Staging by default.** Production connections are a separate OAuth grant with a crimson indicator.
- **Typed PRODUCTION confirmation.** Executing against production requires typing `PRODUCTION` in the approval modal and the API rejects the run without it (`403 PRODUCTION_CONFIRMATION_REQUIRED`).
- **Per-step approvals.** Every mutation carries an `up.sql` / `down.sql` pair; failed steps roll back automatically and can be retried.
- **Secret hygiene.** OAuth tokens are AES-256-GCM encrypted at rest (`SUPAGENT_TOKEN_VAULT_KEY`); only `.env.example` placeholders live in git.

## Free-tier setup guide

### 1. Control-plane Supabase (Free tier)

1. Create a project at [supabase.com](https://supabase.com) (Free tier is enough).
2. Run the control-plane migration: SQL Editor → paste `supabase/migrations/0001_control_plane.sql` → Run. It creates all tables with strict owner RLS (`auth.uid() = user_id`).
3. Collect `Settings → API`: project URL (`NEXT_PUBLIC_SUPABASE_URL`), anon key (`NEXT_PUBLIC_SUPABASE_ANON_KEY`), JWT secret (`SUPABASE_JWT_SECRET`), service-role key (`CONTROL_PLANE_SERVICE_ROLE_KEY` — server-side only).
4. Generate a 32-byte vault key: `openssl rand -hex 32` → `SUPAGENT_TOKEN_VAULT_KEY`.

### 2. Supabase Management API OAuth 2.0

1. Register an OAuth app at [api.supabase.com](https://api.supabase.com) (Supabase Dashboard → Organization → OAuth Apps) with redirect URI `https://YOUR-DOMAIN/api/v1/supabase/oauth/callback` (add `supagent://auth/supabase/callback` for the future Android client).
2. Copy the client id/secret into `SUPABASE_OAUTH_CLIENT_ID` / `SUPABASE_OAUTH_CLIENT_SECRET`.
3. The `/api/v1/supabase/oauth/start` route issues HMAC-signed state; the callback exchanges the code, encrypts tokens, and upserts `supabase_oauth_connections`.

### 3. Deploy the web app (Vercel free tier)

```bash
npm install
cp .env.example .env.local   # fill every value
npm run dev                  # http://localhost:3000
```

Push to GitHub and import the repo at [vercel.com](https://vercel.com) (Hobby plan), then add the same env vars in Project → Settings → Environment Variables with `SUPAGENT_APP_URL=https://your-app.vercel.app`.

### 4. AI synthesis routing (free tiers)

Set `OPENROUTER_API_KEY` (openrouter.ai free models) and/or `GOOGLE_AI_STUDIO_API_KEY` (aistudio.google.com free tier). All LLM output is validated with Zod before use; deterministic scanning, synthesis, conflict detection, and quota math never call an LLM.

### 5. Stripe self-billing

1. Create Pro ($29/mo) and Studio ($99/mo) products with monthly + annual prices in Stripe test mode.
2. Copy the price IDs into `STRIPE_PRICE_PRO_*` / `STRIPE_PRICE_STUDIO_*`.
3. Add a webhook endpoint `https://YOUR-DOMAIN/api/v1/webhooks/stripe` subscribed to `entitlements.active_entitlement_summary.updated`, `checkout.session.completed`, and `customer.subscription.*` events → `STRIPE_WEBHOOK_SECRET`. Webhook events are deduplicated in `stripe_webhook_events`.
4. Enable the Customer Portal and the Entitlements feature (with `pro` / `studio` lookup keys) in the Stripe dashboard.

### 6. GitHub credentials (PR / scan)

Create a fine-grained PAT with **Contents: Read/Write** and **Pull requests: Read/Write** on your repos → `GITHUB_TOKEN`. The scanner reads repo trees/blobs through the GitHub API; the execution engine opens PRs containing migration pairs + regenerated `database.types.ts`.

## Development

```bash
npm run dev         # Next.js dev server
npm run test        # vitest (29 deterministic engine tests)
npm run typecheck   # tsc --noEmit
npm run build       # production build
```

## Project layout

```
src/
  app/                      # App Router pages + /api/v1 routes
    page.tsx                # 3D cinematic landing (R3F + reduced-motion fallback)
    dashboard/              # workspace switcher, import, plan tier
    workspaces/[id]/        # intake, audit, approvals, executions
    settings/billing/       # Free / Pro / Studio plans
  components/three/         # 3D telemetry core + 2D static fallback
  lib/supabase/             # admin (server) + browser clients
  lib/supagent/             # engines, crypto vault, openapi, billing
supabase/migrations/        # control-plane SQL with strict owner RLS
tests/                      # vitest suites for the engines
```
