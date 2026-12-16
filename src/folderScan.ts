// One scan of one folder, and the check of the scanner's version. The decision that matters is here: what each way a
// run can end means for the findings already shown.
//
//  - a report without errors (exit 0 or 1): it replaces the earlier findings;
//  - a report with errors, or with entries this extension cannot read (exit 2): state "incomplete" with what was not read
//    and the way out; its findings are shown, and the earlier ones stay for what it did not judge (earlier.ts);
//  - no readable report, timed out, crashed, output too large: every earlier finding stays, and the state says why.
//
// What stays is marked as from an earlier scan. Nothing is cleared silently, and nothing reads as clean.

import { buildScanArgs, buildScanEnv, MIN_SCANNER_VERSION, VERSION_ARGS } from "./scanArgs";
import { runProcess, type RunOptions, type RunOutcome } from "./process";
import { parseReport, ReportParseError, type ParsedReport } from "./report";
import { allStale, fromReport, keptFindings, NOTHING_SHOWN, type Shown, type ShownFinding } from "./earlier";
import { planDiagnostics, wayOut, type Plan, type ScanState } from "./model";
import { classifyNotice, describeLeftOut } from "./notices";
import { resolveInside, type Platform } from "./paths";
import { plainText } from "./sanitize";
import { compareVersions, formatVersion, parseVersion, parseVersionOutput, type Version } from "./version";

export const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
export const HARD_LIMIT_MARGIN_SECONDS = 30;

export type Runner = (options: RunOptions) => Promise<RunOutcome>;

export interface FolderScanResult {
  state: ScanState;
  /** What the folder shows from now on, the earlier findings that stay included; absent only for a cancelled scan. */
  next?: { shown: Shown; plan: Plan };
  /** Text for the scan log. */
  log: string[];
}

export interface ScanParams {
  executable: string;
  root: string;
  /**
   * The directory the scanner is started in: one that a workspace cannot write and that is not the shared temp root. The
   * scanner is never started in the folder it scans, so a program of the workspace cannot be found as "the current
   * directory's" (Windows searches there first).
   */
  neutralCwd: string;
  /** What the folder shows now. */
  earlier?: Shown;
  /** Whether a path is still there: a finding on a file that is gone does not stay. */
  exists?: (absPath: string) => Promise<boolean>;
  /** Whether the folder has a `.spellwarden/config.yml`. Its text is never read here: the scanner reads it and applies it. */
  hasOwnSettings?: () => Promise<boolean>;
  timeLimitSeconds: number;
  parentEnv: Readonly<Record<string, string | undefined>>;
  platform: Platform;
  signal?: AbortSignal;
  run?: Runner;
}

function summarise(stderr: string): string {
  return plainText(stderr.split(/\r?\n/).find((line) => line.trim() !== "") ?? "", 300);
}

/** The shown findings whose file is still there. */
async function stillThere(findings: readonly ShownFinding[], params: ScanParams): Promise<ShownFinding[]> {
  const exists = params.exists;
  if (exists === undefined) {
    return [...findings];
  }
  const answers = new Map<string, boolean>();
  for (const { path } of findings) {
    if (!answers.has(path)) {
      const absolute = resolveInside(params.root, path, params.platform);
      answers.set(path, absolute === undefined || (await exists(absolute)));
    }
  }
  return findings.filter((f) => answers.get(f.path) === true);
}

/** After a run without a report: all that is shown stays, marked as from an earlier scan. */
export async function keepAll(params: ScanParams): Promise<{ shown: Shown; plan: Plan }> {
  const stale = allStale(params.earlier ?? NOTHING_SHOWN);
  const shown: Shown = { findings: await stillThere(stale.findings, params), errors: stale.errors };
  return { shown, plan: planDiagnostics(params.root, shown, params.platform) };
}

