// From a report to what the editor shows, with no editor API: the planned diagnostics, the way out of each error, and
// the state of a folder with its wording. The glue in extension.ts only applies these.

import type { Finding, Problem, Severity } from "./report";
import { resolveInside, type Platform } from "./paths";
import { plainText } from "./sanitize";

/** 0 error, 1 warning, 2 information, as vscode.DiagnosticSeverity. */
export type PlannedSeverity = 0 | 1 | 2;

export interface PlannedDiagnostic {
  absPath: string;
  /** 1-based, or null for the whole file (shown on its first line). */
  line: number | null;
  severity: PlannedSeverity;
  message: string;
  code: string;
  link: string | null;
  kind: "finding" | "unread";
}

export interface Plan {
  diagnostics: PlannedDiagnostic[];
  /** Findings and errors whose path is not a file inside the folder: shown in the log and the status, never as a diagnostic. */
  withoutFile: Problem[];
}

export function severityOf(severity: Severity): PlannedSeverity {
  switch (severity) {
    case "critical":
    case "high":
      return 0;
    case "medium":
      return 1;
    case "low":
      return 2;
  }
}

/** One sentence, in the extension's own words, for what a person can do about content the scanner did not read. */
export function wayOut(code: string): string {
  switch (code) {
    case "time_limit":
      return "Raise spellwarden.timeLimitSeconds, or leave the large part out with exclude in .spellwarden/config.yml, then save again.";
    case "connected_required":
    case "connected_config":
    case "connected_no_credential":
    case "connected_unavailable":
    case "connected_auth":
      return "This repository asks for connected mode, which the extension never uses because nothing leaves your machine. Scan it in CI, or change the setting in .spellwarden/config.yml.";
    case "settings_invalid":
    case "baseline_invalid":
    case "lock_unreadable":
      return "Correct the file named here as the message says, then save again.";
    case "unsafe_path":
    case "case_collision":
      return "Remove or repair the link or the file names named here, or leave them out with exclude in .spellwarden/config.yml.";
    case "parser_unavailable":
    case "crash":
      return `Update the scanner with: pipx upgrade spellwarden`;
    case "too_large":
    case "package_too_large":
    case "unreadable":
    case "truncated":
    case "too_deep":
    case "not_utf8":
    case "not_json":
    case "not_an_object":
    case "duplicate_key":
    case "a2a_cards_limit":
    case "instructions_limit":
    case "framework_code_limit":
    case "dependencies_limit":
      return "Fix or shrink what is named here, or leave it out with exclude in .spellwarden/config.yml, then save again.";
    default:
      return "Read the message, then narrow the scan with exclude in .spellwarden/config.yml, or update the scanner with: pipx upgrade spellwarden";
  }
}

/** Put before the message of a finding that the last scan did not judge again. */
export const STALE_PREFIX = "(From an earlier scan.) ";

function findingMessage(finding: Finding): string {
  const lines = [finding.title];
  if (finding.member !== null) {
    lines.push(`In: ${finding.member}`);
  }
  if (finding.inTests) {
    lines.push("This file is in tests or fixtures.");
  }
  lines.push(finding.fix !== null ? `How to fix: ${finding.fix}` : "No fix text for this rule: see its page.");
  return lines.join("\n");
}

type MaybeStale<T> = T & { readonly stale?: boolean };

export function planDiagnostics(
  root: string,
  shown: { readonly findings: readonly MaybeStale<Finding>[]; readonly errors: readonly MaybeStale<Problem>[] },
  platform: Platform,
): Plan {
  const diagnostics: PlannedDiagnostic[] = [];
  const withoutFile: Problem[] = [];
  for (const finding of shown.findings) {
    const absPath = resolveInside(root, finding.path, platform);
    if (absPath === undefined) {
      if (finding.stale !== true) {
        withoutFile.push({ code: finding.ruleId, path: plainText(finding.path, 200), message: finding.title });
      }
      continue;
    }
    diagnostics.push({
      absPath,
      line: finding.line,
      severity: severityOf(finding.severity),
      message: `${finding.stale === true ? STALE_PREFIX : ""}${findingMessage(finding)}`,
      code: finding.ruleId,
      link: finding.ruleUrl,
      kind: "finding",
    });
  }
  for (const error of shown.errors) {
    // An error about an agent card names the card, not the file.
    const absPath = resolveInside(root, error.path.replace(/^a2a-card:/, ""), platform);
    if (absPath === undefined) {
      if (error.stale !== true) {
        withoutFile.push(error);
      }
      continue;
    }
    diagnostics.push({
      absPath,
      line: null,
      severity: 1,
      message: `${error.stale === true ? STALE_PREFIX : ""}Not read completely, so this scan is incomplete.\n${error.message}\nWay out: ${wayOut(error.code)}`,
      code: error.code,
      link: null,
      kind: "unread",
    });
  }
  return { diagnostics, withoutFile };
}

// ---- the state of a folder ----

export type FailureReason = "cancelled" | "timeout" | "crash" | "unparseable" | "too_large";

