import { test } from "node:test";
import * as assert from "node:assert/strict";
import { checkScannerVersion, scanFolder, type Runner } from "../../folderScan";
import type { RunOptions, RunOutcome } from "../../process";
import { describeState } from "../../model";
import { fromReport, type Shown } from "../../earlier";
import { parseReport } from "../../report";

const finding = (path: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  rule_id: "SW-SKL-001", severity: "high", title: "Prompt-injection phrases", location: { path, line: 3 },
  evidence: "e", fingerprint: "a".repeat(64), malicious_indicator: false, item: "i", suppressed: false, baseline: null,
  fix: "Delete the sentence.", rule_url: "https://spellwarden.ai/docs/rules/sw-skl-001", ...over,
});
const doc = (over: Record<string, unknown> = {}): string => JSON.stringify({ schema: 1, exit_code: 0, findings: [], errors: [], notices: [], ...over });
const exited = (code: number, stdout: string, stderr = ""): RunOutcome => ({ kind: "exited", code, stdout, stderr });

/** What the editor shows after a report with one finding in each of these files. */
const showing = (...paths: string[]): Shown => fromReport(parseReport(doc({ exit_code: 1, findings: paths.map((p) => finding(p, { item: p.replace(/\/SKILL\.md$/, "") })) })));

function params(run: Runner, over: Record<string, unknown> = {}) {
  return { executable: "/bin/spellwarden", root: "/work/repo", neutralCwd: "/store/run", timeLimitSeconds: 60, parentEnv: { PATH: "/usr/bin", SPELLWARDEN_ORG: "acme", HTTPS_PROXY: "x" }, platform: "posix" as const, run, ...over };
}

test("the scanner is started with the exact arguments, environment, folder and a time limit", async () => {
  let seen: RunOptions | undefined;
  await scanFolder(params(async (o) => { seen = o; return exited(0, doc()); }));
  assert.ok(seen);
  assert.deepEqual([...seen.args], ["scan", "/work/repo", "--format", "json", "--fail-on", "never", "--no-probe", "--no-probe-private", "--no-osv", "--no-upload", "--no-telemetry", "--no-invite", "--time-limit", "60", "--quiet"]);
  assert.equal(seen.cwd, "/store/run");
  assert.notEqual(seen.cwd, "/work/repo");
  assert.equal(seen.env["NoDefaultCurrentDirectoryInExePath"], "1");
  assert.equal(seen.env["GIT_ALLOW_PROTOCOL"], "none");
  assert.equal(seen.executable, "/bin/spellwarden");
  assert.equal(seen.env["SPELLWARDEN_ORG"], undefined);
  assert.equal(seen.env["HTTPS_PROXY"], undefined);
  assert.equal(seen.env["SPELLWARDEN_TELEMETRY"], "off");
  assert.equal(seen.timeoutMs, 90_000);
});

test("everything read and nothing found is clean, with a plan that clears the folder", async () => {
  const result = await scanFolder(params(async () => exited(0, doc())));
  assert.equal(result.state.kind, "clean");
  assert.deepEqual(result.next?.plan.diagnostics, []);
});

test("findings (exit 0 or 1) become diagnostics inside the folder, with fix and link", async () => {
  const result = await scanFolder(params(async () => exited(1, doc({ exit_code: 1, findings: [finding(".claude/skills/a/SKILL.md"), finding("../escape.md"), finding("/etc/passwd")] }))));
  assert.equal(result.state.kind, "findings");
  assert.equal(result.next?.plan.diagnostics.length, 1);
  const d = result.next!.plan.diagnostics[0]!;
  assert.equal(d.absPath, "/work/repo/.claude/skills/a/SKILL.md");
  assert.equal(d.severity, 0);
  assert.equal(d.code, "SW-SKL-001");
  assert.equal(d.link, "https://spellwarden.ai/docs/rules/sw-skl-001");
  assert.match(d.message, /How to fix: Delete the sentence\./);
  assert.equal(result.next!.plan.withoutFile.length, 2);
});

test("exit 2 is incomplete, says what was not read and the way out, and is never clean", async () => {
  const result = await scanFolder(params(async () => exited(2, doc({ exit_code: 2, errors: [{ code: "too_large", path: "big/AGENTS.md", message: "file over 10 MiB" }] }), "")));
  assert.equal(result.state.kind, "incomplete");
  if (result.state.kind !== "incomplete") { return; }
  assert.match(result.state.detail, /big\/AGENTS\.md: file over 10 MiB/);
  assert.match(result.state.detail, /Way out:/);
  assert.equal(result.next?.plan.diagnostics.find((d) => d.kind === "unread")?.absPath, "/work/repo/big/AGENTS.md");
});

