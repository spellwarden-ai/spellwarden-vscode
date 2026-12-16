import { test } from "node:test";
import * as assert from "node:assert/strict";
import { relativeInside, resolveInside } from "../../paths";

test("a relative path stays inside the root (posix)", () => {
  assert.equal(resolveInside("/work/repo", ".claude/skills/a/SKILL.md", "posix"), "/work/repo/.claude/skills/a/SKILL.md");
  assert.equal(resolveInside("/work/repo", "./a//b.md", "posix"), "/work/repo/a/b.md");
  assert.equal(resolveInside("/work/repo", "..foo/x.md", "posix"), "/work/repo/..foo/x.md");
});

test("anything that could leave the root is refused (posix)", () => {
  for (const bad of ["", ".", "./", "/etc/passwd", "../x", "a/../../x", "a/..", "a\\..\\..\\x", "C:\\x", "c:x", "\\\\host\\share\\x", "//host/x", "a\0b"]) {
    assert.equal(resolveInside("/work/repo", bad, "posix"), undefined, JSON.stringify(bad));
  }
});

test("Windows paths: backslashes are separators, drives and network paths are refused", () => {
  assert.equal(resolveInside("C:\\work\\repo", ".claude\\skills\\a\\SKILL.md", "win32"), "C:\\work\\repo\\.claude\\skills\\a\\SKILL.md");
  assert.equal(resolveInside("C:\\work\\repo", ".claude/skills/a/SKILL.md", "win32"), "C:\\work\\repo\\.claude\\skills\\a\\SKILL.md");
  for (const bad of ["C:\\Windows\\x", "D:x", "\\\\server\\share\\x", "\\x", "..\\x", "a\\..\\..\\x", "a:stream", "a\\b?.md", "con\0"]) {
    assert.equal(resolveInside("C:\\work\\repo", bad, "win32"), undefined, JSON.stringify(bad));
  }
});

test("relativeInside gives a forward-slash path or nothing", () => {
  assert.equal(relativeInside("/work/repo", "/work/repo/a/b.md", "posix"), "a/b.md");
  assert.equal(relativeInside("/work/repo", "/work/other/a.md", "posix"), undefined);
  assert.equal(relativeInside("/work/repo", "/work/repo", "posix"), undefined);
  assert.equal(relativeInside("/work/repo", "/work/repo/../x", "posix"), undefined);
  assert.equal(relativeInside("C:\\work\\repo", "C:\\work\\repo\\a\\b.md", "win32"), "a/b.md");
  assert.equal(relativeInside("C:\\work\\repo", "D:\\work\\repo\\a.md", "win32"), undefined);
  assert.equal(relativeInside("C:\\work\\repo", "C:\\work\\repo2\\a.md", "win32"), undefined);
});
