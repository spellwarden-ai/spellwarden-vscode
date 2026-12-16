import { test } from "node:test";
import * as assert from "node:assert/strict";
import { buildScanArgs, buildScanEnv, FORCED_ENV, VERSION_ARGS } from "../../scanArgs";

test("the scan argument list is exactly this, with every network option off", () => {
  assert.deepEqual(buildScanArgs(60), [
    "scan", ".",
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
    SPELLWARDEN_UPLOAD: "false",
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
    PYTHONDONTWRITEBYTECODE: "1",
    NO_COLOR: "1",
  });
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
    assert.ok(!/KEY|TOKEN|ORG|URL/.test(name), name);
    assert.ok(!/^https?:/i.test(value), value);
  }
});
