# Changelog

## 0.1.0

First release.

- Runs the local Spellwarden scanner when agent content is saved, created or deleted, when a folder is opened, and on the command Spellwarden: Scan the workspace, and shows the findings as diagnostics with severity, the rule id linked to its page and the fix sentence of the report.
- A status bar item shows the state: scanning, no findings, findings, incomplete, scan failed or scanner missing.
- Nothing leaves the machine: the scanner is started with every network option off and telemetry off, by flag and by environment, with an allow-listed environment. The extension makes no network call.
- The scanner is never installed by the extension. When it is missing or older than 1.31.0, the extension says so once and shows `pipx install spellwarden`. The path setting is machine-scoped.
- Disabled in an untrusted workspace and in a virtual one. The scanner is started without a shell, with an argument array and a time limit; its report is read as untrusted data with size bounds; paths are checked to be inside the folder; messages are plain text.
- Exit code 2 or a file the scanner could not read shows "incomplete" with what was not read and the way out. A scan that is cancelled, times out or crashes keeps the earlier findings.
- Debounced saves, one scan at a time per folder, multi-root workspaces, Windows paths, cancellation.