export type ScanState =
  | { kind: "idle" }
  | { kind: "scanning" }
  | { kind: "off" }
  | { kind: "missing"; reason: "not_found" | "bad_setting" | "too_old" | "unreadable_version"; detail: string }
  | { kind: "clean"; suppressed: number; leftOut: string[]; ownSettings: boolean }
  | { kind: "findings"; count: number; omitted: number; suppressed: number; leftOut: string[]; ownSettings: boolean }
  /** `kept`: earlier findings that stay because the scan did not judge their content. */
  | { kind: "incomplete"; unread: number; findings: number; detail: string; kept: number }
  | { kind: "failed"; reason: FailureReason; detail: string };

export type Level = "ok" | "busy" | "warn" | "error" | "off";

export interface Description {
  text: string;
  detail: string;
  level: Level;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function leftOutText(leftOut: readonly string[]): string {
  if (leftOut.length === 0) {
    return "";
  }
  const shown = leftOut.slice(0, 4).join("; ");
  return ` Left out: ${shown}${leftOut.length > 4 ? `; and ${leftOut.length - 4} more (see the scan log)` : ""}.`;
}

/** The extension never says that everything was read: the scanner chooses what it reads, and this says by what. */
function scopeText(ownSettings: boolean): string {
  return ` The scanner's own rules decide what it reads: git-ignored files, submodules, node_modules and the folder's scanner settings can leave parts out. The section "What a scan can leave out" of this extension's README lists them.${ownSettings ? " This folder has its own scanner settings (.spellwarden/config.yml), which can leave parts out." : ""}`;
}

export function describeState(state: ScanState): Description {
  switch (state.kind) {
    case "idle":
      return { text: "ready", detail: "No scan yet. Save agent content, or run Spellwarden: Scan the workspace.", level: "off" };
    case "off":
      return { text: "off", detail: "Scanning on save is switched off in the settings. Run Spellwarden: Scan the workspace to scan once.", level: "off" };
    case "scanning":
      return { text: "scanning", detail: "A scan is running.", level: "busy" };
    case "missing":
      return {
        text: "scanner missing",
        detail:
          state.reason === "too_old"
            ? `${state.detail}\nNothing was scanned. Update with: pipx upgrade spellwarden`
            : state.reason === "bad_setting"
              ? `${state.detail}\nNothing was scanned.`
              : `${state.detail}\nNothing was scanned. Install with: pipx install spellwarden`,
        level: "error",
      };
    case "clean":
      return {
        text: state.leftOut.length > 0 ? "no open findings, parts left out" : state.ownSettings ? "no open findings, own scanner settings" : "no open findings",
        detail: `No finding is open in what the scanner read.${leftOutText(state.leftOut)}${state.suppressed > 0 ? ` ${plural(state.suppressed, "finding is", "findings are")} accepted by a baseline or a reviewed line.` : ""}${scopeText(state.ownSettings)}`,
        // The folder's own settings can leave anything out, and they come with the folder: never shown as plainly good.
        level: state.leftOut.length > 0 || state.ownSettings ? "warn" : "ok",
      };
    case "findings":
      return {
        text: plural(state.count + state.omitted, "finding", "findings"),
        detail: `${plural(state.count + state.omitted, "open finding", "open findings")} in what the scanner read${state.omitted > 0 ? `, ${state.omitted} not shown` : ""}. Open the Problems panel.${leftOutText(state.leftOut)}${scopeText(state.ownSettings)}`,
        level: "warn",
      };
    case "incomplete":
      return {
        text: "incomplete",
        detail: `Not everything was read, so this is not a clean result. ${state.detail}${state.findings > 0 ? ` ${plural(state.findings, "finding", "findings")} found in what was read.` : ""}${state.kept > 0 ? ` ${plural(state.kept, "earlier finding is", "earlier findings are")} kept for what was not judged, marked as from an earlier scan.` : ""}`,
        level: "error",
      };
    case "failed":
      return {
        text: "scan failed",
        detail: `${state.detail} Earlier findings are kept, marked as from an earlier scan, and may be out of date.`,
        level: "error",
      };
  }
}

/** One line for the status bar over several folders: the worst state first, counts added. */
export function describeAll(entries: readonly { name: string; state: ScanState }[]): Description {
  if (entries.length === 0) {
    return { text: "ready", detail: "No folder is open.", level: "off" };
  }
  const priority = (state: ScanState): number => {
    switch (state.kind) {
      case "missing":
        return 7;
      case "failed":
        return 6;
      case "incomplete":
        return 5;
      case "findings":
        return 4;
      case "scanning":
        return 3;
      case "clean":
        return 2;
      case "idle":
        return 1;
      case "off":
        return 0;
    }
  };
  const worst = entries.reduce((a, b) => (priority(b.state) > priority(a.state) ? b : a));
  const base = describeState(worst.state);
  const details = entries.map((e) => `${plainText(e.name, 80)}: ${describeState(e.state).text}`);
  const inIncomplete = worst.state.kind === "incomplete" ? worst.state.findings + worst.state.kept : 0;
  const text = inIncomplete > 0 ? `incomplete, ${plural(inIncomplete, "finding", "findings")}` : base.text;
  if (entries.length > 1) {
    return { text, detail: `${base.detail}\n\n${details.join("\n")}`, level: base.level };
  }
  return { text, detail: base.detail, level: base.level };
}
