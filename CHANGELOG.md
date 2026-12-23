# Changelog

## 0.1.1

- Every notice of the scanner up to 1.46.0 has its own words. A submodule or nested repository that a scan did not enter, new in scanner 1.46.0, is shown as left out, with the way to scan it. One that holds agent content makes the scan incomplete.

## 0.1.0

First release.

- Runs the local Spellwarden scanner when a file is saved, when agent content changes outside the editor, when a folder is opened, and on the command Spellwarden: Scan the workspace, and shows the findings as diagnostics with severity, the rule id linked to its page and the fix sentence of the report.
- A status bar item shows the state: scanning, no open findings, findings, incomplete, scan failed or scanner missing.
- Nothing leaves the machine: the scanner is started with every network option off and telemetry off, by flag and by environment, with an allow-listed environment. The extension makes no network call.
- The scanner is never installed by the extension. When it is missing or older than 1.36.0, the extension says so once and shows `pipx install spellwarden`. The path setting is machine-scoped.
- Disabled in an untrusted workspace and in a virtual one. The scanner is started without a shell, with an argument array and a time limit; its report is read as untrusted data with size bounds; paths are checked to be inside the folder; messages are plain text.
- Exit code 2 or a file the scanner could not read shows "incomplete" with what was not read and the way out. The findings of what was read are shown, and earlier ones stay, marked as from an earlier scan, for what was not judged: one skill after a time limit, everything after a crash or a settings error.
- One scan for changes in a row, at most 5 seconds after the first, one scan at a time per folder, multi-root workspaces, Windows paths, cancellation.
- The scanner is started in a folder of the extension's own storage with the scanned folder as an argument, with `NoDefaultCurrentDirectoryInExePath=1`, and git is told not to connect, fetch, prompt or start a monitor. A `spellwarden` inside a workspace folder, also one opened through a link, is never used from PATH, and a file on PATH that cannot be run does not hide a working one.
- The extension never says that everything was read. A scan whose report names something left out says "parts left out" and names it; the tooltip says what else can be left out and whether the folder has its own scanner settings, whose text the extension does not read. The README lists the rest.
- A save in the editor always scans. Changes outside the editor scan for the kinds of file the scanner reads (a skill or plugin folder, deleted folders, framework code that declares an MCP server) and for any file inside a folder where a finding is shown. A folder is always scanned when it is opened.
- Each workspace folder keeps its own diagnostics. Text from a repository cannot become a link in the scan log.
