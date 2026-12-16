# Spellwarden for VS Code

Spellwarden checks the files that steer your coding agents: skills, instruction files such as `AGENTS.md` and `CLAUDE.md`, MCP and agent configuration, plugins, hooks and agent cards. When you save one, it runs the Spellwarden scanner on your own machine and shows each finding where it is in the file, with its severity, a link to the rule's page and one sentence on how to fix it.

**Nothing leaves your machine.** The extension makes no network call. It starts the scanner with every network option off, and the scanner reads only your files. [Details below](#nothing-leaves-your-machine).

The scanner has 70+ rules. It is free, open source (Apache-2.0) and published by [Spellwarden](https://spellwarden.ai/?utm_source=vscode&utm_medium=extension&utm_campaign=readme-intro).

## What you see

- **Findings in the editor and in the Problems panel.** A squiggle on the line, a message with what is wrong and how to fix it, and the rule id (for example `SW-SKL-001`) as a link to the rule's page.
- **A status bar item** on the left: `Spellwarden: no findings`, `3 findings`, `scanning`, `incomplete`, `scan failed` or `scanner missing`. Click it for the scan log.
- **Incomplete is never shown as clean.** When the scanner could not read a file (too large, not valid text, a link that leaves the folder, a time limit reached), the status says `incomplete`, the file gets a warning that names what was not read, and the message gives the way out, usually `exclude` in `.spellwarden/config.yml`. A scan that is cancelled, times out or crashes keeps the findings you already had and says the scan failed; it never clears them.

## When it scans

- When a folder is opened, if it holds agent content.
- When agent content is saved, created or deleted: a skill and every file inside it, an instruction file, an MCP or agent configuration, a plugin file, a hooks file, an agent card, and the scanner's own `.spellwarden/config.yml` and `baseline.yml`. Saves in a row become one scan, and a folder never has two scans at once.
- On the command **Spellwarden: Scan the workspace**, for every folder of the workspace.

A multi-root workspace is scanned folder by folder, and each folder keeps its own findings.

## What it needs

- VS Code 1.90 or later, on a folder on disk and a [trusted workspace](https://code.visualstudio.com/docs/editor/workspace-trust). The extension is off in an untrusted workspace and in a virtual one.
- The Spellwarden scanner, version 1.31.0 or later, on your machine. The extension never installs it. When it is missing or too old, it says so once and gives you the command to copy:

  ```
  pipx install spellwarden
  ```

  To update: `pipx upgrade spellwarden`. The scanner needs Python 3.11 or later.
- Optional: set `spellwarden.scannerPath` to the full path of the program (on Windows, `spellwarden.exe`). Otherwise `spellwarden` on your PATH is used. This setting belongs to you, not to a workspace: a workspace cannot set it, so a repository you open cannot choose what program runs.

## Nothing leaves your machine

The extension runs this, in the folder it scans, and nothing else:

```
spellwarden scan . --format json --fail-on never --no-probe --no-probe-private --no-osv --no-upload --no-telemetry --no-invite --time-limit 60 --quiet
```

- No probe of MCP servers, no lookup of known vulnerabilities (OSV), no model analysis, no upload to a Spellwarden organisation, no usage ping, and no connected mode.
- The same switches are also set in the environment of the program, and the program gets only the variables it needs to start: your credentials for connected mode, proxy settings and CI variables are not passed on. A `.spellwarden/config.yml` in the workspace that asks for probing, a lookup or connected mode cannot switch them on.
- The scanner is started without a shell, with an argument array and a time limit, and its output is read as untrusted data with size bounds. Paths in its report are checked to be inside the folder. Messages are plain text.
- A repository whose `.spellwarden/config.yml` says `connected: required: true` asks for connected mode, which this extension never uses: its scan is shown as incomplete, with that reason.

## What it checks

The 70+ rules cover prompt-injection phrases and hidden instructions in skills, risky commands and installs, secrets, MCP server configuration (unpinned launchers, plain-text addresses, broad write access), hooks that run commands, plugin and marketplace sources, and agent cards. Each finding links to the page of its rule on spellwarden.ai, which has the full steps. The list of rules and what a scan reads are in the [scanner's README](https://github.com/spellwarden-ai/spellwarden#readme), and the [documentation](https://spellwarden.ai/docs?utm_source=vscode&utm_medium=extension&utm_campaign=readme-docs) has a page for each rule.

The extension shows what the scanner finds. It is not a guarantee that a skill or a server is safe, and a rule can miss something or flag something harmless. The scanner's README says how each rule was measured.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `spellwarden.scannerPath` | empty | Full path of the scanner; empty uses PATH. Machine scope: a workspace cannot set it. |
| `spellwarden.scanOnSave` | on | Scan when agent content is saved, created or deleted. |
| `spellwarden.scanOnOpen` | on | Scan a folder once when it is opened, if it holds agent content. |
| `spellwarden.debounceMs` | 800 | Wait this long after the last change before scanning. |
| `spellwarden.timeLimitSeconds` | 60 | The scanner's time limit for reading skills and instruction files. |

## Commands

- **Spellwarden: Scan the workspace**
- **Spellwarden: Show the scan log**

## Security and licence

Report a security problem as [SECURITY.md](https://github.com/spellwarden-ai/spellwarden-vscode/blob/main/SECURITY.md) says. Apache-2.0, as the scanner.

Want the same checks on every pull request, and the results of all your repositories in one place? See [Spellwarden](https://spellwarden.ai/?utm_source=vscode&utm_medium=extension&utm_campaign=readme-footer).
