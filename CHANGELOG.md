# Changelog

## 0.1.0

First release.

- Runs the local Spellwarden scanner when agent content is saved, created or deleted, when a folder is opened, and on the command Spellwarden: Scan the workspace, and shows the findings as diagnostics with severity, the rule id linked to its page and the fix sentence of the report.
- A status bar item shows the state: scanning, no findings, findings, incomplete, scan failed or scanner missing.
- Nothing leaves the machine: the scanner is started with every network option off and telemetry off, by flag and by environment, with an allow-listed environment. The extension makes no network call.
- The scanner is never installed by the extension. When it is missing or older than 1.36.0, the extension says so once and shows `pipx install spellwarden`. The path setting is machine-scoped.
- Disabled in an untrusted workspace and in a virtual one. The scanner is started without a shell, with an argument array and a time limit; its report is read as untrusted data with size bounds; paths are checked to be inside the folder; messages are plain text.
- Exit code 2 or a file the scanner could not read shows "incomplete" with what was not read and the way out. A scan that is cancelled, times out or crashes keeps the earlier findings.
- Debounced saves, one scan at a time per folder, multi-root workspaces, Windows paths, cancellation.
- The scanner is started in a folder of the extension's own storage with the scanned folder as an argument, with `NoDefaultCurrentDirectoryInExePath=1`, and git is told not to connect, fetch, prompt or start a monitor. A `spellwarden` inside a workspace folder is never used from PATH, and a file on PATH that cannot be run does not hide a working one.
- A finished scan that left something out (notices of the scanner, or `exclude`, `include` or `instructions: false` in the repository's settings) says "parts left out" and names them. A scan that stopped on a settings error or a crash keeps the earlier findings, marked as from an earlier scan.
- Scans also run for files written from outside the editor, deleted skill folders, and framework code that declares an MCP server; a folder is always scanned when it is opened.
- Each workspace folder keeps its own diagnostics. Text from a repository cannot become a link in the scan log.