export async function scanFolder(params: ScanParams): Promise<FolderScanResult> {
  const run = params.run ?? runProcess;
  const options: RunOptions = {
    executable: params.executable,
    args: buildScanArgs(params.root, params.timeLimitSeconds),
    cwd: params.neutralCwd,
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
        next: await keepAll(params),
        log: ["Scan stopped: it ran past its time limit."],
      };
    case "output_too_large":
      return {
        state: { kind: "failed", reason: "too_large", detail: "The scanner's report was larger than the extension reads, so it was not used." },
        next: await keepAll(params),
        log: ["Scan stopped: the report was larger than 32 MiB."],
      };
    case "failed":
      return {
        state: { kind: "failed", reason: "crash", detail: `The scanner could not be run: ${plainText(outcome.reason, 200)}.` },
        next: await keepAll(params),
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

  const exitTwo = outcome.code === 2 || (report !== undefined && report.exitCode === 2);
  if (exitTwo && report === undefined) {
    const detail = `The scanner stopped before it finished${stderrLine !== "" ? `: ${stderrLine}` : ""} (${parseProblem}).`;
    log.push(`Incomplete: ${detail}`);
    const next = await keepAll(params);
    return { state: { kind: "incomplete", unread: 0, findings: 0, detail, kept: next.shown.findings.length }, next, log };
  }
  if (!exitTwo && outcome.code !== 0 && outcome.code !== 1) {
    const detail = `The scanner ended with exit code ${outcome.code}${stderrLine !== "" ? `: ${stderrLine}` : ""}.`;
    log.push(detail);
    return { state: { kind: "failed", reason: "crash", detail }, next: await keepAll(params), log };
  }
  if (report === undefined) {
    const detail = `The scanner's report could not be used: ${parseProblem}.`;
    log.push(detail);
    return { state: { kind: "failed", reason: "unparseable", detail }, next: await keepAll(params), log };
  }

  const current = fromReport(report);
  const kept = await stillThere(keptFindings(params.earlier ?? NOTHING_SHOWN, report, exitTwo), params);
  const shown: Shown = { findings: [...current.findings, ...kept], errors: current.errors };
  const plan = planDiagnostics(params.root, shown, params.platform);
  const next = { shown, plan };
  for (const item of plan.withoutFile) {
    log.push(`${item.code} ${item.path}: ${item.message}`);
  }

  // What the scan left out, by its notices (decided code by code in notices.ts).
  const leftOut: string[] = [];
  const skipped: string[] = [];
  for (const notice of report.notices) {
    const effect = classifyNotice(notice.code);
    if (effect === "incomplete") {
      skipped.push(`${notice.path !== "" ? `${plainText(notice.path, 200)}: ` : ""}${notice.message}`);
    } else if (effect === "left_out") {
      leftOut.push(describeLeftOut(notice));
    }
  }
  for (const line of leftOut) {
    log.push(`Left out: ${line}`);
  }

  if (exitTwo || report.errors.length > 0 || report.unreadEntries > 0 || skipped.length > 0) {
    // A report that names an error, skipped content, or that this reader could not read in full is never clean.
    return { state: incomplete(report, kept.length, log, skipped, leftOut), next, log };
  }
  const ownSettings = params.hasOwnSettings !== undefined && (await params.hasOwnSettings());
  if (report.findings.length === 0 && report.findingsOmitted === 0) {
    return { state: { kind: "clean", suppressed: report.suppressed, leftOut, ownSettings }, next, log };
  }
  return {
    state: { kind: "findings", count: report.findings.length, omitted: report.findingsOmitted, suppressed: report.suppressed, leftOut, ownSettings },
    next,
    log,
  };
}

function incomplete(report: ParsedReport, kept: number, log: string[], skipped: string[], leftOut: string[]): ScanState {
  const parts: string[] = [];
  for (const error of report.errors) {
    log.push(`Not read: ${error.path === "" ? "(the scan)" : error.path}: ${error.message}`);
    parts.push(error.path !== "" ? `${error.path}: ${error.message}` : error.message);
  }
  for (const line of skipped) {
    log.push(`Skipped: ${line}`);
    parts.push(line);
  }
  if (report.unreadEntries > 0) {
    const text = `${report.unreadEntries} entries of the report could not be read by the extension.`;
    log.push(text);
    parts.push(text);
  }
  const ways = [...new Set(report.errors.map((e) => e.code))];
  const shown = parts.slice(0, 3).join(" | ");
  const more = parts.length > 3 ? ` (and ${parts.length - 3} more, see the scan log)` : "";
  const way = ways.length > 0 ? ` Way out: ${wayOutFor(ways)}` : skipped.length > 0 ? " Way out: leave the file out with exclude in .spellwarden/config.yml, or rename it." : "";
  const left = leftOut.length > 0 ? ` Also left out: ${leftOut.slice(0, 2).join("; ")}.` : "";
  return {
    kind: "incomplete",
    unread: report.errors.length + report.unreadEntries + skipped.length,
    findings: report.findings.length,
    detail: `${shown}${more}${way}${left}`.trim() || "The scanner did not read everything.",
    kept,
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
  neutralCwd: string,
  run: Runner = runProcess,
): Promise<VersionCheck> {
  const outcome = await run({
    executable,
    args: VERSION_ARGS,
    cwd: neutralCwd,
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
