// One scan of one folder, and the check of the scanner's version. The decision that matters is here: what each way a
// run can end means for the findings already shown.
//
//  - finished, everything read (exit 0 or 1): the report replaces the earlier findings;
//  - finished, not everything read (exit 2, an error or an unreadable entry in the report): state "incomplete" with what
//    was not read and the way out; the findings of what was read replace the earlier ones when the report is readable,
//    and the earlier ones are kept when it is not;
//  - cancelled, timed out, crashed, output too large or unreadable: the earlier findings stay, and the state says the
//    scan failed. Nothing is cleared silently, and nothing reads as clean.

import { buildScanArgs, buildScanEnv, MIN_SCANNER_VERSION, VERSION_ARGS } from "./scanArgs";
import { runProcess, type RunOptions, type RunOutcome } from "./process";
import { parseReport, ReportParseError, type ParsedReport } from "./report";
import { planDiagnostics, wayOut, type Plan, type ScanState } from "./model";
import { plainText } from "./sanitize";
import { compareVersions, formatVersion, parseVersion, parseVersionOutput, type Version } from "./version";
import type { Platform } from "./paths";

export const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
export const HARD_LIMIT_MARGIN_SECONDS = 30;

export type Runner = (options: RunOptions) => Promise<RunOutcome>;

export interface FolderScanResult {
  state: ScanState;
  /** Present when the shown diagnostics of the folder are to be replaced by this plan; absent when the earlier ones stay. */
  plan?: Plan;
  /** Text for the scan log. */
  log: string[];
}

export interface ScanParams {
  executable: string;
  root: string;
  timeLimitSeconds: number;
  parentEnv: Readonly<Record<string, string | undefined>>;
  platform: Platform;
  signal?: AbortSignal;
  run?: Runner;
}

function summarise(stderr: string): string {
  return plainText(stderr.split(/\r?\n/).find((line) => line.trim() !== "") ?? "", 300);
}

export async function scanFolder(params: ScanParams): Promise<FolderScanResult> {
  const run = params.run ?? runProcess;
  const options: RunOptions = {
    executable: params.executable,
    args: buildScanArgs(params.timeLimitSeconds),
    cwd: params.root,
    env: buildScanEnv(params.parentEnv),
    timeoutMs: (params.timeLimitSeconds + HARD_LIMIT_MARGIN_SECONDS) * 1000,
    maxOutputBytes: MAX_OUTPUT_BYTES,
  };
  if (params.signal !== undefined) {
    options.signal = params.signal;
  }
  const outcome = await run(options);

  switch (outcome.kind) {
    case "cancelled":
      return { state: { kind: "failed", reason: "cancelled", detail: "The scan was cancelled." }, log: ["Scan cancelled."] };
    case "timeout":
      return {
        state: { kind: "failed", reason: "timeout", detail: `The scan did not finish in ${params.timeLimitSeconds + HARD_LIMIT_MARGIN_SECONDS} seconds and was stopped. Leave large folders out with exclude in .spellwarden/config.yml.` },
        log: ["Scan stopped: it ran past its time limit."],
      };
    case "output_too_large":
      return {
        state: { kind: "failed", reason: "too_large", detail: "The scanner's report was larger than the extension reads, so it was not used." },
        log: ["Scan stopped: the report was larger than 32 MiB."],
      };
    case "failed":
      return {
        state: { kind: "failed", reason: "crash", detail: `The scanner could not be run: ${plainText(outcome.reason, 200)}.` },
        log: [`Scan failed to start: ${plainText(outcome.reason, 200)}`],
      };
    case "exited":
      break;
  }

  let report: ParsedReport | undefined;
  let parseProblem = "";
  try {
    report = parseReport(outcome.stdout);
  } catch (error) {
    parseProblem = error instanceof ReportParseError ? error.message : "the report could not be read";
  }

  const stderrLine = summarise(outcome.stderr);
  const log: string[] = [];
  if (stderrLine !== "") {
    log.push(`The scanner said: ${stderrLine}`);
  }

  if (outcome.code === 2 || (report !== undefined && report.exitCode === 2)) {
    if (report === undefined) {
      const detail = `The scanner stopped before it finished${stderrLine !== "" ? `: ${stderrLine}` : ""} (${parseProblem}).`;
      log.push(`Incomplete: ${detail}`);
      return { state: { kind: "incomplete", unread: 0, findings: 0, detail, keptEarlier: true }, log };
    }
    return incomplete(params, report, log);
  }
  if (outcome.code !== 0 && outcome.code !== 1) {
    const detail = `The scanner ended with exit code ${outcome.code}${stderrLine !== "" ? `: ${stderrLine}` : ""}.`;
    log.push(detail);
    return { state: { kind: "failed", reason: "crash", detail }, log };
  }
  if (report === undefined) {
    const detail = `The scanner's report could not be used: ${parseProblem}.`;
    log.push(detail);
    return { state: { kind: "failed", reason: "unparseable", detail }, log };
  }
  if (report.errors.length > 0 || report.unreadEntries > 0) {
    // A report that names an error, or that this reader could not read in full, is never a clean result.
    return incomplete(params, report, log);
  }

  const plan = planDiagnostics(params.root, report, params.platform);
  for (const item of plan.withoutFile) {
    log.push(`${item.code} ${item.path}: ${item.message}`);
  }
  logNotices(report, log);
  if (report.findings.length === 0 && report.findingsOmitted === 0) {
    return { state: { kind: "clean", suppressed: report.suppressed }, plan, log };
  }
  return {
    state: { kind: "findings", count: report.findings.length, omitted: report.findingsOmitted, suppressed: report.suppressed },
    plan,
    log,
  };
}

