// The scanner's JSON report (schemas/report.schema.json of the scanner, schema 1), read as untrusted data: bounded in
// size and in count, every field checked, every string cleaned. An entry that cannot be read is counted, never dropped
// silently: the caller turns a count above zero into an "incomplete" state.

import { plainText } from "./sanitize";

export const LIMITS = {
  maxReportChars: 32 * 1024 * 1024,
  maxFindings: 5000,
  maxProblems: 200,
  maxPath: 1024,
  maxTitle: 300,
  maxFix: 400,
  maxMessage: 600,
  maxLine: 10_000_000,
} as const;

export type Severity = "critical" | "high" | "medium" | "low";

export interface Finding {
  ruleId: string;
  severity: Severity;
  title: string;
  path: string;
  line: number | null;
  member: string | null;
  fix: string | null;
  ruleUrl: string | null;
  inTests: boolean;
}

export interface Problem {
  code: string;
  path: string;
  message: string;
}

export interface ParsedReport {
  exitCode: 0 | 1 | 2 | 3;
  findings: Finding[];
  /** Findings accepted by a baseline or a reviewed line: judged, not shown as diagnostics. */
  suppressed: number;
  /** Findings past maxFindings: not shown, counted. */
  findingsOmitted: number;
  /** Entries of the report this reader could not read. Above zero, the scan cannot be called complete. */
  unreadEntries: number;
  errors: Problem[];
  notices: Problem[];
}

export class ReportParseError extends Error {}

const SEVERITIES: ReadonlySet<string> = new Set(["critical", "high", "medium", "low"]);
const RULE_ID = /^SW-(SKL|MCP|CFG|REG|A2A|DEP|ORG)-[0-9]{3}$/;
const CODE = /^[a-z][a-z0-9_]{0,63}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The address of a rule's page, from the report. Only a page of spellwarden.ai over https is kept. */
export function safeRuleUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 300) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "spellwarden.ai" || url.username !== "" || url.password !== "" || url.port !== "") {
    return null;
  }
  if (!url.pathname.startsWith("/docs/")) {
    return null;
  }
  return url.toString();
}

function readFinding(raw: unknown): Finding | "suppressed" | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const ruleId = raw["rule_id"];
  const severity = raw["severity"];
  const location = raw["location"];
  if (typeof ruleId !== "string" || !RULE_ID.test(ruleId) || typeof severity !== "string" || !SEVERITIES.has(severity)) {
    return undefined;
  }
  if (!isRecord(location) || typeof location["path"] !== "string" || location["path"].length > LIMITS.maxPath) {
    return undefined;
  }
  if (raw["suppressed"] === true) {
    return "suppressed";
  }
  const lineRaw = location["line"];
  let line: number | null = null;
  if (lineRaw !== null && lineRaw !== undefined) {
    if (typeof lineRaw !== "number" || !Number.isInteger(lineRaw) || lineRaw < 1 || lineRaw > LIMITS.maxLine) {
      return undefined;
    }
    line = lineRaw;
  }
  const fixRaw = raw["fix"];
  const fix = typeof fixRaw === "string" ? plainText(fixRaw, LIMITS.maxFix) : "";
  const member = typeof location["member"] === "string" ? plainText(location["member"], 200) : "";
  return {
    ruleId,
    severity: severity as Severity,
    title: plainText(raw["title"], LIMITS.maxTitle) || ruleId,
    path: location["path"],
    line,
    member: member || null,
    fix: fix || null,
    ruleUrl: safeRuleUrl(raw["rule_url"]),
    inTests: raw["in_tests"] === true,
  };
}

function readProblems(raw: unknown, into: Problem[], counters: { unread: number }): void {
  if (raw === undefined) {
    return;
  }
  if (!Array.isArray(raw)) {
    counters.unread += 1;
    return;
  }
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry["code"] !== "string" || !CODE.test(entry["code"])) {
      counters.unread += 1;
      continue;
    }
    if (into.length >= LIMITS.maxProblems) {
      counters.unread += 1;
      continue;
    }
    const path = typeof entry["path"] === "string" && entry["path"].length <= LIMITS.maxPath ? entry["path"] : "";
    into.push({ code: entry["code"], path, message: plainText(entry["message"], LIMITS.maxMessage) });
  }
}

export function parseReport(text: string): ParsedReport {
  if (text.length > LIMITS.maxReportChars) {
    throw new ReportParseError("the report is larger than the extension reads");
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ReportParseError("the scanner's output is not JSON");
  }
  if (!isRecord(data) || data["schema"] !== 1) {
    throw new ReportParseError("the scanner's report has a schema this extension does not read");
  }
  const exit = data["exit_code"];
  if (exit !== 0 && exit !== 1 && exit !== 2 && exit !== 3) {
    throw new ReportParseError("the scanner's report has no exit code");
  }
  if (!Array.isArray(data["findings"])) {
    throw new ReportParseError("the scanner's report has no list of findings");
  }
  const counters = { unread: 0 };
  const findings: Finding[] = [];
  let suppressed = 0;
  let omitted = 0;
  for (const raw of data["findings"]) {
    const read = readFinding(raw);
    if (read === undefined) {
      counters.unread += 1;
    } else if (read === "suppressed") {
      suppressed += 1;
    } else if (findings.length >= LIMITS.maxFindings) {
      omitted += 1;
    } else {
      findings.push(read);
    }
  }
  const errors: Problem[] = [];
  const notices: Problem[] = [];
  readProblems(data["errors"], errors, counters);
  readProblems(data["notices"], notices, counters);
  return {
    exitCode: exit,
    findings,
    suppressed,
    findingsOmitted: omitted,
    unreadEntries: counters.unread,
    errors,
    notices,
  };
}
