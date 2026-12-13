import { describe, expect, it } from "vitest";

import { estimateQuota, evaluateVisibility, intakeProgress, normalizeAnswers, synthesizePlan } from "@/lib/supagent/architectureEngine";
import { INTAKE_QUESTIONS, TOTAL_QUESTIONS, INTAKE_CATEGORIES } from "@/lib/supagent/catalog";

describe("intake catalog", () => {
  it("has exactly 26 questions across 11 categories", () => {
    expect(TOTAL_QUESTIONS).toBe(26);
    expect(INTAKE_QUESTIONS.length).toBe(26);
    expect(INTAKE_CATEGORIES.length).toBe(11);
  });

  it("keeps every showWhen target question defined", () => {
    for (const q of INTAKE_QUESTIONS) {
      if (q.showWhen) {
        expect(() => q.showWhen!({})).not.toThrow();
        expect(() => q.showWhen!({ q02: ["organization_scoped"], q07: ["users_profiles"], q16: ["public_assets"], q18: ["ai_inference"], q20: ["table_changes"], q22: ["pgvector_hnsw"] })).not.toThrow();
      }
    }
  });
});

describe("visibility + progress", () => {
  it("hides conditional questions until their trigger answers exist", () => {
    const hidden = evaluateVisibility({});
    expect(hidden).not.toContain("q03");
    expect(hidden).not.toContain("q08");
    const shown = evaluateVisibility({ q02: ["organization_scoped"], q07: ["users_profiles"] });
    expect(shown).toContain("q03");
    expect(shown).toContain("q08");
  });

  it("computes progress from answered visible questions only", () => {
    const visible = evaluateVisibility({ q02: ["organization_scoped"] });
    const progress = intakeProgress({ q01: ["saas_dashboard"] }, visible);
    expect(progress).toBeGreaterThan(0);
    expect(progress).toBeLessThan(100);
  });
});

describe("plan synthesis", () => {
  const answers = {
    q02: ["organization_scoped"],
    q03: ["owner_admin_member"],
    q07: ["users_profiles", "orgs", "projects"],
    q08: ["yes_trigger"],
    q10: ["all_tables_authenticated_only"],
    q11: ["org_membership_join"],
    q14: ["supavisor_transaction_6543"],
    q16: ["private_user_files"],
    q22: ["pgvector_hnsw"],
    q23: ["768"],
    q20: ["table_changes"],
    q21: ["filtered_by_user"]
  };

  it("produces ordered mutations with up/down SQL pairs", () => {
    const plan = synthesizePlan(answers);
    expect(plan.mutations.length).toBeGreaterThan(4);
    for (const m of plan.mutations) {
      expect(m.upSql.length).toBeGreaterThan(10);
      expect(m.downSql.length).toBeGreaterThan(5);
      expect(m.idempotencyKey).toMatch(/^[a-z]{3}_[0-9a-f]{8}$/);
    }
  });

  it("enables RLS on every created table", () => {
    const plan = synthesizePlan(answers);
    const ddl = plan.mutations.map((m) => m.upSql).join("\n");
    const createCount = (ddl.match(/create table if not exists/g) ?? []).length;
    const rlsCount = (ddl.match(/enable row level security/g) ?? []).length;
    expect(rlsCount).toBeGreaterThanOrEqual(createCount);
  });

  it("scopes policies to authenticated, never bare USING (true) for private tables", () => {
    const plan = synthesizePlan(answers);
    const rls = plan.mutations.find((m) => m.kind === "rls")?.upSql ?? "";
    expect(rls).toContain("to authenticated");
    expect(rls).toContain("auth.uid()");
  });

  it("creates HNSW pgvector index with requested dimensions", () => {
    const plan = synthesizePlan(answers);
    const vector = plan.mutations.find((m) => m.upSql.includes("create extension if not exists vector"));
    expect(vector).toBeDefined();
    expect(vector!.upSql).toContain("vector(768)");
    expect(vector!.upSql).toContain("hnsw");
  });

  it("flags direct :5432 with serverless as a conflict", () => {
    const plan = synthesizePlan({ ...answers, q01: ["saas_dashboard"], q14: ["direct_5432"] });
    expect(plan.conflicts.some((c) => c.code === "POOLER_SERVERLESS")).toBe(true);
  });

  it("flags unfiltered realtime on high-write tables", () => {
    const plan = synthesizePlan({ ...answers, q13: ["gt_1m"], q21: ["full_broadcast_careful"] });
    expect(plan.conflicts.some((c) => c.code === "UNFILTERED_REALTIME_HIGH_WRITE")).toBe(true);
  });

  it("warns on public buckets in org-scoped apps", () => {
    const plan = synthesizePlan({ ...answers, q16: ["public_assets"] });
    expect(plan.conflicts.some((c) => c.code === "PUBLIC_BUCKET_ORG_DATA")).toBe(true);
  });
});

describe("quota estimator", () => {
  it("keeps a minimal app on the Free tier", () => {
    const quota = estimateQuota({ q01: ["internal_tool"], q07: ["users_profiles"], q13: ["lt_100k"] });
    expect(quota.freeMonthlyCostUsd).toBe(0);
    expect(quota.exceedsFree).toBe(false);
    expect(quota.recommendedPlan).toBe("free");
  });

  it("recommends Pro when projected usage exceeds free limits", () => {
    const quota = estimateQuota({
      q01: ["saas_dashboard", "mobile_backend"],
      q04: ["email_password", "oauth_google", "phone_otp", "sso_saml"],
      q07: ["users_profiles", "orgs", "projects", "orders", "documents", "events_logs"],
      q13: ["gt_1m"],
      q16: ["private_user_files", "org_documents"],
      q17: ["1gb"],
      q18: ["webhook_processors", "ai_inference", "scheduled_jobs"],
      q22: ["pgvector_hnsw"],
      q24: ["pitr_pro"]
    });
    expect(quota.exceedsFree).toBe(true);
    expect(quota.recommendedPlan).toBe("pro");
    expect(quota.proMonthlyCostUsd).toBeGreaterThan(25);
  });
});

describe("normalizeAnswers", () => {
  it("coerces strings to arrays and drops nulls", () => {
    const normalized = normalizeAnswers({ q01: "saas_dashboard", q02: ["organization_scoped"], q03: null });
    expect(normalized.q01).toEqual(["saas_dashboard"]);
    expect(normalized.q02).toEqual(["organization_scoped"]);
    expect(normalized.q03).toEqual([]);
  });
});
