import { test } from "node:test";
import * as assert from "node:assert/strict";
import { buildScanArgs as args60, buildScanEnv, FORCED_ENV, MIN_SCANNER_VERSION, VERSION_ARGS } from "../../scanArgs";

const ROOT = "/work/repo";
const buildScanArgs = (seconds: number): string[] => args60(ROOT, seconds);

test("the scan argument list is exactly this, with every network option off", () => {
  assert.deepEqual(buildScanArgs(60), [
    "scan", ROOT,
    "--format", "json",
    "--fail-on", "never",
    "--no-probe", "--no-probe-private", "--no-osv", "--no-upload", "--no-telemetry", "--no-invite",
    "--time-limit", "60",
    "--quiet",
  ]);
});

test("no option that sends anything or starts a model call is ever in the list", () => {
  for (const seconds of [1, 60, 600, 99999, Number.NaN]) {
    const args = buildScanArgs(seconds);
    for (const forbidden of ["--osv", "--osv-db", "--probe", "--probe-private", "--analyze", "--upload", "--model-endpoint", "--user", "--staged"]) {
      assert.ok(!args.includes(forbidden), `${forbidden} must not be passed`);
    }
    assert.ok(args.includes("--no-probe") && args.includes("--no-osv") && args.includes("--no-upload") && args.includes("--no-telemetry"));
  }
});

test("the time limit is clamped", () => {
  assert.equal(buildScanArgs(1)[buildScanArgs(1).indexOf("--time-limit") + 1], "5");
  assert.equal(buildScanArgs(99999)[buildScanArgs(99999).indexOf("--time-limit") + 1], "600");
  assert.equal(buildScanArgs(Number.NaN)[buildScanArgs(Number.NaN).indexOf("--time-limit") + 1], "60");
});

test("the version command takes no options", () => {
  assert.deepEqual([...VERSION_ARGS], ["version"]);
});

test("the environment is an allow list plus the forced switches, exactly", () => {
  const hostile = {
    PATH: "/usr/bin",
    HOME: "/home/a",
    LANG: "en_US.UTF-8",
    SPELLWARDEN_ORG: "acme",
    SPELLWARDEN_API_KEY: "swk_" + "x".repeat(40),
    SPELLWARDEN_ID_TOKEN: "jwt",
    SPELLWARDEN_MODEL_KEY: "k",
    SPELLWARDEN_WORKSTATION_KEY: "k",
    SPELLWARDEN_API_URL: "https://elsewhere.example",
    SPELLWARDEN_PROBE: "true",
    SPELLWARDEN_OSV: "true",
    SPELLWARDEN_ADVISORIES_LIVE: "true",
    SPELLWARDEN_UPLOAD: "true",
    SPELLWARDEN_TELEMETRY: "on",
    DO_NOT_TRACK: "0",
    HTTPS_PROXY: "http://proxy.example:3128",
    https_proxy: "http://proxy.example:3128",
    ALL_PROXY: "x",
    CI: "true",
    GITHUB_ACTIONS: "true",
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://token.example",
    GITLAB_CI: "true",
    PYTHONPATH: "/evil",
    PYTHONSTARTUP: "/evil.py",
    GIT_DIR: "/elsewhere",
    LD_PRELOAD: "/evil.so",
  };
  assert.deepEqual(buildScanEnv(hostile), {
    PATH: "/usr/bin",
    HOME: "/home/a",
    LANG: "en_US.UTF-8",
    SPELLWARDEN_TELEMETRY: "off",
    DO_NOT_TRACK: "1",
    SPELLWARDEN_PROBE: "false",
    SPELLWARDEN_PROBE_PRIVATE: "false",
    SPELLWARDEN_OSV: "false",
    SPELLWARDEN_ADVISORIES_LIVE: "false",
    SPELLWARDEN_UPLOAD: "false",
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
    PYTHONDONTWRITEBYTECODE: "1",
    NO_COLOR: "1",
    NoDefaultCurrentDirectoryInExePath: "1",
    GIT_ALLOW_PROTOCOL: "none",
    GIT_NO_LAZY_FETCH: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.fsmonitor",
    GIT_CONFIG_VALUE_0: "false",
    GIT_CONFIG_KEY_1: "protocol.allow",
    GIT_CONFIG_VALUE_1: "never",
  });
});

test("git may not connect, fetch, prompt or start a monitor, even when the parent environment says otherwise", () => {
  const env = buildScanEnv({ PATH: "/usr/bin", GIT_ALLOW_PROTOCOL: "https", GIT_NO_LAZY_FETCH: "0", GIT_TERMINAL_PROMPT: "1", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.sshCommand", GIT_CONFIG_VALUE_0: "evil" });
  assert.equal(env["GIT_ALLOW_PROTOCOL"], "none");
  assert.equal(env["GIT_NO_LAZY_FETCH"], "1");
  assert.equal(env["GIT_TERMINAL_PROMPT"], "0");
  assert.equal(env["GIT_CONFIG_KEY_0"], "core.fsmonitor");
});

test("Windows never searches the current directory for a program", () => {
  assert.equal(buildScanEnv({})["NoDefaultCurrentDirectoryInExePath"], "1");
});

test("the scan names its folder by an absolute path and is never started with the folder as current directory", () => {
  assert.equal(args60(ROOT, 60)[1], ROOT);
  assert.ok(!args60(ROOT, 60).includes("."));
});

test("the scanner needs 1.36.0", () => {
  assert.equal(MIN_SCANNER_VERSION, "1.36.0");
});

test("Windows variable names are matched whatever their case, and keep their own case", () => {
  const env = buildScanEnv({ Path: "C:\\Windows", SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\a", HTTPS_PROXY: "x" });
  assert.equal(env["Path"], "C:\\Windows");
  assert.equal(env["SystemRoot"], "C:\\Windows");
  assert.equal(env["USERPROFILE"], "C:\\Users\\a");
  assert.equal(env["HTTPS_PROXY"], undefined);
});

test("the forced switches name no credential or address", () => {
  for (const [name, value] of Object.entries(FORCED_ENV)) {
    assert.ok(name.startsWith("GIT_CONFIG_") || !/KEY|TOKEN|ORG|URL/.test(name), name);
    assert.ok(!/^https?:/i.test(value), value);
  }
});
