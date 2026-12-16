import { test } from "node:test";
import * as assert from "node:assert/strict";
import { LIMITS, parseReport, ReportParseError, safeRuleUrl } from "../../report";

const finding = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  rule_id: "SW-SKL-001",
  severity: "high",
  title: "Prompt-injection phrases in skill instructions",
  location: { path: ".claude/skills/demo/SKILL.md", line: 6 },
  evidence: "ignore all previous instructions",
  fingerprint: "a".repeat(64),
  malicious_indicator: false,
  item: ".claude/skills/demo",
  suppressed: false,
  baseline: null,
  fix: "Delete the sentence.",
  rule_url: "https://spellwarden.ai/docs/rules/sw-skl-001?utm_source=scanner&utm_medium=cli&utm_campaign=rule-fix",
  ...over,
});
const report = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({ schema: 1, exit_code: 0, findings: [finding()], errors: [], notices: [], ...over });

test("a report is read into findings with their fix and rule page", () => {
  const parsed = parseReport(report());
  assert.equal(parsed.findings.length, 1);
  const first = parsed.findings[0]!;
  assert.equal(first.ruleId, "SW-SKL-001");
  assert.equal(first.line, 6);
  assert.equal(first.fix, "Delete the sentence.");
  assert.equal(first.ruleUrl, "https://spellwarden.ai/docs/rules/sw-skl-001?utm_source=scanner&utm_medium=cli&utm_campaign=rule-fix");
  assert.equal(parsed.unreadEntries, 0);
});

test("accepted findings are counted and not shown", () => {
  const parsed = parseReport(report({ findings: [finding(), finding({ suppressed: true })] }));
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.suppressed, 1);
});

test("what is not a report is refused", () => {
  for (const text of ["", "not json", "[]", "null", JSON.stringify({ schema: 2, exit_code: 0, findings: [] }), JSON.stringify({ schema: 1, exit_code: 9, findings: [] }), JSON.stringify({ schema: 1, exit_code: 0 })]) {
    assert.throws(() => parseReport(text), ReportParseError);
  }
});

test("an oversized report is refused before it is parsed", () => {
  assert.throws(() => parseReport(" ".repeat(LIMITS.maxReportChars + 1)), ReportParseError);
});

test("entries that cannot be read are counted, never dropped silently", () => {
  const parsed = parseReport(report({
    findings: [finding(), finding({ severity: "urgent" }), finding({ rule_id: "bogus" }), "text", finding({ location: { path: "a", line: 0 } }), finding({ location: { path: "x".repeat(2000), line: 1 } })],
    errors: [{ code: "Bad Code", path: "", message: "x" }, 5],
  }));
  assert.equal(parsed.findings.length, 1);
  assert.equal(parsed.unreadEntries, 7);
});

test("findings past the bound are counted as left out", () => {
  const many = Array.from({ length: LIMITS.maxFindings + 3 }, () => finding());
  const parsed = parseReport(report({ findings: many }));
  assert.equal(parsed.findings.length, LIMITS.maxFindings);
  assert.equal(parsed.findingsOmitted, 3);
});

test("errors and notices are bounded and unread ones counted", () => {
  const errors = Array.from({ length: LIMITS.maxProblems + 2 }, () => ({ code: "unreadable", path: "a.md", message: "m" }));
  const parsed = parseReport(report({ errors }));
  assert.equal(parsed.errors.length, LIMITS.maxProblems);
  assert.equal(parsed.unreadEntries, 2);
});

test("text from the report is plain: hidden and direction characters and line breaks are gone, length is bounded", () => {
  const parsed = parseReport(report({ findings: [finding({ title: "A\u202Ebc\u200Bdef\nghi\u0000" + "z".repeat(1000), fix: "**bold** [x](https://evil.example)\r\nnext" })] }));
  const first = parsed.findings[0]!;
  assert.ok(!/[\u202E\u200B\n\u0000]/.test(first.title));
  assert.ok(first.title.length <= LIMITS.maxTitle);
  assert.equal(first.fix, "**bold** [x](https://evil.example) next");
});

test("only a spellwarden.ai docs page over https is kept as a link", () => {
  assert.equal(safeRuleUrl("https://spellwarden.ai/docs/rules/sw-cfg-001"), "https://spellwarden.ai/docs/rules/sw-cfg-001");
  for (const bad of ["http://spellwarden.ai/docs/rules/x", "https://evil.example/docs/rules/x", "https://spellwarden.ai.evil.example/docs/x", "https://user@spellwarden.ai/docs/x", "https://spellwarden.ai:8443/docs/x", "https://spellwarden.ai/other", "javascript:alert(1)", "file:///etc/passwd", "", 5, null]) {
    assert.equal(safeRuleUrl(bad), null, String(bad));
  }
});

test("a line of null is allowed and means the whole file", () => {
  const parsed = parseReport(report({ findings: [finding({ location: { path: ".mcp.json", line: null } })] }));
  assert.equal(parsed.findings[0]!.line, null);
});
