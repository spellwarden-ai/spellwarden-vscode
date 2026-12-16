// Finding the scanner. The setting `spellwarden.scannerPath` (machine scope: a workspace cannot set it) wins; else
// `spellwarden` is looked for on PATH, here, without a shell. Nothing is installed. A program inside a workspace folder
// (by its path, or by where a link leads) is never used from PATH: a repository could put one there.

import * as nodePath from "node:path";
import { relativeInside, type Platform } from "./paths";

export const INSTALL_COMMAND = "pipx install spellwarden";
export const UPGRADE_COMMAND = "pipx upgrade spellwarden";

export type Located =
  | { ok: true; path: string }
  | { ok: false; reason: "not_found" | "bad_setting" | "in_workspace"; detail: string };

export interface LocateOptions {
  setting: string;
  env: Readonly<Record<string, string | undefined>>;
  platform: Platform;
  /** An existing regular file that this user can run (on Windows: a file). */
  isExecutable: (path: string) => Promise<boolean>;
  /** The absolute paths of the workspace folders. */
  workspaceFolders: readonly string[];
  /** Where a path really leads, links resolved; the path itself when it cannot be resolved. */
  realPath: (path: string) => Promise<string>;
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
    if (!(await options.isExecutable(setting))) {
      return { ok: false, reason: "bad_setting", detail: "spellwarden.scannerPath names a file that does not exist or cannot be run." };
    }
    return { ok: true, path: setting };
  }
  const pathVariable = envValue(options.env, "PATH", options.platform) ?? "";
  const delimiter = options.platform === "win32" ? ";" : ":";
  const names = options.platform === "win32" ? ["spellwarden.exe", "spellwarden.com"] : ["spellwarden"];
  let refused: string | undefined;
  // A folder opened through a link is the workspace under both of its names.
  const folders = [...new Set([...options.workspaceFolders, ...(await Promise.all(options.workspaceFolders.map(options.realPath)))])];
  for (const directory of pathVariable.split(delimiter)) {
    const trimmed = directory.trim().replace(/^"(.*)"$/, "$1");
    // A relative PATH entry would make the answer depend on the working directory.
    if (trimmed === "" || !lib.isAbsolute(trimmed)) {
      continue;
    }
    for (const name of names) {
      const candidate = lib.join(trimmed, name);
      if (!(await options.isExecutable(candidate))) {
        // Not a file, or not runnable: look further along PATH.
        continue;
      }
      const real = await options.realPath(candidate);
      const inside = folders.some(
        (folder) => relativeInside(folder, candidate, options.platform) !== undefined || relativeInside(folder, real, options.platform) !== undefined,
      );
      if (inside) {
        refused ??= candidate;
        continue;
      }
      return { ok: true, path: candidate };
    }
  }
  if (refused !== undefined) {
    return {
      ok: false,
      reason: "in_workspace",
      detail: `The only spellwarden found is inside a folder of this workspace (${refused}), and a repository could have put it there, so it is not used. Install the scanner outside the workspace, or set spellwarden.scannerPath in your user settings.`,
    };
  }
  return { ok: false, reason: "not_found", detail: "spellwarden was not found on PATH." };
}

/**
 * `env` with a PATH that holds no folder of the workspace: relative entries go, and so does an entry that lies inside a
 * workspace folder, by its path or by where a link leads, or whose `git` does. The scanner takes git from PATH, and a git
 * that a repository brought (an activated `.venv/bin`, `node_modules/.bin`) would run, and could hide files from the scan.
 */
export async function withoutWorkspacePath(options: Pick<LocateOptions, "env" | "platform" | "workspaceFolders" | "realPath">): Promise<Record<string, string | undefined>> {
  const { platform, realPath } = options;
  const lib = platform === "win32" ? nodePath.win32 : nodePath.posix;
  const delimiter = platform === "win32" ? ";" : ":";
  const folders = [...new Set([...options.workspaceFolders, ...(await Promise.all(options.workspaceFolders.map(realPath)))])];
  const inside = (path: string): boolean => folders.some((folder) => relativeInside(folder, path, platform) !== undefined);
  const env: Record<string, string | undefined> = { ...options.env };
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || name.toUpperCase() !== "PATH") {
      continue;
    }
    const kept: string[] = [];
    for (const entry of value.split(delimiter)) {
      const directory = entry.trim().replace(/^"(.*)"$/, "$1");
      if (directory === "" || !lib.isAbsolute(directory)) {
        continue;
      }
      const git = lib.join(directory, platform === "win32" ? "git.exe" : "git");
      const places = [lib.normalize(directory), await realPath(directory), await realPath(git)];
      if (!places.some(inside)) {
        kept.push(entry);
      }
    }
    env[name] = kept.join(delimiter);
  }
  return env;
}
