import ts from "typescript";

import type { ScanFinding, ScanResult } from "./types";

const CODE_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
const SQL_EXTENSIONS = /\.sql$/i;

const SDK_MARKERS: Array<{ sdk: string; pattern: RegExp }> = [
  { sdk: "@supabase/supabase-js", pattern: /from ["']@supabase\/supabase-js["']/ },
  { sdk: "@supabase/ssr", pattern: /from ["']@supabase\/ssr["']/ },
  { sdk: "@supabase/auth-helpers-nextjs", pattern: /from ["']@supabase\/auth-helpers-nextjs["']/ },
  { sdk: "@supabase/auth-helpers-react", pattern: /from ["']@supabase\/auth-helpers-react["']/ },
  { sdk: "supabase-kt", pattern: /io\.github\.jan-tennert\.supabase|supabase-kt/ },
  { sdk: "functions-js", pattern: /supabase\.functions\.invoke/ }
];

function finding(
  code: ScanFinding["code"],
  severity: ScanFinding["severity"],
  file: string,
  line: number,
  title: string,
  detail: string,
  snippet: string
): ScanFinding {
  return { code, severity, file, line, title, detail, snippet: snippet.slice(0, 400) };
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
}

function textOf(sourceFile: ts.SourceFile, node: ts.Node): string {
  return sourceFile.text.slice(node.getStart(), node.getEnd());
}

function scanTsFile(path: string, content: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const sourceFile = ts.createSourceFile(path, content, ts.ScriptTarget.ES2022, true, path.endsWith(".tsx") || path.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

  const visit = (node: ts.Node): void => {
    // 1. Leaked service-role key references in client code
    const identifiers = ["SUPABASE_SERVICE_ROLE_KEY", "SERVICE_ROLE_KEY", "service_role_key"];
    if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isIdentifier(node)) &&
      identifiers.some((id) => textOf(sourceFile, node).includes(id))
    ) {
      const isInEnvDeclaration = textOf(sourceFile, node).includes("interface") || path.includes("env.d.ts") || path.includes(".d.ts");
      if (!isInEnvDeclaration) {
        findings.push(
          finding(
            "CRITICAL_SERVICE_ROLE_EXPOSURE",
            "critical",
            path,
            lineOf(sourceFile, node),
            "Service-role key referenced in app code",
            "The service_role key bypasses RLS entirely. It must never appear in client bundles or shared server code that ships to the edge.",
            textOf(sourceFile, node)
          )
        );
      }
    }

    // 2. Deprecated auth-helpers imports
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /@supabase\/auth-helpers-(nextjs|react)/.test(node.moduleSpecifier.text)) {
      findings.push(
        finding(
          "DRIFT_DEPRECATED_AUTH_HELPERS",
          "warning",
          path,
          lineOf(sourceFile, node),
          `Deprecated package: ${node.moduleSpecifier.text}`,
          "@supabase/auth-helpers-* packages are deprecated and frozen. Migrate to @supabase/ssr for cookie-based sessions.",
          textOf(sourceFile, node)
        )
      );
    }

    // 3. Untyped createClient calls
    if (ts.isCallExpression(node) && node.expression.getText(sourceFile) === "createClient") {
      const hasTypeArgs = node.typeArguments !== undefined && node.typeArguments.length > 0;
      const firstArgIsString = node.arguments.length > 0 && ts.isStringLiteral(node.arguments[0]);
      if (!hasTypeArgs && firstArgIsString) {
        findings.push(
          finding(
            "MISSING_TYPE_SAFETY",
            "warning",
            path,
            lineOf(sourceFile, node),
            "createClient without Database generics",
            "An untyped Supabase client loses compile-time safety on .from() calls. Generate database.types.ts and pass it: createClient<Database>(url, key).",
            textOf(sourceFile, node)
          )
        );
      }
    }

    // 4. createClient called with a service-role-ish second argument (heuristic: env var named with SERVICE_ROLE)
    if (ts.isCallExpression(node) && node.expression.getText(sourceFile) === "createClient" && node.arguments.length >= 2) {
      const keyArg = node.arguments[1].getText(sourceFile);
      if (/SERVICE_ROLE/i.test(keyArg)) {
        findings.push(
          finding(
            "CRITICAL_SERVICE_ROLE_EXPOSURE",
            "critical",
            path,
            lineOf(sourceFile, node),
            "createClient initialized with the service-role key",
            "A client constructed with the service-role key ignores every RLS policy. Restrict it to isolated server-only modules.",
            textOf(sourceFile, node)
          )
        );
      }
    }

    node.forEachChild(visit);
  };

  sourceFile.forEachChild(visit);
  return findings;
}

interface SqlTable {
  name: string;
  hasRls: boolean;
  file: string;
  line: number;
}

interface SqlPolicy {
  table: string;
  name: string;
  columns: string[];
  permissive: boolean;
  file: string;
  line: number;
}

const RLS_COLUMN_HINTS = ["user_id", "org_id", "organization_id", "owner_id", "account_id", "workspace_id"];

function scanSqlFile(path: string, content: string): { tables: SqlTable[]; policies: SqlPolicy[]; indexes: string[]; findings: ScanFinding[] } {
  const findings: ScanFinding[] = [];
  const tables: SqlTable[] = [];
  const policies: SqlPolicy[] = [];
  const indexes: string[] = [];

  const statements = content
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  let offset = 0;
  for (const stmt of statements) {
    const startLine = content.slice(0, content.indexOf(stmt)).split("\n").length;
    const upper = stmt.toUpperCase();

    const createTable = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?["`]?(\w+)["`]?\s*\(/i.exec(stmt);
    if (createTable) {
      tables.push({ name: createTable[1], hasRls: false, file: path, line: startLine });
    }

    if (/alter\s+table\s+(?:public\.)?["`]?(\w+)["`]?\s+enable\s+row\s+level\s+security/i.test(stmt)) {
      const t = /alter\s+table\s+(?:public\.)?["`]?(\w+)["`]?\s+enable\s+row\s+level\s+security/i.exec(stmt)![1];
      const existing = tables.find((x) => x.name === t);
      if (existing) existing.hasRls = true;
      else tables.push({ name: t, hasRls: true, file: path, line: startLine });
    }

    const createPolicy = /create\s+policy\s+["`]?([\w_]+)["`]?\s+on\s+(?:public\.)?["`]?(\w+)["`]?/i.exec(stmt);
    if (createPolicy) {
      const body = stmt;
      const permissive = /using\s*\(\s*true\s*\)/i.test(body) || /with\s+check\s*\(\s*true\s*\)/i.test(body);
      const columns = RLS_COLUMN_HINTS.filter((c) => new RegExp(`\\b${c}\\b`, "i").test(body));
      policies.push({
        table: createPolicy[2],
        name: createPolicy[1],
        columns,
        permissive,
        file: path,
        line: startLine
      });
      if (permissive) {
        findings.push(
          finding(
            "CRITICAL_PERMISSIVE_POLICY",
            "critical",
            path,
            startLine,
            `Permissive policy "${createPolicy[1]}" on ${createPolicy[2]}`,
            "USING (true) / WITH CHECK (true) grants the operation to every role, making RLS decorative. Scope policies to auth.uid() or membership predicates.",
            stmt
          )
        );
      }
    }

    const createIndex = /create\s+index\s+(?:if\s+not\s+exists\s+)?["`]?(\w+)["`]?\s+on\s+(?:public\.)?["`]?(\w+)["`]?\s*\(([^)]+)\)/i.exec(stmt);
    if (createIndex) {
      indexes.push(createIndex[2].toLowerCase());
      indexColumns.set(createIndex[2].toLowerCase(), createIndex[3].split(",").map((c) => c.trim().toLowerCase().split(/\s+/)[0]));
    }

    offset += stmt.length;
  }

  return { tables, policies, indexes, findings };
}

const indexColumns = new Map<string, string[]>();

export function scanRepository(files: Array<{ path: string; content: string }>): ScanResult {
  indexColumns.clear();
  const findings: ScanFinding[] = [];
  const detectedSdks = new Set<string>();
  let usesSupabaseSdk = false;
  let filesScanned = 0;

  const tables: SqlTable[] = [];
  const policies: SqlPolicy[] = [];

  for (const file of files) {
    if (file.path.includes("node_modules/")) continue;
    if (CODE_EXTENSIONS.test(file.path)) {
      filesScanned += 1;
      for (const marker of SDK_MARKERS) {
        if (marker.pattern.test(file.content)) detectedSdks.add(marker.sdk);
      }
      findings.push(...scanTsFile(file.path, file.content));
    } else if (SQL_EXTENSIONS.test(file.path)) {
      filesScanned += 1;
      const result = scanSqlFile(file.path, file.content);
      tables.push(...result.tables);
      policies.push(...result.policies);
      findings.push(...result.findings);
    }
  }

  usesSupabaseSdk = detectedSdks.size > 0;

  for (const table of tables) {
    if (!table.hasRls) {
      findings.push(
        finding(
          "CRITICAL_RLS_DISABLED",
          "critical",
          table.file,
          table.line,
          `Table "${table.name}" has no ENABLE ROW LEVEL SECURITY`,
          "Without RLS, every row in \"" + table.name + "\" is readable and writable by any client holding the anon key. Enable RLS and add scoped policies.",
          `create table ${table.name} (...)`
        )
      );
    }
  }

  for (const policy of policies) {
    for (const col of policy.columns) {
      const tableKey = policy.table.toLowerCase();
      const indexed = (indexColumns.get(tableKey) ?? []).includes(col);
      if (!indexed) {
        findings.push(
          finding(
            "PERF_UNINDEXED_RLS_COLUMN",
            "warning",
            policy.file,
            policy.line,
            `Policy column "${col}" on ${policy.table} is not indexed`,
            `RLS evaluates the policy predicate per row; an unindexed ${col} column turns every query into a sequential scan. Add: create index on ${policy.table} (${col});`,
            `create policy "${policy.name}" on ${policy.table} ...`
          )
        );
      }
    }
  }

  const codeScanSignals: Record<string, number> = {};
  for (const f of findings) {
    codeScanSignals[f.code] = (codeScanSignals[f.code] ?? 0) + 1;
  }

  const securityGaps = findings.filter((f) => f.severity === "critical" || f.code === "PERF_UNINDEXED_RLS_COLUMN" || f.code === "DRIFT_DEPRECATED_AUTH_HELPERS" || f.code === "MISSING_TYPE_SAFETY");
  const rawAstFindings = findings;

  return { filesScanned, usesSupabaseSdk, detectedSdks: Array.from(detectedSdks), codeScanSignals, securityGaps, rawAstFindings };
}
