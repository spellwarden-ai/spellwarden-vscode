// Checks what the package would hold (vsce's own file list): the manifest, the licence, the changelog, the readme, the
// icon and the compiled extension, and nothing else. No tests, no sources, no maps, no node_modules. Run after a build.
"use strict";
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const vsce = path.join(root, "node_modules", "@vscode", "vsce", "vsce");
const result = spawnSync(process.execPath, [vsce, "ls", "--no-dependencies"], { cwd: root, encoding: "utf8", shell: false });
if (result.status !== 0) {
  console.error(result.stderr || result.stdout);
  process.exit(1);
}
const listed = result.stdout.split(/\r?\n/).map((l) => l.trim().replace(/\\/g, "/")).filter(Boolean);
const fixed = new Set(["package.json", "LICENSE", "CHANGELOG.md", "README.md", "icon.png"]);
const problems = [];
for (const file of listed) {
  if (!(fixed.has(file) || /^out\/[A-Za-z0-9_-]+\.js$/.test(file))) {
    problems.push(`unexpected file in the package: ${file}`);
  }
}
for (const need of ["package.json", "LICENSE", "CHANGELOG.md", "README.md", "icon.png", "out/extension.js"]) {
  if (!listed.includes(need)) {
    problems.push(`missing from the package: ${need}`);
  }
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
if (manifest.dependencies && Object.keys(manifest.dependencies).length > 0) {
  problems.push("the extension has a runtime dependency");
}
if (!manifest.capabilities || manifest.capabilities.untrustedWorkspaces.supported !== false) {
  problems.push("the extension must be disabled in an untrusted workspace");
}
const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
if (!new RegExp(`^## ${manifest.version.replace(/\./g, "\\.")}\\b`, "m").test(changelog)) {
  problems.push(`CHANGELOG.md has no entry for ${manifest.version}`);
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: ${listed.length} files\n${listed.join("\n")}`);