function logNotices(report: ParsedReport, log: string[]): void {
  for (const notice of report.notices) {
    if (notice.code === "symlink_skipped") {
      log.push(`Linked folder not followed, so what it leads to was not judged: ${notice.path}`);
    }
  }
}

function incomplete(params: ScanParams, report: ParsedReport, log: string[]): FolderScanResult {
  const plan = planDiagnostics(params.root, report, params.platform);
  const parts: string[] = [];
  for (const error of report.errors) {
    log.push(`Not read: ${error.path === "" ? "(the scan)" : error.path}: ${error.message}`);
    parts.push(error.path !== "" ? `${error.path}: ${error.message}` : error.message);
  }
  for (const item of plan.withoutFile) {
    log.push(`${item.code} ${item.path}: ${item.message}`);
  }
  if (report.unreadEntries > 0) {
    const text = `${report.unreadEntries} entries of the report could not be read by the extension.`;
    log.push(text);
    parts.push(text);
  }
  const ways = [...new Set(report.errors.map((e) => e.code))];
  const shown = parts.slice(0, 3).join(" | ");
  const more = parts.length > 3 ? ` (and ${parts.length - 3} more, see the scan log)` : "";
  const way = ways.length > 0 ? ` Way out: ${wayOutFor(ways)}` : "";
  logNotices(report, log);
  return {
    state: {
      kind: "incomplete",
      unread: report.errors.length + report.unreadEntries,
      findings: report.findings.length,
      detail: `${shown}${more}${way}`.trim() || "The scanner did not read everything.",
      keptEarlier: false,
    },
    plan,
    log,
  };
}

function wayOutFor(codes: readonly string[]): string {
  return codes.slice(0, 2).map(wayOut).join(" ");
}

// ---- the version check ----

export type VersionCheck =
  | { ok: true; version: Version }
  | { ok: false; reason: "too_old" | "unreadable_version" | "failed"; detail: string };

export async function checkScannerVersion(
  executable: string,
  parentEnv: Readonly<Record<string, string | undefined>>,
  cwd: string,
  run: Runner = runProcess,
): Promise<VersionCheck> {
  const outcome = await run({
    executable,
    args: VERSION_ARGS,
    cwd,
    env: buildScanEnv(parentEnv),
    timeoutMs: 30_000,
    maxOutputBytes: 64 * 1024,
  });
  if (outcome.kind !== "exited" || outcome.code !== 0) {
    return { ok: false, reason: "failed", detail: "Running `spellwarden version` did not work." };
  }
  const version = parseVersionOutput(outcome.stdout);
  if (version === undefined) {
    return { ok: false, reason: "unreadable_version", detail: "The program found is not a Spellwarden scanner I can recognise: `spellwarden version` printed something else." };
  }
  const needed = parseVersion(MIN_SCANNER_VERSION);
  if (needed !== undefined && compareVersions(version, needed) < 0) {
    return { ok: false, reason: "too_old", detail: `The scanner found is ${formatVersion(version)}; this extension needs ${MIN_SCANNER_VERSION} or later.` };
  }
  return { ok: true, version };
}
