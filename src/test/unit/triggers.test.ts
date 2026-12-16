import { test } from "node:test";
import * as assert from "node:assert/strict";
import { ShownPaths, startsScan, type Change, type ChangeKind } from "../../triggers";

const FOLDERS: Record<string, string[]> = {
  "": ["agent.py", "plugin", "skills", "src"],
  "plugin": [".claude-plugin", "cfg"],
  "plugin/.claude-plugin": ["plugin.json"],
  "plugin/cfg": ["my-hooks.json"],
  "skills/a": ["SKILL.md", "run.sh"],
  "src": ["app.ts"],
};

function change(kind: ChangeKind, relative: string, over: Partial<Change> = {}): Change {
  return {
    kind,
    relative,
    shown: new ShownPaths(),
    isDirectory: async () => false,
    listFolder: async (folder) => {
      const names = FOLDERS[folder];
      if (names === undefined) {
        throw new Error("no such folder");
      }
      return names;
    },
    readText: async () => "print('hello')\n",
    ...over,
  };
}

test("a save in the editor always starts a scan, whatever the file is and says", async () => {
  for (const path of ["agent.py", "plugin/cfg/my-hooks.json", "README.md", "notes.txt", "node_modules/x/a.js"]) {
    assert.equal(await startsScan(change("save", path)), true, path);
  }
});

test("a change outside the editor starts one for the kinds of file the scanner reads", async () => {
  for (const path of ["AGENTS.md", ".mcp.json", "skills/a/run.sh", "plugin/cfg/my-hooks.json", "pyproject.toml", "svc/requirements.txt"]) {
    assert.equal(await startsScan(change("change", path)), true, path);
    assert.equal(await startsScan(change("delete", path)), true, `${path} deleted`);
  }
  assert.equal(await startsScan(change("change", "src/app.ts", { readText: async () => 'import { MCPServerStdio } from "@openai/agents"' })), true);
  assert.equal(await startsScan(change("create", "moved", { isDirectory: async () => true })), true);
});

test("a change outside the editor starts none for other files", async () => {
  for (const path of ["src/app.ts", "README.md", "src/dev.log", "node_modules/x/SKILL.md", ".git/index"]) {
    assert.equal(await startsScan(change("change", path)), false, path);
  }
});

test("a change outside the editor to any file inside a folder where a finding is shown starts one", async () => {
  const shown = new ShownPaths(["src/agent.py"]);
  for (const path of ["src/agent.py", "src/app.ts", "src/deep/data.bin"]) {
    assert.equal(await startsScan(change("change", path, { shown })), true, path);
  }
  assert.equal(await startsScan(change("change", "srcs/app.ts", { shown })), false);
  assert.equal(await startsScan(change("change", "other.txt", { shown })), false);
  assert.equal(await startsScan(change("change", "src/node_modules/x/a.js", { shown })), false);
  assert.equal(await startsScan(change("change", "anything/at/all.txt", { shown: new ShownPaths(["AGENTS.md"]) })), true, "the workspace folder itself");
});

test("a deleted folder that held a shown file starts one, at any depth and in any letter case", async () => {
  const shown = new ShownPaths(["Old/Skills/a/SKILL.md"]);
  for (const path of ["old", "old/skills", "old/skills/a"]) {
    assert.equal(await startsScan(change("delete", path, { shown })), true, path);
  }
});
