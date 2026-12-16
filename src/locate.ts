// Finding the scanner. The setting `spellwarden.scannerPath` (machine scope: a workspace cannot set it) wins; else
// `spellwarden` is looked for on PATH, here, without a shell. Nothing is installed.

import * as nodePath from "node:path";
import type { Platform } from "./paths";

export const INSTALL_COMMAND = "pipx install spellwarden";
export const UPGRADE_COMMAND = "pipx upgrade spellwarden";

export type Located = { ok: true; path: string } | { ok: false; reason: "not_found" | "bad_setting"; detail: string };

export interface LocateOptions {
  setting: string;
  env: Readonly<Record<string, string | undefined>>;
  platform: Platform;
  isFile: (path: string) => Promise<boolean>;
}

function envValue(env: Readonly<Record<string, string | undefined>>, name: string, platform: Platform): string | undefined {
  if (platform !== "win32") {
    return env[name];
  }
  const key = Object.keys(env).find((k) => k.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

export async function locateScanner(options: LocateOptions): Promise<Located> {
  const lib = options.platform === "win32" ? nodePath.win32 : nodePath.posix;
  const setting = options.setting.trim();
  if (setting !== "") {
    if (!lib.isAbsolute(setting)) {
      return { ok: false, reason: "bad_setting", detail: "spellwarden.scannerPath must be a full path." };
    }
    if (options.platform === "win32" && !/\.(exe|com)$/i.test(setting)) {
      // A .cmd or .bat file needs a shell, and the scanner is never started with one.
      return { ok: false, reason: "bad_setting", detail: "spellwarden.scannerPath must name a .exe file on Windows." };
    }
    if (!(await options.isFile(setting))) {
      return { ok: false, reason: "bad_setting", detail: "spellwarden.scannerPath names a file that does not exist." };
    }
    return { ok: true, path: setting };
  }
  const pathVariable = envValue(options.env, "PATH", options.platform) ?? "";
  const delimiter = options.platform === "win32" ? ";" : ":";
  const names = options.platform === "win32" ? ["spellwarden.exe", "spellwarden.com"] : ["spellwarden"];
  for (const directory of pathVariable.split(delimiter)) {
    const trimmed = directory.trim().replace(/^"(.*)"$/, "$1");
    // A relative PATH entry would make the answer depend on the working directory.
    if (trimmed === "" || !lib.isAbsolute(trimmed)) {
      continue;
    }
    for (const name of names) {
      const candidate = lib.join(trimmed, name);
      if (await options.isFile(candidate)) {
        return { ok: true, path: candidate };
      }
    }
  }
  return { ok: false, reason: "not_found", detail: "spellwarden was not found on PATH." };
}
