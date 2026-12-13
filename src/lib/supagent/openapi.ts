import { z } from "zod";

export const envelopeShape = {
  ok: z.boolean(),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }).optional()
};

export const WorkspaceCreate = z.object({
  name: z.string().min(1).max(80),
  source_type: z.enum(["github", "snapshot"]),
  repo_full_name: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional(),
  default_branch: z.string().default("main"),
  tenancy_model: z.string().optional()
});

export const IntakeAnswerPatch = z.object({
  answers: z.record(z.string(), z.array(z.string())),
  custom: z.record(z.string(), z.string()).optional()
});

export const ScanRequest = z.object({
  workspace_id: z.string().uuid(),
  snapshot: z
    .object({
      files: z.array(z.object({ path: z.string().min(1), content: z.string().max(2_000_000) })).max(500)
    })
    .optional(),
  github_repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional(),
  github_ref: z.string().default("main")
});

export const ApprovalPatch = z.object({
  mutation_id: z.string().uuid(),
  approval_state: z.enum(["approved", "rejected"]),
  approved_platform: z.enum(["web", "android"]).default("web")
});

export const ExecuteRequest = z.object({
  plan_id: z.string().uuid().optional(),
  workspace_id: z.string().uuid().optional(),
  connection_id: z.string().uuid(),
  environment: z.enum(["branch_staging", "production"]),
  production_confirmation: z.string().optional()
});

export const RetryStepRequest = z.object({
  run_id: z.string().uuid(),
  seq: z.number().int().positive()
});

export const BillingCheckout = z.object({
  plan: z.enum(["pro", "studio"]),
  interval: z.enum(["monthly", "annual"]).default("monthly")
});

export const BillingPortal = z.object({});

export const OAuthStart = z.object({
  workspace_id: z.string().uuid(),
  environment: z.enum(["branch_staging", "production"]),
  project_ref: z.string().min(2).max(40).optional(),
  organization_slug: z.string().min(1).max(80).optional(),
  platform: z.enum(["web", "android"]).default("web")
});

export const OAuthRevoke = z.object({ connection_id: z.string().uuid() });

export interface OpenApiPath {
  [path: string]: {
    [method: string]: unknown;
  };
}

function jsonBody(schemaName: string, required: boolean = true): unknown {
  return {
    required,
    content: { "application/json": { schema: { $ref: `#/components/schemas/${schemaName}` } } }
  };
}

function jsonResponse(schemaName?: string): unknown {
  return {
    description: "SUPAgent JSON envelope",
    content: {
      "application/json": {
        schema: schemaName
          ? { type: "object", properties: { ok: { type: "boolean" }, data: { $ref: `#/components/schemas/${schemaName}` } }, required: ["ok"] }
          : { $ref: "#/components/schemas/Envelope" }
      }
    }
  };
}

function bearerSecurity(): unknown[] {
  return [{ bearerAuth: [] }];
}

const protectedOperation = (summary: string, requestSchema?: string, responseSchema?: string, tag = "SUPAgent") => ({
  summary,
  tags: [tag],
  security: bearerSecurity(),
  ...(requestSchema ? { requestBody: jsonBody(requestSchema) } : {}),
  responses: {
    "200": jsonResponse(responseSchema),
    "401": jsonResponse()
  }
});

