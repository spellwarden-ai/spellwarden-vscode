// Paths from the scanner's report are relative to the scan root. They are untrusted: this module decides, from the text
// alone, whether one stays inside the workspace folder, and joins it. It follows the rules of the platform it is given
// (Windows paths on Windows), so the tests can run both on any machine.

import * as nodePath from "node:path";

export type Platform = "win32" | "posix";

function lib(platform: Platform): nodePath.PlatformPath {
  return platform === "win32" ? nodePath.win32 : nodePath.posix;
}

/**
 * The absolute path of a report path inside `root`, or undefined when the path is empty, absolute, drive-relative, a
 * network path, holds a NUL or a ".." segment, or would leave the root. "." and "" mean the folder itself and give
 * undefined as well: they name no file.
 */
export function resolveInside(root: string, reported: string, platform: Platform): string | undefined {
  if (reported.length === 0 || reported.includes("\0")) {
    return undefined;
  }
  const p = lib(platform);
  const unified = reported.replace(/\\/g, "/");
  if (unified.startsWith("/") || /^[A-Za-z]:/.test(unified)) {
    return undefined;
  }
  const segments = unified.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.length === 0 || segments.includes("..")) {
    return undefined;
  }
  if (platform === "win32" && segments.some((segment) => /[<>:"|?*]/.test(segment))) {
    return undefined;
  }
  const joined = p.join(root, ...segments);
  const relative = p.relative(root, joined);
  if (relative === "" || relative === ".." || relative.startsWith(`..${p.sep}`) || p.isAbsolute(relative)) {
    return undefined;
  }
  return joined;
}

/** The path of a file relative to a folder with forward slashes, or undefined when the file is not inside the folder. */
export function relativeInside(root: string, file: string, platform: Platform): string | undefined {
  const p = lib(platform);
  const relative = p.relative(root, file);
  if (relative === "" || relative === ".." || relative.startsWith(`..${p.sep}`) || p.isAbsolute(relative)) {
    return undefined;
  }
  return relative.split(p.sep).join("/");
}
