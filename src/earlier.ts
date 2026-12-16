// Which earlier findings stay when a scan ends with errors. A report with errors still shows the findings it holds; a
// finding from before it stays, marked as from an earlier scan, only for content the report says was not judged. What the
// scan judged again and no longer reports goes.
//
// Which error stops what, read from the scanner 1.36.0 (src/spellwarden_cli):
//  - one error and nothing judged: main.py:219 `_error_report` (the settings did not load, the path is no folder, a crash)
//    and run.py:110 `_stopped` (connected mode): the report lists no items;
//  - baseline_invalid: run.py:648-649 records the error and returns every finding, accepted by nothing: all was judged;
//  - time_limit: run.py:408 (a skill) and run.py:451 (an instruction file): that package alone was not judged, and each one
//    after it is named by an error of its own; framework_code.py:154 and 172: that source file and those after it in path order;
//  - parser_unavailable: run.py:412 (a skill) and run.py:455 (an instruction file): that package was not judged;
//  - unreadable: run.py:390, 396 and 402 name a file of the skill, and the whole skill was not judged; run.py:433, 439 and 445
//    the same for an instruction file. A skill with a member that discovery could not read is dropped before it (discover.py
//    `_skills`), while a member over 10 MiB is left out and the rest of the skill is judged (discover.py `_oversize_files`).
//    What tells these apart is the report's `lint` list, which names every skill that was judged and no other
//    (run.py:212 `skill_lint(found, refused)`);
//  - a limit on a number of files (instructions_limit, a2a_cards_limit, framework_code_limit) names no file.

import { findingKey, LIMITS, type Finding, type ParsedReport, type Problem } from "./report";
import { isFrameworkManifestPath, isFrameworkSourcePath } from "./agentFiles";

/** What a finding stands on: each kind is judged, and left unjudged, in its own way. */
export type ItemKind = "skill" | "instructions" | "card" | "code" | "document";

export interface ShownFinding extends Finding {
  kind: ItemKind;
  /** From a scan before the last one: the last one did not judge its content. */
  stale: boolean;
}

export interface ShownProblem extends Problem {
  stale: boolean;
}

/** What the editor shows for one folder. */
export interface Shown {
  findings: readonly ShownFinding[];
  errors: readonly ShownProblem[];
}

export const NOTHING_SHOWN: Shown = { findings: [], errors: [] };

const CARD_PREFIX = "a2a-card:";

function kindOf(finding: Finding, report: ParsedReport): ItemKind {
  if (finding.item.startsWith(CARD_PREFIX) || finding.ruleId.startsWith("SW-A2A-")) {
    return "card";
  }
  if (report.items.instructions.has(finding.item)) {
    return "instructions";
  }
  if (report.items.skills.has(finding.item)) {
    return "skill";
  }
  if (finding.ruleId.startsWith("SW-SKL-")) {
    return finding.item === finding.path ? "instructions" : "skill";
  }
  return isFrameworkSourcePath(finding.path) ? "code" : "document";
}

export function fromReport(report: ParsedReport): Shown {
  return {
    findings: report.findings.map((f) => ({ ...f, kind: kindOf(f, report), stale: false })),
    errors: report.errors.map((e) => ({ ...e, stale: false })),
  };
}

/** Everything that is shown, marked as from an earlier scan: the scan that followed gave no report. */
export function allStale(shown: Shown): Shown {
  return { findings: shown.findings.map((f) => ({ ...f, stale: true })), errors: shown.errors.map((e) => ({ ...e, stale: true })) };
}

/** Errors that end a scan before anything is judged. They say so only in a report that lists no item (a key set of the
 * settings that cannot be read is `settings_invalid` too, and stops nothing: agents.py:89). */
const STOPS: ReadonlySet<string> = new Set(["settings_invalid", "path_not_directory", "invalid_input", "staged_unavailable", "crash"]);

