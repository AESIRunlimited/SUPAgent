export type PlanTier = "free" | "pro" | "studio";
export type Environment = "branch_staging" | "production";
export type Platform = "web" | "android";
export type MutationKind =
  | "ddl"
  | "rls"
  | "index"
  | "trigger"
  | "auth_config"
  | "storage"
  | "edge_function"
  | "realtime";

export type IntakeAnswers = Record<string, string[]>;

export interface IntakeOption {
  value: string;
  label: string;
  description?: string;
}

export interface IntakeQuestion {
  id: string;
  category: string;
  categoryIndex: number;
  prompt: string;
  help: string;
  multiSelect: boolean;
  options: IntakeOption[];
  showWhen?: (answers: IntakeAnswers) => boolean;
  allowCustom?: boolean;
}

export interface IntakeCategory {
  index: number;
  key: string;
  label: string;
}

export interface PlanMutationDraft {
  seq: number;
  kind: MutationKind;
  title: string;
  description: string;
  environment: Environment;
  upSql: string;
  downSql: string;
  idempotencyKey: string;
}

export interface ConflictFinding {
  severity: "conflict" | "warning";
  code: string;
  title: string;
  detail: string;
  resolution: string;
}

export interface QuotaDimension {
  key: string;
  label: string;
  projected: number;
  unit: string;
  freeLimit: number;
  proLimit: number;
}

export interface QuotaEstimate {
  freeMonthlyCostUsd: number;
  proMonthlyCostUsd: number;
  recommendedPlan: PlanTier;
  exceedsFree: boolean;
  dimensions: QuotaDimension[];
  rationale: string;
}

export interface ArchitecturePlanSynthesis {
  ddlSql: string;
  mutations: PlanMutationDraft[];
  conflicts: ConflictFinding[];
  quota: QuotaEstimate;
  visibleQuestionIds: string[];
}

export interface ScanFinding {
  code:
    | "CRITICAL_SERVICE_ROLE_EXPOSURE"
    | "CRITICAL_RLS_DISABLED"
    | "CRITICAL_PERMISSIVE_POLICY"
    | "PERF_UNINDEXED_RLS_COLUMN"
    | "DRIFT_DEPRECATED_AUTH_HELPERS"
    | "MISSING_TYPE_SAFETY";
  severity: "critical" | "warning";
  file: string;
  line: number;
  title: string;
  detail: string;
  snippet: string;
}

export interface ScanResult {
  filesScanned: number;
  usesSupabaseSdk: boolean;
  detectedSdks: string[];
  codeScanSignals: Record<string, number>;
  securityGaps: ScanFinding[];
  rawAstFindings: ScanFinding[];
}

export interface ExecutionStepLog {
  seq: number;
  attempt: number;
  level: "info" | "success" | "warn" | "error";
  message: string;
  detail?: Record<string, unknown>;
  createdAt: string;
}

export interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; details?: unknown };
}
