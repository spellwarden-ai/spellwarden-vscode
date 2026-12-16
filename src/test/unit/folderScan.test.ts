import { test } from "node:test";
import * as assert from "node:assert/strict";
import { checkScannerVersion, scanFolder, type Runner } from "../../folderScan";
import type { RunOptions, RunOutcome } from "../../process";

const finding = (path: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  rule_id: "SW-SKL-001", severity: "high", title: "Prompt-injection phrases", location: { path, line: 3 },
  evidence: "e", fingerprint: "a".repeat(64), malicious_indicator: false, item: "i", suppressed: false, baseline: null,
  fix: "Delete the sentence.", rule_url: "https://spellwarden.ai/docs/rules/sw-skl-001", ...over,
});
const doc = (over: Record<string, unknown> = {}): string => JSON.stringify({ schema: 1, exit_code: 0, findings: [], errors: [], notices: [], ...over });
const exited = (code: number, stdout: string, stderr = ""): RunOutcome => ({ kind: "exited", code, stdout, stderr });

function params(run: Runner, over: Record<string, unknown> = {}) {
  return { executable: "/bin/spellwarden", root: "/work/repo", timeLimitSeconds: 60, parentEnv: { PATH: "/usr/bin", SPELLWARDEN_ORG: "acme", HTTPS_PROXY: "x" }, platform: "posix" as const, run, ...over };
}

test("the scanner is started with the exact arguments, environment, folder and a time limit", async () => {
  let seen: RunOptions | undefined;
  await scanFolder(params(async (o) => { seen = o; return exited(0, doc()); }));
  assert.ok(seen);
  assert.deepEqual([...seen.args], ["scan", ".", "--format", "json", "--fail-on", "never", "--no-probe", "--no-probe-private", "--no-osv", "--no-upload", "--no-telemetry", "--no-invite", "--time-limit", "60", "--quiet"]);
  assert.equal(seen.cwd, "/work/repo");
  assert.equal(seen.executable, "/bin/spellwarden");
  assert.equal(seen.env["SPELLWARDEN_ORG"], undefined);
  assert.equal(seen.env["HTTPS_PROXY"], undefined);
  assert.equal(seen.env["SPELLWARDEN_TELEMETRY"], "off");
  assert.equal(seen.timeoutMs, 90_000);
});

test("everything read and nothing found is clean, with a plan that clears the folder", async () => {
  const result = await scanFolder(params(async () => exited(0, doc())));
  assert.equal(result.state.kind, "clean");
  assert.deepEqual(result.plan?.diagnostics, []);
});

test("findings (exit 0 or 1) become diagnostics inside the folder, with fix and link", async () => {
  const result = await scanFolder(params(async () => exited(1, doc({ exit_code: 1, findings: [finding(".claude/skills/a/SKILL.md"), finding("../escape.md"), finding("/etc/passwd")] }))));
  assert.equal(result.state.kind, "findings");
  assert.equal(result.plan?.diagnostics.length, 1);
  const d = result.plan!.diagnostics[0]!;
  assert.equal(d.absPath, "/work/repo/.claude/skills/a/SKILL.md");
  assert.equal(d.severity, 0);
  assert.equal(d.code, "SW-SKL-001");
  assert.equal(d.link, "https://spellwarden.ai/docs/rules/sw-skl-001");
  assert.match(d.message, /How to fix: Delete the sentence\./);
  assert.equal(result.plan!.withoutFile.length, 2);
});

test("exit 2 is incomplete, says what was not read and the way out, and is never clean", async () => {
  const result = await scanFolder(params(async () => exited(2, doc({ exit_code: 2, errors: [{ code: "too_large", path: "big/AGENTS.md", message: "file over 10 MiB" }] }), "")));
  assert.equal(result.state.kind, "incomplete");
  if (result.state.kind !== "incomplete") { return; }
  assert.match(result.state.detail, /big\/AGENTS\.md: file over 10 MiB/);
  assert.match(result.state.detail, /Way out:/);
  assert.equal(result.plan?.diagnostics.find((d) => d.kind === "unread")?.absPath, "/work/repo/big/AGENTS.md");
});

test("exit 2 with no readable report keeps the earlier findings and still says incomplete", async () => {
  const result = await scanFolder(params(async () => exited(2, "", "error: settings invalid: unknown key\nmore")));
  assert.equal(result.state.kind, "incomplete");
  assert.equal(result.plan, undefined);
  if (result.state.kind === "incomplete") {
    assert.equal(result.state.keptEarlier, true);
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

test("cancelled, timed out, crashed, too large or unreadable: no plan, so earlier findings stay", async () => {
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
    const result = await scanFolder(params(async () => outcome));
    assert.equal(result.state.kind, "failed", reason);
    assert.equal(result.state.kind === "failed" ? result.state.reason : "", reason);
    assert.equal(result.plan, undefined, reason);
  }
});

test("a linked folder the scanner did not follow is named in the log", async () => {
  const result = await scanFolder(params(async () => exited(0, doc({ notices: [{ code: "symlink_skipped", path: ".claude/rules/shared", message: "m" }] }))));
  assert.ok(result.log.some((line) => line.includes(".claude/rules/shared")));
});

test("the version check: too old, not a scanner, and good", async () => {
  const run = (out: string, code = 0): Runner => async (o) => { assert.deepEqual([...o.args], ["version"]); return exited(code, out); };
  const old = await checkScannerVersion("/x", {}, "/w", run("spellwarden 1.30.1 (rules 2026.11.1)\n"));
  assert.equal(old.ok, false);
  assert.equal(old.ok ? "" : old.reason, "too_old");
  const other = await checkScannerVersion("/x", {}, "/w", run("something else\n"));
  assert.equal(other.ok ? "" : other.reason, "unreadable_version");
  const broken = await checkScannerVersion("/x", {}, "/w", run("", 1));
  assert.equal(broken.ok ? "" : broken.reason, "failed");
  const good = await checkScannerVersion("/x", {}, "/w", run("spellwarden 1.31.0 (rules 2026.12.1)\n"));
  assert.equal(good.ok, true);
});