export function buildOpenApiDocument(): Record<string, unknown> {
  const schemas: Record<string, unknown> = {
    Envelope: { type: "object", properties: { ok: { type: "boolean" }, error: { type: "object", nullable: true } }, required: ["ok"] },
    WorkspaceCreate: zJson(WorkspaceCreate),
    IntakeAnswerPatch: zJson(IntakeAnswerPatch),
    ScanRequest: zJson(ScanRequest),
    ApprovalPatch: zJson(ApprovalPatch),
    ExecuteRequest: zJson(ExecuteRequest),
    RetryStepRequest: zJson(RetryStepRequest),
    BillingCheckout: zJson(BillingCheckout),
    OAuthStart: zJson(OAuthStart),
    OAuthRevoke: zJson(OAuthRevoke)
  };

  const paths: OpenApiPath = {
    "/api/v1/workspaces": {
      get: protectedOperation("List workspaces for the authenticated user", undefined, undefined, "Workspaces"),
      post: protectedOperation("Create a workspace", "WorkspaceCreate", undefined, "Workspaces")
    },
    "/api/v1/intake/sessions": {
      post: protectedOperation("Create an intake session for a workspace", "WorkspaceCreate", undefined, "Intake")
    },
    "/api/v1/intake/sessions/{sessionId}": {
      patch: protectedOperation("Auto-save intake answers (conditional visibility recomputed)", "IntakeAnswerPatch", undefined, "Intake")
    },
    "/api/v1/intake/sessions/{sessionId}/plan": {
      post: protectedOperation("Generate the architecture plan (SQL, RLS, conflicts, quota)", undefined, undefined, "Intake")
    },
    "/api/v1/scan": {
      post: protectedOperation("Run the deterministic AST + SQL security scanner", "ScanRequest", undefined, "Scanner")
    },
    "/api/v1/approvals": {
      patch: protectedOperation("Approve or reject a plan mutation", "ApprovalPatch", undefined, "Approvals")
    },
    "/api/v1/executions": {
      post: protectedOperation("Start an execution run over approved mutations", "ExecuteRequest", undefined, "Executions"),
      get: protectedOperation("List execution runs", undefined, undefined, "Executions")
    },
    "/api/v1/executions/{runId}": {
      get: protectedOperation("Fetch an execution run with step logs", undefined, undefined, "Executions")
    },
    "/api/v1/executions/{runId}/retry": {
      post: protectedOperation("Retry a failed step", "RetryStepRequest", undefined, "Executions")
    },
    "/api/v1/executions/{runId}/stream": {
      get: {
        summary: "SSE stream of execution step logs",
        tags: ["Executions"],
        security: bearerSecurity(),
        responses: {
          "200": { description: "text/event-stream", content: { "text/event-stream": {} } },
          "401": jsonResponse()
        }
      }
    },
    "/api/v1/supabase/oauth/start": {
      post: protectedOperation("Start Supabase Management API OAuth 2.0 (HMAC-signed state)", "OAuthStart", undefined, "OAuth")
    },
    "/api/v1/supabase/oauth/callback": {
      get: {
        summary: "OAuth callback; exchanges code and stores AES-256-GCM tokens",
        tags: ["OAuth"],
        responses: { "302": { description: "Redirect to web or android App Link" } }
      }
    },
    "/api/v1/supabase/oauth/revoke": {
      post: protectedOperation("Revoke a Management API connection", "OAuthRevoke", undefined, "OAuth")
    },
    "/api/v1/billing/checkout": {
      post: protectedOperation("Create a Stripe Checkout session (Pro / Studio)", "BillingCheckout", undefined, "Billing")
    },
    "/api/v1/billing/portal": {
      post: protectedOperation("Create a Stripe Customer Portal session", "BillingPortal", undefined, "Billing")
    },
    "/api/v1/billing/entitlements": {
      get: protectedOperation("Current plan and active entitlements", undefined, undefined, "Billing")
    },
    "/api/v1/webhooks/stripe": {
      post: {
        summary: "Stripe webhook receiver (entitlements.active_entitlement_summary.updated + dedup)",
        tags: ["Billing"],
        security: [],
        responses: { "200": jsonResponse() }
      }
    },
    "/api/v1/openapi.json": {
      get: { summary: "This document (OpenAPI 3.1)", tags: ["Meta"], security: [], responses: { "200": { description: "OpenAPI document" } } }
    }
  };

  return {
    openapi: "3.1.0",
    info: {
      title: "SUPAgent API",
      version: "1.0.0",
      description:
        "Bearer-JWT API for the SUPAgent Supabase Account Copilot & Schema/Security Architect. Identical contract for the web control plane and the future Kotlin + Jetpack Compose Android client."
    },
    servers: [{ url: process.env.SUPAGENT_APP_URL ?? "http://localhost:3000" }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "Supabase Auth JWT" }
      },
      schemas
    },
    paths
  };
}

function zJson(schema: z.ZodType): unknown {
  const json = z.toJSONSchema(schema, { target: "draft-2020-12", io: "input" }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}