test("exit 2 with no readable report keeps the earlier findings and still says incomplete", async () => {
  const result = await scanFolder(params(async () => exited(2, "", "error: settings invalid: unknown key\nmore"), { earlier: showing("a/SKILL.md") }));
  assert.equal(result.state.kind, "incomplete");
  assert.match(result.next!.plan.diagnostics[0]!.message, /^\(From an earlier scan\.\) /);
  if (result.state.kind === "incomplete") {
    assert.equal(result.state.kept, 1);
    assert.match(result.state.detail, /settings invalid/);
  }
});

test("a report that names an error is incomplete even when the exit code says 0", async () => {
  const result = await scanFolder(params(async () => exited(0, doc({ errors: [{ code: "unreadable", path: "a.md", message: "m" }] }))));
  assert.equal(result.state.kind, "incomplete");
});

test("entries this extension cannot read make the scan incomplete, never clean", async () => {
  const result = await scanFolder(params(async () => exited(0, doc({ findings: [{ rule_id: "bogus" }] }))));
  assert.equal(result.state.kind, "incomplete");
});

test("cancelled, timed out, crashed, too large or unreadable: the earlier findings stay, marked", async () => {
  const cases: [RunOutcome, string][] = [
    [{ kind: "cancelled" }, "cancelled"],
    [{ kind: "timeout" }, "timeout"],
    [{ kind: "output_too_large" }, "too_large"],
    [{ kind: "failed", reason: "spawn EACCES" }, "crash"],
    [exited(139, ""), "crash"],
    [exited(0, "not json"), "unparseable"],
    [exited(3, doc()), "crash"],
  ];
  for (const [outcome, reason] of cases) {
    const result = await scanFolder(params(async () => outcome, { earlier: showing("a/SKILL.md") }));
    assert.equal(result.state.kind, "failed", reason);
    assert.equal(result.state.kind === "failed" ? result.state.reason : "", reason);
    if (reason === "cancelled") {
      assert.equal(result.next, undefined, "what is shown is left as it is");
    } else {
      assert.equal(result.next!.plan.diagnostics.length, 1, reason);
      assert.match(result.next!.plan.diagnostics[0]!.message, /^\(From an earlier scan\.\) /, reason);
    }
  }
});

test("a linked folder the scanner did not follow is not called everything read: it is named, in the state and the log", async () => {
  const result = await scanFolder(params(async () => exited(0, doc({ notices: [{ code: "symlink_skipped", path: ".claude/rules/shared", message: "m" }] }))));
  assert.ok(result.log.some((line) => line.includes(".claude/rules/shared")));
  assert.equal(result.state.kind, "clean");
  assert.equal(result.state.kind === "clean" ? result.state.leftOut.length : 0, 1);
  assert.doesNotMatch(describeState(result.state).detail, /Everything was read/);
  assert.match(describeState(result.state).detail, /Left out: .*\.claude\/rules\/shared/);
});

test("a path that is not valid UTF-8 was skipped: incomplete", async () => {
  const result = await scanFolder(params(async () => exited(0, doc({ notices: [{ code: "non_utf8_path", path: "a\\xff.md", message: "path is not valid UTF-8; skipped" }] }))));
  assert.equal(result.state.kind, "incomplete");
});

test("archives, documents and an unknown notice code leave parts out and never read as clean", async () => {
  for (const code of ["archive_members_not_read", "document_text_not_read", "git_unavailable", "skill_name_case", "file_too_large", "brand_new_notice_of_a_later_scanner"]) {
    const result = await scanFolder(params(async () => exited(0, doc({ notices: [{ code, path: "", message: "m" }] }))));
    assert.equal(result.state.kind, "clean", code);
    assert.ok(result.state.kind === "clean" && result.state.leftOut.length === 1, code);
    assert.match(describeState(result.state).text, /parts left out/);
  }
});

test("notices about things the extension never does have no effect", async () => {
  const result = await scanFolder(params(async () => exited(0, doc({ notices: [{ code: "description_lint", path: "", message: "m" }, { code: "upload_disabled", path: "", message: "m" }, { code: "probe_skipped", path: "x", message: "m" }] }))));
  assert.deepEqual(result.state, { kind: "clean", suppressed: 0, leftOut: [], ownSettings: false });
  assert.equal(describeState(result.state).text, "no open findings");
});

