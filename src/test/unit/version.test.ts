import { test } from "node:test";
import * as assert from "node:assert/strict";
import { compareVersions, formatVersion, parseVersion, parseVersionOutput } from "../../version";

test("the first line of `spellwarden version` is read", () => {
  assert.deepEqual(parseVersionOutput("spellwarden 1.35.0 (rules 2026.12.9)\nreviewed lines list 1 (2 entries)\n"), { major: 1, minor: 35, patch: 0 });
  assert.deepEqual(parseVersionOutput("spellwarden 1.36.0rc1"), { major: 1, minor: 36, patch: 0 });
});

test("anything else is not a version", () => {
  for (const text of ["", "hello 1.2.3", "spellwarden", "spellwarden 1.2", "spellwarden 1.2.3.4", "x\nspellwarden 1.2.3"]) {
    assert.equal(parseVersionOutput(text), undefined, text);
  }
});

test("versions compare by number, not by text", () => {
  const v = (s: string) => parseVersion(s)!;
  assert.ok(compareVersions(v("1.9.0"), v("1.31.0")) < 0);
  assert.ok(compareVersions(v("1.31.0"), v("1.31.0")) === 0);
  assert.ok(compareVersions(v("2.0.0"), v("1.99.99")) > 0);
  assert.equal(formatVersion(v("1.31.2")), "1.31.2");
});
