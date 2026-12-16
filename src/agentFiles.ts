// Which files make the extension scan. The list follows the "What a scan reads" table of the scanner's README: skills,
// instruction files, MCP and agent configuration, plugins, hooks and agent cards, plus the scanner's own settings and
// baseline, which change what a scan reports. Matching is on the path relative to the workspace folder, whatever its
// case (the scanner matches that way too), at any depth. A match that the scanner would not read costs one extra scan;
// a miss would hide a finding, so the list errs wide.

const FILE_ENDINGS: readonly string[] = [
  "skill.md",
  "agents.md",
  "claude.md",
  "gemini.md",
  "agent.md",
  "agents.override.md",
  "agents.local.md",
  "claude.local.md",
  "agent-card.json",
  ".well-known/agent.json",
  ".mcp.json",
  ".vscode/mcp.json",
  ".cursor/mcp.json",
  ".devin/mcp_config.json",
  ".devin/mcp_config.local.json",
  ".github/mcp.json",
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".codex/config.toml",
  ".gemini/settings.json",
  ".codex/hooks.json",
  ".cursor/hooks.json",
  ".windsurf/hooks.json",
  ".devin/hooks.v1.json",
  ".github/copilot/settings.json",
  ".github/copilot/settings.local.json",
  ".devin/config.json",
  ".devin/config.local.json",
  ".claude-plugin/marketplace.json",
  ".claude-plugin/plugin.json",
  "hooks/hooks.json",
  ".github/copilot-instructions.md",
  ".cursorrules",
  ".windsurfrules",
  ".windsurf/global_rules.md",
  ".devin/global_rules.md",
  ".spellwarden/config.yml",
  ".spellwarden/baseline.yml",
];

/** Folders whose Markdown (or .mdc, or .json for hooks) is read, at every depth below them. */
const FOLDERS: readonly { folder: string; extensions: readonly string[] }[] = [
  { folder: ".cursor/rules/", extensions: [".mdc", ".md"] },
  { folder: ".windsurf/rules/", extensions: [".md"] },
  { folder: ".devin/rules/", extensions: [".md"] },
  { folder: ".claude/rules/", extensions: [".md"] },
  { folder: ".claude/commands/", extensions: [".md"] },
  { folder: ".claude/agents/", extensions: [".md"] },
  { folder: ".claude/output-styles/", extensions: [".md"] },
  { folder: ".github/agents/", extensions: [".md"] },
  { folder: ".github/instructions/", extensions: [".md"] },
  { folder: ".github/hooks/", extensions: [".json"] },
  { folder: ".cursor/agents/", extensions: [".md"] },
  { folder: ".codex/agents/", extensions: [".md"] },
  { folder: ".gemini/agents/", extensions: [".md"] },
  { folder: ".devin/agents/", extensions: [".md"] },
  { folder: ".agents/agents/", extensions: [".md"] },
  // The commands and agents of a local plugin directory.
  { folder: "commands/", extensions: [".md"] },
  { folder: "agents/", extensions: [".md"] },
];

const SKIPPED_SEGMENTS: ReadonlySet<string> = new Set([".git", "node_modules", ".venv", "venv", "__pycache__"]);

function inSkippedFolder(segments: readonly string[]): boolean {
  return segments.slice(0, -1).some((segment) => SKIPPED_SEGMENTS.has(segment));
}

/** `relative` is the path inside the workspace folder, with forward slashes. */
export function isAgentContentPath(relative: string): boolean {
  const lower = relative.toLowerCase();
  const segments = lower.split("/").filter((s) => s !== "");
  if (segments.length === 0 || inSkippedFolder(segments)) {
    return false;
  }
  const path = segments.join("/");
  for (const ending of FILE_ENDINGS) {
    if (path === ending || path.endsWith(`/${ending}`)) {
      return true;
    }
  }
  for (const { folder, extensions } of FOLDERS) {
    const inside = path.startsWith(folder) || path.includes(`/${folder}`);
    if (inside && extensions.some((extension) => path.endsWith(extension))) {
      return true;
    }
  }
  return false;
}

/** The patterns for a file system watcher: the same list as globs. Events it reports are filtered again by isAgentContentPath. */
export const WATCH_GLOB: string = `**/{${[
  ...FILE_ENDINGS.map((ending) => ending),
  ...FOLDERS.map(({ folder }) => `${folder}**`),
  "SKILL.md",
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "AGENT.md",
  "AGENTS.override.md",
  "AGENTS.local.md",
  "CLAUDE.local.md",
  ".cursorrules",
  ".windsurfrules",
].join(",")}}`;

/**
 * True when a file lies inside a skill: some folder from its own up to the workspace folder holds a SKILL.md. Every
 * file below a skill's folder is part of the skill, so saving a script of a skill scans the skill. `listFolder` returns
 * the entry names of a folder; a failure counts as "no".
 */
export async function isSkillMember(
  relative: string,
  listFolder: (relativeFolder: string) => Promise<readonly string[]>,
): Promise<boolean> {
  const segments = relative.split("/").filter((s) => s !== "");
  if (segments.length === 0 || inSkippedFolder(segments.map((s) => s.toLowerCase()))) {
    return false;
  }
  for (let depth = segments.length - 1; depth >= 0 && segments.length - depth <= 16; depth -= 1) {
    const folder = segments.slice(0, depth).join("/");
    let names: readonly string[];
    try {
      names = await listFolder(folder);
    } catch {
      continue;
    }
    if (names.some((name) => name.toLowerCase() === "skill.md")) {
      return true;
    }
  }
  return false;
}
