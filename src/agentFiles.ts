// Which files make the extension scan when they change outside the editor (triggers.ts). The list follows the "What a scan reads" table of the scanner's README: skills,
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

/** True when any part of the path is a folder the scanner never enters (.git, node_modules, virtual environments). */
export function isSkippedPath(relative: string): boolean {
  return relative.toLowerCase().split("/").some((segment) => SKIPPED_SEGMENTS.has(segment));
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

const FRAMEWORK_SOURCE = /\.(?:py|ipynb|js|mjs|cjs|jsx|ts|mts|cts|tsx)$/i;
const FRAMEWORK_MANIFESTS: ReadonlySet<string> = new Set([
  "pyproject.toml", "pipfile", "uv.lock", "poetry.lock", "pipfile.lock", "package.json", "package-lock.json", "npm-shrinkwrap.json",
  "yarn.lock", "pnpm-lock.yaml",
]);
const FRAMEWORK_WORDS = /langchain|openai[-_]agents|@openai\/agents|agents\.mcp|MultiServerMCPClient|MCPAdapter|MCPServerStdio|MCPServerSse|MCPServerStreamableHttp|HostedMCPTool/i;

/** A source file the scanner reads for MCP servers declared through an agent framework (its README: "MCP server in framework code"). */
export function isFrameworkSourcePath(relative: string): boolean {
  const segments = relative.toLowerCase().split("/").filter((s) => s !== "");
  return segments.length > 0 && !inSkippedFolder(segments) && FRAMEWORK_SOURCE.test(segments[segments.length - 1] ?? "");
}

/** A manifest or lock file whose text names a framework puts its directory in the scan. `requirements*.txt` too. */
export function isFrameworkManifestPath(relative: string): boolean {
  const segments = relative.toLowerCase().split("/").filter((s) => s !== "");
  const name = segments[segments.length - 1] ?? "";
  return segments.length > 0 && !inSkippedFolder(segments) && (FRAMEWORK_MANIFESTS.has(name) || /^requirements.*\.txt$/.test(name));
}

/** True when the text names one of the frameworks, so a save of the file may change what a scan finds. */
export function mentionsMcpFramework(text: string): boolean {
  return FRAMEWORK_WORDS.test(text);
}

/**
 * True when a file lies inside a skill or a plugin: some folder from its own up to the workspace folder holds a SKILL.md
 * or a `.claude-plugin/plugin.json`. Every file below a skill's folder is part of the skill, and a plugin manifest can name
 * any file of its folder as hooks, servers, commands or agents. `listFolder` returns the entry names of a folder; a failure
 * counts as "no".
 */
export async function isPackageMember(
  relative: string,
  listFolder: (relativeFolder: string) => Promise<readonly string[]>,
): Promise<boolean> {
  const segments = relative.split("/").filter((s) => s !== "");
  if (segments.length === 0 || inSkippedFolder(segments.map((s) => s.toLowerCase()))) {
    return false;
  }
  const holds = async (folder: string, name: string): Promise<string | undefined> => {
    try {
      return (await listFolder(folder)).find((entry) => entry.toLowerCase() === name);
    } catch {
      return undefined;
    }
  };
  for (let depth = segments.length - 1; depth >= 0 && segments.length - depth <= 16; depth -= 1) {
    const folder = segments.slice(0, depth).join("/");
    if ((await holds(folder, "skill.md")) !== undefined) {
      return true;
    }
    const manifests = await holds(folder, ".claude-plugin");
    if (manifests !== undefined && (await holds(folder === "" ? manifests : `${folder}/${manifests}`, "plugin.json")) !== undefined) {
      return true;
    }
  }
  return false;
}
