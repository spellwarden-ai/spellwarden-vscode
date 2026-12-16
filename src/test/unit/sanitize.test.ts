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

test("plainText does not cut a surrogate pair", () => {
  assert.equal(plainText("ab\u{1F600}", 3), "ab\u2026");
});
