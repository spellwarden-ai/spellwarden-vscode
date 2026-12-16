import { test } from "node:test";
import * as assert from "node:assert/strict";
import { describeAll, describeState, planDiagnostics, severityOf, wayOut } from "../../model";

test("severities map to editor severities", () => {
  assert.equal(severityOf("critical"), 0);
  assert.equal(severityOf("high"), 0);
  assert.equal(severityOf("medium"), 1);
  assert.equal(severityOf("low"), 2);
});

test("a diagnostic message is built from fixed words and cleaned one-line pieces, never Markdown from the repository", () => {
  const plan = planDiagnostics("/w", {
    findings: [{ ruleId: "SW-CFG-001", severity: "medium", title: "Title", path: "a/.mcp.json", line: null, member: "[x](https://evil.example)", fix: "Do it.", ruleUrl: null, inTests: true, item: "a/.mcp.json#s", fingerprint: null }],
    errors: [{ code: "truncated", path: "a2a-card:x/agent-card.json", message: "m" }],
  }, "posix");
  const d = plan.diagnostics[0]!;
  assert.equal(d.line, null);
  assert.equal(d.message, "Title\nIn: [x](https://evil.example)\nThis file is in tests or fixtures.\nHow to fix: Do it.");
  assert.equal(d.link, null);
  assert.equal(plan.diagnostics[1]!.absPath, "/w/x/agent-card.json", "an error about an agent card is shown on its file");
});

test("every error has a way out, and the connected-mode ones say the extension never connects", () => {
  for (const code of ["time_limit", "too_large", "unreadable", "unsafe_path", "settings_invalid", "parser_unavailable", "something_new"]) {
    assert.ok(wayOut(code).length > 20, code);
  }
  assert.match(wayOut("connected_required"), /never uses/);
});

test("the wording of each state", () => {
  assert.equal(describeState({ kind: "clean", suppressed: 0, leftOut: [], ownSettings: false }).level, "ok");
  assert.equal(describeState({ kind: "clean", suppressed: 0, leftOut: [], ownSettings: false }).text, "no open findings");
  const own = describeState({ kind: "clean", suppressed: 0, leftOut: [], ownSettings: true });
  assert.deepEqual([own.text, own.level], ["no open findings, own scanner settings", "warn"]);
  assert.equal(describeState({ kind: "findings", count: 2, omitted: 0, suppressed: 0, leftOut: [], ownSettings: false }).text, "2 findings");
  assert.equal(describeState({ kind: "findings", count: 1, omitted: 0, suppressed: 0, leftOut: [], ownSettings: false }).text, "1 finding");
  const incomplete = describeState({ kind: "incomplete", unread: 1, findings: 0, detail: "x", kept: 0 });
  assert.equal(incomplete.level, "error");
  assert.match(incomplete.detail, /not a clean result/);
  assert.match(describeState({ kind: "failed", reason: "timeout", detail: "d" }).detail, /Earlier findings are kept/);
  assert.match(describeState({ kind: "missing", reason: "not_found", detail: "d" }).detail, /pipx install spellwarden/);
  assert.match(describeState({ kind: "missing", reason: "too_old", detail: "d" }).detail, /pipx upgrade spellwarden/);
});

test("no state ever says that everything was read, and each says what can be left out, without a link", () => {
  for (const ownSettings of [false, true]) {
    for (const state of [{ kind: "clean" as const, suppressed: 0, leftOut: [], ownSettings }, { kind: "findings" as const, count: 1, omitted: 0, suppressed: 0, leftOut: [], ownSettings }]) {
      const { detail } = describeState(state);
      assert.doesNotMatch(detail, /everything was read/i);
      assert.match(detail, /git-ignored files, submodules, node_modules and the folder's scanner settings can leave parts out/);
      assert.match(detail, /"What a scan can leave out"/);
      assert.doesNotMatch(detail, /https?:|\]\(/);
    }
  }
});

test("over several folders the worst state leads and each folder is listed", () => {
  const all = describeAll([
    { name: "a", state: { kind: "clean", suppressed: 0, leftOut: [], ownSettings: false } },
    { name: "b", state: { kind: "incomplete", unread: 1, findings: 2, detail: "x", kept: 0 } },
    { name: "c", state: { kind: "findings", count: 3, omitted: 0, suppressed: 0, leftOut: [], ownSettings: false } },
  ]);
  assert.equal(all.text, "incomplete, 2 findings");
  assert.equal(all.level, "error");
  assert.match(all.detail, /a: no open findings/);
  assert.match(all.detail, /c: 3 findings/);
});
