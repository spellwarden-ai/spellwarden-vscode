// Starts a real VS Code (downloaded once by @vscode/test-electron), opens a temporary workspace that holds a skill,
// and runs suite.ts inside it. The scanner must be on PATH, or in the folder named by SPELLWARDEN_TEST_SCANNER_DIR.

import { runTests } from "@vscode/test-electron";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, "..", "..", "..");
  const extensionTestsPath = path.resolve(__dirname, "suite");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "spellwarden-it-"));
  const workspace = path.join(temp, "workspace");
  const skill = path.join(workspace, ".claude", "skills", "demo");
  fs.mkdirSync(skill, { recursive: true });
  fs.writeFileSync(path.join(skill, "SKILL.md"), "---\nname: demo\ndescription: Greets the user. Use when asked to say hello.\n---\n\n# Demo\n\nSay hello to the user.\n");

  const env: Record<string, string> = {};
  const scannerDir = process.env["SPELLWARDEN_TEST_SCANNER_DIR"];
  if (scannerDir) {
    env["PATH"] = `${scannerDir}${path.delimiter}${process.env["PATH"] ?? ""}`;
  }
  const launchArgs = [
    workspace,
    "--disable-extensions",
    "--disable-workspace-trust",
    "--disable-gpu",
    "--user-data-dir", path.join(temp, "user-data"),
    "--extensions-dir", path.join(temp, "extensions"),
  ];
  if (process.platform === "linux") {
    launchArgs.push("--no-sandbox");
  }
  try {
    await runTests({
      version: process.env["VSCODE_TEST_VERSION"] ?? "stable",
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs,
      extensionTestsEnv: env,
    });
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
