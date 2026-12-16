import { test } from "node:test";
import * as assert from "node:assert/strict";
import { neutralizeForLog, plainText } from "../../sanitize";

test("an address from a repository cannot become a link in the log", () => {
  const out = neutralizeForLog("see https://evil.example/x and ftp://h/y, file:///etc/passwd and www.evil.example");
  assert.ok(!/[a-z]+:\/\//i.test(out), out);
  assert.ok(!/www\./i.test(out), out);
});

test("a path outside the folder cannot become a link in the log, a relative one stays readable", () => {
  const out = neutralizeForLog("/etc/passwd ~/.ssh/id_rsa C:\\Windows\\win.ini \\\\host\\share ../x .claude/skills/a/SKILL.md (/abs/path)");
  assert.ok(!/(^|[\s(])\/\w/.test(out), out);
  assert.ok(!/~\/\./.test(out), out);
  assert.ok(!/C:\\W/.test(out), out);
  assert.ok(out.includes(".claude/skills/a/SKILL.md"));
});

test("a long line without an address is cleaned in linear time", () => {
  const started = performance.now();
  assert.equal(neutralizeForLog("a".repeat(200_000)).length, 200_000);
  assert.ok(performance.now() - started < 1000, `${performance.now() - started} ms`);
});

test("plainText does not cut a surrogate pair", () => {
  assert.equal(plainText("ab\u{1F600}", 3), "ab\u2026");
});
