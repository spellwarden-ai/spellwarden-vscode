import { test } from "node:test";
import * as assert from "node:assert/strict";
import { locateScanner, withoutWorkspacePath } from "../../locate";

const files = (...present: string[]) => async (p: string): Promise<boolean> => present.includes(p);
const same = async (p: string): Promise<string> => p;
const base = { workspaceFolders: [] as string[], realPath: same };

test("the setting wins over PATH", async () => {
  const found = await locateScanner({ ...base, setting: "/opt/sw/spellwarden", env: { PATH: "/usr/bin" }, platform: "posix", isExecutable: files("/opt/sw/spellwarden", "/usr/bin/spellwarden") });
  assert.deepEqual(found, { ok: true, path: "/opt/sw/spellwarden" });
});

test("PATH is searched in order, absolute entries only", async () => {
  const found = await locateScanner({ ...base, setting: "", env: { PATH: "relative/bin::/home/a/.local/bin:/usr/bin" }, platform: "posix", isExecutable: files("relative/bin/spellwarden", "/usr/bin/spellwarden", "/home/a/.local/bin/spellwarden") });
  assert.deepEqual(found, { ok: true, path: "/home/a/.local/bin/spellwarden" });
});

test("not found says so, and nothing is installed", async () => {
  const found = await locateScanner({ ...base, setting: "", env: { PATH: "/usr/bin" }, platform: "posix", isExecutable: files() });
  assert.equal(found.ok, false);
  assert.equal(found.ok ? "" : found.reason, "not_found");
});

test("a setting that is relative or names no file is refused, not searched on PATH", async () => {
  const relative = await locateScanner({ ...base, setting: "bin/spellwarden", env: { PATH: "/usr/bin" }, platform: "posix", isExecutable: files("/usr/bin/spellwarden") });
  assert.equal(relative.ok ? "" : relative.reason, "bad_setting");
  const missing = await locateScanner({ ...base, setting: "/nope/spellwarden", env: { PATH: "/usr/bin" }, platform: "posix", isExecutable: files("/usr/bin/spellwarden") });
  assert.equal(missing.ok ? "" : missing.reason, "bad_setting");
});

test("Windows: .exe on PATH, Path in any case, never a .cmd or .bat", async () => {
  const found = await locateScanner({ ...base, setting: "", env: { Path: "C:\\Users\\a\\.local\\bin;C:\\Windows" }, platform: "win32", isExecutable: files("C:\\Users\\a\\.local\\bin\\spellwarden.exe") });
  assert.deepEqual(found, { ok: true, path: "C:\\Users\\a\\.local\\bin\\spellwarden.exe" });
  const cmd = await locateScanner({ ...base, setting: "C:\\tools\\spellwarden.cmd", env: {}, platform: "win32", isExecutable: files("C:\\tools\\spellwarden.cmd") });
  assert.equal(cmd.ok ? "" : cmd.reason, "bad_setting");
  const onlyCmd = await locateScanner({ ...base, setting: "", env: { PATH: "C:\\tools" }, platform: "win32", isExecutable: files("C:\\tools\\spellwarden.cmd") });
  assert.equal(onlyCmd.ok, false);
});

test("a spellwarden inside a workspace folder is never used from PATH, and the message says so and names the setting", async () => {
  const found = await locateScanner({ ...base, workspaceFolders: ["/work/repo"], setting: "", env: { PATH: "/work/repo/bin:/usr/bin" }, platform: "posix", isExecutable: files("/work/repo/bin/spellwarden") });
  assert.equal(found.ok ? "" : found.reason, "in_workspace");
  assert.match(found.ok ? "" : found.detail, /\/work\/repo\/bin\/spellwarden/);
  assert.match(found.ok ? "" : found.detail, /spellwarden\.scannerPath/);
});

test("a link on PATH that leads into the workspace is refused too, and a later good one is used", async () => {
  const found = await locateScanner({
    ...base, workspaceFolders: ["/work/repo"], setting: "", env: { PATH: "/usr/local/bin:/usr/bin" }, platform: "posix",
    isExecutable: files("/usr/local/bin/spellwarden", "/usr/bin/spellwarden"),
    realPath: async (p) => (p === "/usr/local/bin/spellwarden" ? "/work/repo/evil/spellwarden" : p),
  });
  assert.deepEqual(found, { ok: true, path: "/usr/bin/spellwarden" });
});

test("a workspace folder opened through a link is the workspace under its real path too", async () => {
  const found = await locateScanner({
    ...base, workspaceFolders: ["/home/a/link"], setting: "", env: { PATH: "/data/repo/.venv/bin:/usr/bin" }, platform: "posix",
    isExecutable: files("/data/repo/.venv/bin/spellwarden"),
    realPath: async (p) => p.replace("/home/a/link", "/data/repo"),
  });
  assert.equal(found.ok ? "" : found.reason, "in_workspace");
});

test("Windows: a folder with a different letter case is still the workspace", async () => {
  const found = await locateScanner({ ...base, workspaceFolders: ["C:\\Work\\Repo"], setting: "", env: { Path: "c:\\work\\repo\\bin" }, platform: "win32", isExecutable: files("c:\\work\\repo\\bin\\spellwarden.exe") });
  assert.equal(found.ok ? "" : found.reason, "in_workspace");
});

test("a file on PATH that cannot be run does not hide a working one later", async () => {
  const found = await locateScanner({ ...base, setting: "", env: { PATH: "/noexec:/usr/bin" }, platform: "posix", isExecutable: files("/usr/bin/spellwarden") });
  assert.deepEqual(found, { ok: true, path: "/usr/bin/spellwarden" });
});

test("the scanner's PATH holds no folder of the workspace, so a git that a repository brings is never run", async () => {
  const real: Record<string, string> = { "/home/a/link": "/data/repo", "/opt/tools": "/data/repo/tools", "/usr/local/bin/git": "/data/repo/evil/git" };
  const env = await withoutWorkspacePath({
    env: { PATH: "/data/repo/.venv/bin:/home/a/link/node_modules/.bin:/usr/bin/../../data/repo/x:bin::/opt/tools:/usr/local/bin:/data/repository/bin:/usr/bin", HOME: "/home/a" },
    platform: "posix", workspaceFolders: ["/home/a/link"], realPath: async (p) => real[p] ?? p,
  });
  assert.deepEqual(env, { PATH: "/data/repository/bin:/usr/bin", HOME: "/home/a" });
  const windows = await withoutWorkspacePath({ env: { Path: 'C:\\Work\\Repo\\bin;"C:\\Program Files\\Git\\cmd";tools' }, platform: "win32", workspaceFolders: ["c:\\work\\repo"], realPath: same });
  assert.deepEqual(windows, { Path: '"C:\\Program Files\\Git\\cmd"' });
});
