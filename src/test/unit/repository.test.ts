import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

const root = path.resolve(__dirname, "..", "..", "..");
const read = (file: string): string => fs.readFileSync(path.join(root, file), "utf8");

test("the integration job on Windows hands VS Code a Windows path, not a Git Bash path", () => {
  const ci = read(".github/workflows/ci.yml");
  assert.match(ci, /cygpath -w/);
  const publish = read(".github/workflows/publish-vscode.yml");
  assert.match(publish, /cygpath -w/);
});

test("the publish workflow runs on a v* tag only, never by hand, and publishes after the tests of both systems", () => {
  const publish = read(".github/workflows/publish-vscode.yml");
  assert.doesNotMatch(publish, /workflow_dispatch/);
  assert.match(publish, /tags: \["v\*"\]/);
  assert.match(publish, /unit:\n/);
  assert.match(publish, /integration:\n/);
  assert.match(publish, /ubuntu-24\.04, windows-2025/);
  assert.match(publish, /package:\n\s+needs: \[unit, integration\]/);
  assert.match(publish, /publish:\n\s+needs: package/);
  assert.match(publish, /vscode-marketplace/);
  assert.match(publish, /--oidc/);
  assert.doesNotMatch(publish, /VSCE_PAT|secrets\./);
  assert.doesNotMatch(publish, /macos/i);
});

test("every action is pinned by a commit SHA", () => {
  for (const file of [".github/workflows/ci.yml", ".github/workflows/publish-vscode.yml"]) {
    for (const line of read(file).split("\n").filter((l) => /^\s+uses:/.test(l))) {
      assert.match(line, /@[0-9a-f]{40}\s+#/, `${file}: ${line}`);
    }
  }
});

test("the scanner CI installs is the minimum the extension needs", () => {
  const input = read("tools/scanner-requirements.in");
  assert.match(input, /^spellwarden==1\.36\.0$/m);
  assert.match(read("tools/scanner-requirements.txt"), /^spellwarden==1\.36\.0 /m);
});

test("the README says what the scanner does with connected: required: true in a local run", () => {
  const readme = read("README.md");
  assert.doesNotMatch(readme, /its scan is shown as incomplete, with that reason/);
  assert.match(readme, /read and ignored/);
  assert.match(readme, /1\.36\.0/);
});