/** Errors that name no file, for the one kind of content they are about. Any other error without a path may be about all. */
const KIND_OF_LIMIT: Readonly<Record<string, ItemKind>> = {
  instructions_limit: "instructions",
  a2a_cards_limit: "card",
  signature_check_unavailable: "card",
  framework_code_limit: "code",
};

const PLUGIN_MANIFEST = /(?:^|\/)\.claude-plugin\/(?:marketplace|plugin)\.json$/;

function under(path: string, folder: string): boolean {
  return folder === "" || folder === "." || path.startsWith(`${folder}/`);
}

/** The scanner's own order of paths (code points), which says what came after a file that a limit stopped at. */
function notBefore(path: string, other: string): boolean {
  return Buffer.compare(Buffer.from(path, "utf8"), Buffer.from(other, "utf8")) >= 0;
}

function wasJudged(finding: ShownFinding, report: ParsedReport): boolean {
  switch (finding.kind) {
    case "skill":
      return report.items.judgedSkills.has(finding.item);
    case "instructions":
      return report.items.instructions.has(finding.item);
    case "card":
      return report.items.cards.has(finding.path);
    case "code":
      return report.items.codeFiles.has(finding.path);
    case "document":
      return report.items.documents.has(finding.path);
  }
}

function leavesUnjudged(error: Problem, finding: ShownFinding, judged: boolean): boolean {
  const path = error.path.startsWith(CARD_PREFIX) ? error.path.slice(CARD_PREFIX.length) : error.path;
  if (path === "") {
    const kind = KIND_OF_LIMIT[error.code];
    return kind === undefined ? !judged : kind === finding.kind && (!judged || error.code === "signature_check_unavailable");
  }
  if (path === finding.path) {
    return true; // the file itself was not read, or only in part
  }
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (finding.kind === "skill" && folder !== finding.item && under(folder, finding.item) && under(finding.path, folder)) {
    return true; // a folder inside the skill may have become a skill of its own, which was not judged: the outer one was
  }
  if (judged) {
    return false;
  }
  if (under(finding.path, path) || (finding.kind === "skill" && under(path, finding.item))) {
    return true;
  }
  if (finding.kind === "code") {
    // Without the manifest that names the framework, the source below it is not looked at.
    return (error.code === "time_limit" && isFrameworkSourcePath(path) && notBefore(finding.path, path)) || (isFrameworkManifestPath(path) && under(finding.path, folder));
  }
  if (finding.kind === "instructions" && /(?:^|\/)skill\.md$/i.test(path) && under(finding.path, folder)) {
    return true; // a skill owns the instruction files below it: they are not judged when the skill is not
  }
  // The files that a plugin manifest or a marketplace names are read through it: without it they are not looked for.
  const manifest = PLUGIN_MANIFEST.exec(path);
  return manifest !== null && finding.kind !== "skill" && under(finding.path, path.slice(0, manifest.index));
}

/** The earlier findings that stay beside the findings of `report`, marked as from an earlier scan. */
export function keptFindings(earlier: Shown, report: ParsedReport, exitTwo: boolean): ShownFinding[] {
  if (report.errors.length === 0 && report.unreadEntries === 0 && !exitTwo) {
    return [];
  }
  const held = new Set([...report.findings.map(findingKey), ...report.suppressedKeys]);
  const missing = earlier.findings.filter((f) => !held.has(findingKey(f)));
  const listsNothing = report.items.listed === 0 && report.items.cards.size === 0;
  const stopped = listsNothing && report.errors.some((e) => STOPS.has(e.code) || e.code.startsWith("connected_"));
  // Entries that this extension could not read, or an exit code 2 without a reason, may be about anything.
  const unexplained = report.unreadEntries > 0 || report.errors.length === 0;
  return missing
    .filter((f) => {
      const judged = wasJudged(f, report);
      return stopped || (unexplained && !judged) || report.errors.some((e) => leavesUnjudged(e, f, judged));
    })
    .slice(0, LIMITS.maxFindings)
    .map((f) => ({ ...f, stale: true }));
}
