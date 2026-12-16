import { test } from "node:test";
import * as assert from "node:assert/strict";
import { isAgentContentPath, isSkillMember, WATCH_GLOB } from "../../agentFiles";

test("the file kinds the scanner reads are recognised, whatever their case and depth", () => {
  const yes = [
    "SKILL.md", "skills/a/SKILL.md", ".claude/skills/a/skill.md", "AGENTS.md", "docs/CLAUDE.md", "GEMINI.md", "AGENT.md", "AGENTS.override.md", "CLAUDE.local.md",
    ".mcp.json", ".vscode/mcp.json", ".cursor/mcp.json", ".github/mcp.json", ".devin/mcp_config.json",
    ".claude/settings.json", ".claude/settings.local.json", ".codex/config.toml", ".gemini/settings.json",
    ".codex/hooks.json", ".cursor/hooks.json", ".windsurf/hooks.json", ".devin/hooks.v1.json", ".github/hooks/pre.json",
    ".github/copilot/settings.json", ".devin/config.json",
    ".claude-plugin/marketplace.json", "plugins/x/.claude-plugin/plugin.json", "plugins/x/hooks/hooks.json",
    ".github/copilot-instructions.md", ".cursorrules", ".windsurfrules", ".cursor/rules/a.mdc", ".windsurf/rules/sub/a.md",
    ".claude/rules/a.md", ".claude/commands/deploy.md", ".claude/agents/r.md", ".github/agents/a.md", ".github/instructions/x.instructions.md",
    ".claude/output-styles/s.md", ".codex/agents/a.md", ".agents/agents/n/AGENT.md", "plugins/x/commands/c.md", "plugins/x/agents/a.md",
    ".well-known/agent-card.json", "public/.well-known/agent-card.json", ".well-known/agent.json", "deploy/agent-card.json",
    ".spellwarden/config.yml", ".spellwarden/baseline.yml", ".Cursor/Rules/x.MDC",
  ];
  for (const path of yes) {
    assert.ok(isAgentContentPath(path), path);
  }
});

test("other files, and files under skipped folders, are not", () => {
  const no = ["README.md", "src/index.ts", "package.json", ".claude/other.txt", "docs/notes.md", ".cursor/rules/a.txt", "node_modules/x/SKILL.md", ".venv/lib/AGENTS.md", ".git/hooks/pre-commit", "", "/"];
  for (const path of no) {
    assert.ok(!isAgentContentPath(path), path);
  }
});

test("the watcher pattern names the same places", () => {
  for (const part of ["SKILL.md", "AGENTS.md", ".mcp.json", ".claude/rules/**", ".github/hooks/**", ".spellwarden/config.yml", "agent-card.json", ".cursorrules"]) {
    assert.ok(WATCH_GLOB.includes(part), part);
  }
  assert.ok(WATCH_GLOB.startsWith("**/{") && WATCH_GLOB.endsWith("}"));
});

test("a file inside a skill is a member, one beside it is not", async () => {
  const folders: Record<string, string[]> = {
    "": ["README.md", "skills"],
    "skills": ["a"],
    "skills/a": ["SKILL.md", "scripts"],
    "skills/a/scripts": ["run.sh"],
    "other": ["x.py"],
  };
  const list = async (folder: string): Promise<readonly string[]> => {
    const names = folders[folder];
    if (names === undefined) {
      throw new Error("no such folder");
    }
    return names;
  };
  assert.equal(await isSkillMember("skills/a/scripts/run.sh", list), true);
  assert.equal(await isSkillMember("skills/a/notes.txt", list), true);
  assert.equal(await isSkillMember("other/x.py", list), false);
  assert.equal(await isSkillMember("README.md", list), false);
  assert.equal(await isSkillMember("node_modules/p/x.js", list), false);
});

test("a skill folder that cannot be listed counts as no", async () => {
  assert.equal(await isSkillMember("a/b/c.txt", async () => { throw new Error("denied"); }), false);
});
