// What the scanner is started with. Nothing leaves the machine: every network option is switched off by flag AND by
// environment variable, so neither a settings file in the workspace (probe, osv, connected, telemetry) nor the user's
// own environment (SPELLWARDEN_ORG, SPELLWARDEN_API_KEY, proxies, CI variables) can switch one on. The extension makes
// no network call itself. The unit tests pin the exact list below.

// 1.36.0 takes git from absolute PATH directories only and lists files without fetching. The extension keeps its own
// defences as well (neutral working directory, git environment), but never runs an older scanner.
export const MIN_SCANNER_VERSION = "1.36.0";

/**
 * The scan of one folder, named by its absolute path: the scanner is NOT started in the folder (see `neutralCwd` in
 * folderScan.ts), because a program of the workspace could otherwise be found there. The report is JSON on stdout and
 * findings never change the exit code. Paths in the report and the settings file are relative to the scanned folder.
 */
export function buildScanArgs(root: string, timeLimitSeconds: number): string[] {
  return [
    "scan",
    root,
    "--format",
    "json",
    "--fail-on",
    "never",
    "--no-probe",
    "--no-probe-private",
    "--no-osv",
    "--no-upload",
    "--no-telemetry",
    "--no-invite",
    "--time-limit",
    String(clampInt(timeLimitSeconds, 5, 600, 60)),
    "--quiet",
  ];
}

export const VERSION_ARGS: readonly string[] = ["version"];

/** Variables of the parent environment the scanner may see (upper case): what a program needs to start and to find git. */
const PASS_THROUGH = new Set([
  "PATH",
  "PATHEXT",
  "HOME",
  "USER",
  "USERNAME",
  "LOGNAME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "LANG",
  "LANGUAGE",
  "LC_ALL",
  "LC_CTYPE",
]);

/** Set on top of the allowed variables, so that a switch is off even when a flag were ever lost. */
export const FORCED_ENV: Readonly<Record<string, string>> = {
  SPELLWARDEN_TELEMETRY: "off",
  DO_NOT_TRACK: "1",
  SPELLWARDEN_PROBE: "false",
  SPELLWARDEN_PROBE_PRIVATE: "false",
  SPELLWARDEN_OSV: "false",
  // The scanner's live list of advisories, from 1.37.0 on. Only the variable: an older scanner refuses a flag it does not know.
  SPELLWARDEN_ADVISORIES_LIVE: "false",
  SPELLWARDEN_UPLOAD: "false",
  PYTHONUTF8: "1",
  PYTHONIOENCODING: "utf-8",
  PYTHONDONTWRITEBYTECODE: "1",
  NO_COLOR: "1",
  // Windows: never look for a program in the current directory.
  NoDefaultCurrentDirectoryInExePath: "1",
  // git, which the scanner starts to list files, may not connect, prompt or fetch, whatever the repository's own
  // .git/config says; and a repository's configuration may not start a file system monitor.
  GIT_ALLOW_PROTOCOL: "none",
  GIT_NO_LAZY_FETCH: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "core.fsmonitor",
  GIT_CONFIG_VALUE_0: "false",
  GIT_CONFIG_KEY_1: "protocol.allow",
  GIT_CONFIG_VALUE_1: "never",
};

/**
 * The environment of the scanner: an allow list of the parent's variables, then the forced ones. Everything else is
 * left out: credentials of connected mode, proxy settings, CI markers, Python path overrides.
 */
export function buildScanEnv(parent: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(parent)) {
    if (typeof value === "string" && PASS_THROUGH.has(name.toUpperCase())) {
      env[name] = value;
    }
  }
  for (const [name, value] of Object.entries(FORCED_ENV)) {
    env[name] = value;
  }
  return env;
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}
