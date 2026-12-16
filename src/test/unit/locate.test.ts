import { test } from "node:test";
import * as assert from "node:assert/strict";
import { locateScanner } from "../../locate";

const files = (...present: string[]) => async (p: string): Promise<boolean> => present.includes(p);

test("the setting wins over PATH", async () => {
  const found = await locateScanner({ setting: "/opt/sw/spellwarden", env: { PATH: "/usr/bin" }, platform: "posix", isFile: files("/opt/sw/spellwarden", "/usr/bin/spellwarden") });
  assert.deepEqual(found, { ok: true, path: "/opt/sw/spellwarden" });
});

test("PATH is searched in order, absolute entries only", async () => {
  const found = await locateScanner({ setting: "", env: { PATH: "relative/bin::/home/a/.local/bin:/usr/bin" }, platform: "posix", isFile: files("relative/bin/spellwarden", "/usr/bin/spellwarden", "/home/a/.local/bin/spellwarden") });
  assert.deepEqual(found, { ok: true, path: "/home/a/.local/bin/spellwarden" });
});

test("not found says so, and nothing is installed", async () => {
  const found = await locateScanner({ setting: "", env: { PATH: "/usr/bin" }, platform: "posix", isFile: files() });
  assert.equal(found.ok, false);
  assert.equal(found.ok ? "" : found.reason, "not_found");
});

test("a setting that is relative or names no file is refused, not searched on PATH", async () => {
  const relative = await locateScanner({ setting: "bin/spellwarden", env: { PATH: "/usr/bin" }, platform: "posix", isFile: files("/usr/bin/spellwarden") });
  assert.equal(relative.ok ? "" : relative.reason, "bad_setting");
  const missing = await locateScanner({ setting: "/nope/spellwarden", env: { PATH: "/usr/bin" }, platform: "posix", isFile: files("/usr/bin/spellwarden") });
  assert.equal(missing.ok ? "" : missing.reason, "bad_setting");
});

test("Windows: .exe on PATH, Path in any case, never a .cmd or .bat", async () => {
  const found = await locateScanner({ setting: "", env: { Path: "C:\\Users\\a\\.local\\bin;C:\\Windows" }, platform: "win32", isFile: files("C:\\Users\\a\\.local\\bin\\spellwarden.exe") });
  assert.deepEqual(found, { ok: true, path: "C:\\Users\\a\\.local\\bin\\spellwarden.exe" });
  const cmd = await locateScanner({ setting: "C:\\tools\\spellwarden.cmd", env: {}, platform: "win32", isFile: files("C:\\tools\\spellwarden.cmd") });
  assert.equal(cmd.ok ? "" : cmd.reason, "bad_setting");
  const onlyCmd = await locateScanner({ setting: "", env: { PATH: "C:\\tools" }, platform: "win32", isFile: files("C:\\tools\\spellwarden.cmd") });
  assert.equal(onlyCmd.ok, false);
});
