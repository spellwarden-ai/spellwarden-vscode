// Which change starts a scan. A save in the editor always does, for every folder that holds the file: saves happen at human
// speed, and any file may matter (one that a plugin manifest names, source code that no longer declares a server). A change
// made outside the editor can come thousands at a time (a build, a checkout), so it does only for the kinds of file the
// scanner reads and for any file inside a folder where a finding is shown.

import { isAgentContentPath, isFrameworkManifestPath, isFrameworkSourcePath, isPackageMember, isSkippedPath, mentionsMcpFramework } from "./agentFiles";

export type ChangeKind = "save" | "create" | "change" | "delete";

/** The paths with a finding or an unread mark in one folder, as a set that answers quickly. Case is ignored. */
export class ShownPaths {
  private readonly files = new Set<string>();
  private readonly folders = new Set<string>();
  /** Every folder above a shown file: deleting one takes the file with it. */
  private readonly above = new Set<string>();

  /** Paths relative to the workspace folder, with forward slashes. */
  constructor(paths: Iterable<string> = []) {
    for (const path of paths) {
      const lower = path.toLowerCase();
      this.files.add(lower);
      const own = parentOf(lower);
      this.folders.add(own);
      for (let folder = own; folder !== "" && !this.above.has(folder); folder = parentOf(folder)) {
        this.above.add(folder);
      }
    }
  }

  /** True when the path is a shown file or a folder that holds one. */
  isOrHolds(relative: string): boolean {
    const lower = relative.toLowerCase();
    return this.files.has(lower) || this.above.has(lower);
  }

  /** True when the path lies, at any depth, inside a folder with a shown file directly in it. */
  isBeside(relative: string): boolean {
    for (let path = relative.toLowerCase(); path !== ""; ) {
      path = parentOf(path);
      if (this.folders.has(path)) {
        return true;
      }
    }
    return false;
  }
}

function parentOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? "" : path.slice(0, cut);
}

export interface Change {
  kind: ChangeKind;
  /** The path inside the workspace folder, with forward slashes. */
  relative: string;
  shown: ShownPaths;
  isDirectory: () => Promise<boolean>;
  listFolder: (relativeFolder: string) => Promise<readonly string[]>;
  /** The text of the file, or undefined when it is gone, no file, or large. */
  readText: () => Promise<string | undefined>;
}

export async function startsScan(change: Change): Promise<boolean> {
  const { kind, relative, shown } = change;
  if (kind === "save" || shown.isOrHolds(relative)) {
    return true;
  }
  if (isSkippedPath(relative)) {
    return false;
  }
  if (isAgentContentPath(relative) || isFrameworkManifestPath(relative) || shown.isBeside(relative)) {
    return true;
  }
  // A folder that appears (a skill copied or moved in) may hold agent content; one that merely changes does not say more.
  if (kind === "create" && (await change.isDirectory())) {
    return true;
  }
  if (await isPackageMember(relative, change.listFolder)) {
    return true;
  }
  if (kind !== "delete" && isFrameworkSourcePath(relative)) {
    const text = await change.readText();
    return text !== undefined && mentionsMcpFramework(text);
  }
  return false;
}