test("a folder with its own scanner settings is told so, with findings or without; the text of the file is not asked for", async () => {
  for (const findings of [[], [finding("a/SKILL.md")]]) {
    const run = async (): Promise<RunOutcome> => exited(0, doc({ findings }));
    const own = await scanFolder(params(run, { hasOwnSettings: async () => true }));
    assert.match(describeState(own.state).detail, /has its own scanner settings \(\.spellwarden\/config\.yml\), which can leave parts out/);
    const none = await scanFolder(params(run, { hasOwnSettings: async () => false }));
    assert.doesNotMatch(describeState(none.state).detail, /has its own scanner settings/);
  }
});

test("a settings error or a crash arrives as exit 2 with a readable report: the earlier findings stay, marked", async () => {
  for (const code of ["settings_invalid", "crash", "connected_required"]) {
    const result = await scanFolder(params(async () => exited(2, doc({ exit_code: 2, errors: [{ code, path: "", message: "m" }] })), { earlier: showing("a/SKILL.md") }));
    assert.equal(result.state.kind, "incomplete", code);
    assert.match(result.next!.plan.diagnostics[0]!.message, /^\(From an earlier scan\.\) /, code);
    assert.equal(result.state.kind === "incomplete" ? result.state.kept : 0, 1, code);
    assert.match(describeState(result.state).detail, /1 earlier finding is kept/);
  }
  const none = await scanFolder(params(async () => exited(2, doc({ exit_code: 2 })), { earlier: showing("a/SKILL.md") }));
  assert.equal(none.next!.plan.diagnostics.length, 1);
});

test("an invalid baseline does not hide the findings of the report", async () => {
  const result = await scanFolder(params(async () => exited(2, doc({ exit_code: 2, findings: [finding("a/SKILL.md")], errors: [{ code: "baseline_invalid", path: ".spellwarden/baseline.yml", message: "m" }] }))));
  assert.equal(result.state.kind === "incomplete" ? result.state.findings : 0, 1);
  const shown = result.next!.plan.diagnostics.filter((d) => d.kind === "finding");
  assert.deepEqual(shown.map((d) => d.absPath), ["/work/repo/a/SKILL.md"]);
  assert.doesNotMatch(shown[0]!.message, /earlier scan/);
});

test("the time limit joins the findings of what was judged with the earlier ones of what was not", async () => {
  const run = async (): Promise<RunOutcome> => exited(2, doc({
    exit_code: 2, findings: [finding("b/SKILL.md", { item: "b" })], errors: [{ code: "time_limit", path: "a", message: "m" }],
    items: [{ kind: "skill", path: "a", name: "a" }, { kind: "skill", path: "b", name: "b" }, { kind: "skill", path: "c", name: "c" }],
    lint: [{ skill: "b" }, { skill: "c" }],
  }));
  const earlier = showing("a/SKILL.md", "c/SKILL.md");
  const shownOf = async (over: Record<string, unknown>): Promise<[string, boolean][]> =>
    (await scanFolder(params(run, { earlier, ...over }))).next!.shown.findings.map((f) => [f.path, f.stale]);
  assert.deepEqual(await shownOf({}), [["b/SKILL.md", false], ["a/SKILL.md", true]]);
  assert.deepEqual(await shownOf({ exists: async (p: string) => p !== "/work/repo/a/SKILL.md" }), [["b/SKILL.md", false]], "a file that is gone");
});

test("the version check: too old, not a scanner, and good", async () => {
  const run = (out: string, code = 0): Runner => async (o) => { assert.deepEqual([...o.args], ["version"]); return exited(code, out); };
  const old = await checkScannerVersion("/x", {}, "/w", run("spellwarden 1.35.0 (rules 2026.11.1)\n"));
  assert.equal(old.ok, false);
  assert.equal(old.ok ? "" : old.reason, "too_old");
  const other = await checkScannerVersion("/x", {}, "/w", run("something else\n"));
  assert.equal(other.ok ? "" : other.reason, "unreadable_version");
  const broken = await checkScannerVersion("/x", {}, "/w", run("", 1));
  assert.equal(broken.ok ? "" : broken.reason, "failed");
  const good = await checkScannerVersion("/x", {}, "/w", run("spellwarden 1.36.0 (rules 2026.12.1)\n"));
  assert.equal(good.ok, true);
});
