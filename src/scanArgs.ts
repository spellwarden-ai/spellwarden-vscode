// What the scanner is started with. Nothing leaves the machine: every network option is switched off by flag AND by
// environment variable, so neither a settings file in the workspace (probe, osv, connected, telemetry) nor the user's
// own environment (SPELLWARDEN_ORG, SPELLWARDEN_API_KEY, proxies, CI variables) can switch one on. The extension makes
// no network call itself. The unit tests pin the exact list below.

export const MIN_SCANNER_VERSION = "1.31.0";

/** The scan: the folder is the current directory, the report is JSON on stdout, findings never change the exit code. */
export function buildScanArgs(timeLimitSeconds: number): string[] {
  return [
    "scan",
    ".",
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
  SPELLWARDEN_UPLOAD: "false",
  PYTHONUTF8: "1",
  PYTHONIOENCODING: "utf-8",
  PYTHONDONTWRITEBYTECODE: "1",
  NO_COLOR: "1",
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
