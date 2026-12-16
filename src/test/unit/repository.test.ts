import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { MAX_WAIT_MS } from "../../scheduler";

const root = path.resolve(__dirname, "..", "..", "..");
// A checkout on Windows may write CRLF.
const read = (file: string): string => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");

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
  assert.match(publish, /\n  package:\n\s+needs: unit\n/);
  assert.match(publish, /\n  integration:\n\s+needs: package\n/);
  assert.match(publish, /\n  publish:\n\s+needs: \[package, integration\]\n/);
  assert.match(publish, /vscode-marketplace/);
  assert.match(publish, /--oidc/);
  assert.doesNotMatch(publish, /VSCE_PAT|secrets\./);
  assert.doesNotMatch(publish, /macos/i);
});

test("only a commit of main is published, and the package is built once, tested and published as the same file", () => {
  const publish = read(".github/workflows/publish-vscode.yml");
  const job = (name: string): string => new RegExp(`\\n  ${name}:\\n((?:    .*\\n|\\n)*)`).exec(`${publish}\n`)?.[1] ?? "";
  assert.match(job("package"), /fetch-depth: 0/);
  assert.match(job("package"), /git merge-base --is-ancestor HEAD refs\/remotes\/origin\/main/);
  assert.equal(publish.match(/vsce package/g)?.length, 1, "built once");
  assert.match(job("package"), /vsce package/);
  for (const name of ["integration", "publish"]) {
    assert.match(job(name), /download-artifact@/, name);
    assert.match(job(name), /\$\{SHA256\}  spellwarden-\$\{VERSION\}\.vsix" \| sha256sum --check --strict -/, name);
    assert.match(job(name), /SHA256: \$\{\{ needs\.package\.outputs\.sha256 \}\}/, name);
  }
  assert.equal(job("integration").match(/SPELLWARDEN_TEST_VSIX: spellwarden-/g)?.length, 2, "on both systems");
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

test("the README says where the scanner runs, and lists what a scan can leave out under the name the tooltip uses", () => {
  const readme = read("README.md");
  assert.doesNotMatch(readme, /in the folder it scans, and nothing else|spellwarden scan \. /);
  assert.match(readme, /spellwarden scan <folder> --format json --fail-on never/);
  assert.match(readme, /\n## What a scan can leave out\n/);
  assert.doesNotMatch(readme, /"Everything was read" appears/);
});

test("the extension asks only whether the scanner's settings file exists, and never reads it", () => {
  for (const file of ["extension.ts", "folderScan.ts", "notices.ts", "model.ts", "earlier.ts"]) {
    const source = read(`src/${file}`);
    assert.doesNotMatch(source, /settingsLeaveOut|readSettings/, file);
    assert.doesNotMatch(source, /(?:readFile|fs\.open)\([^)]*config\.yml/, file);
  }
});

test("the delay setting cannot be set above the longest wait", () => {
  const manifest = JSON.parse(read("package.json")) as { contributes: { configuration: { properties: Record<string, { maximum?: number }> } } };
  assert.equal(manifest.contributes.configuration.properties["spellwarden.debounceMs"]?.maximum, MAX_WAIT_MS);
});
