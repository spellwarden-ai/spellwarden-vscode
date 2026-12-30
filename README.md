# Spellwarden for VS Code

Spellwarden checks the files that steer your coding agents: skills, instruction files such as `AGENTS.md` and `CLAUDE.md`, MCP and agent configuration, plugins, hooks and agent cards. When you save one, it runs the Spellwarden scanner on your own machine and shows each finding where it is in the file, with its severity, a link to the rule's page and one sentence on how to fix it.

**Nothing leaves your machine.** The extension makes no network call. It starts the scanner with every network option off, and the scanner reads only your files. [Details below](#nothing-leaves-your-machine).

The scanner has 70+ rules. It is free, open source (Apache-2.0) and published by [Spellwarden](https://spellwarden.ai/?utm_source=vscode&utm_medium=extension&utm_campaign=readme-intro).

## What you see

- **Findings in the editor and in the Problems panel.** A squiggle on the line, a message with what is wrong and how to fix it, and the rule id (for example `SW-SKL-001`) as a link to the rule's page.
- **A status bar item** on the left: `Spellwarden: no open findings`, `3 findings`, `scanning`, `incomplete`, `scan failed` or `scanner missing`. Click it for the scan log.
- **"No open findings" is about what the scanner read.** The extension never says that everything was read. When the scanner reports that it left something out (a linked folder it did not follow, archive members it does not read), the status says `no open findings, parts left out` and the tooltip and the scan log name it. What it leaves out without a word is listed in [What a scan can leave out](#what-a-scan-can-leave-out).
- **Incomplete is never shown as clean.** When the scanner could not read a file (too large, not valid text, a link that leaves the folder, a time limit reached), the status says `incomplete`, the file gets a warning that names what was not read, and the message gives the way out, usually `exclude` in `.spellwarden/config.yml`. The findings of what was read are shown. Findings you already had stay for what was not judged this time, marked "(From an earlier scan.)": those of a skill the time limit stopped or of a file that could not be read, and all of them when a scan crashes, times out or stops on a settings error. A finding goes when the scanner judged its content again and no longer reports it, or when its file is gone.

## When it scans

- When a folder is opened (always, when `spellwarden.scanOnOpen` is on).
- When you save any file of the folder in the editor.
- When a file changes outside the editor (a checkout, a build, an agent at work) and it is of a kind the scanner reads: a skill and every file inside it, an instruction file, an MCP or agent configuration, every file of a plugin folder (one with `.claude-plugin/plugin.json`), a hooks file, an agent card, a source file that names an agent framework, a dependency manifest, and the scanner's own `.spellwarden/config.yml` and `baseline.yml`. Any file inside a folder where a finding is shown counts too, at any depth. `node_modules` and virtual environments do not.
- On the command **Spellwarden: Scan the workspace**, for every folder of the workspace.

Changes in a row become one scan: it starts 0.8 seconds after the last one, and at most 5 seconds after the first, so a file that is written all the time cannot put it off. A folder never has two scans at once. A file outside these kinds that only your settings name (under `a2a.cards`, for example) is read by the next scan and starts none by itself when it changes outside the editor.

A multi-root workspace is scanned folder by folder, and each folder keeps its own findings.

## What a scan can leave out

The scanner decides what it reads, and the extension does not check it. These parts can be left out of a scan that ends with "no open findings":

- In a git repository: files that git ignores, unless they are tracked; submodules; and untracked repositories inside the folder. Open such a folder itself to scan it.
- Outside git, or when git cannot list the files: `node_modules`, `.venv`, `venv` and `__pycache__`.
- What the folder's own scanner settings leave out: `exclude`, `include` and `instructions: false` in `.spellwarden/config.yml`. The status and the tooltip say when a folder has such a file. The extension looks only at whether it exists. A repository you did not write can bring one, so read it.
- Findings that a baseline (`.spellwarden/baseline.yml`) or a reviewed line accepts. The tooltip counts them when nothing else is open.
- Kinds of file the scanner has no rule for. Its documentation lists what it reads under [What a scan reads](https://github.com/spellwarden-ai/spellwarden/blob/main/docs/what-a-scan-reads.md#what-a-scan-reads).

When the scanner itself reports a part it left out, the status says `parts left out` and the tooltip names it. A folder with its own scanner settings and nothing open says `no open findings, own scanner settings`, never the plain form.

## Where to get it

[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=spellwarden.spellwarden) for VS Code. [Open VSX](https://open-vsx.org/extension/spellwarden/spellwarden) has the same file, for editors that install from there, such as Cursor and VSCodium. The extension is tested in VS Code.

## What it needs

- VS Code 1.90 or later, on a folder on disk and a [trusted workspace](https://code.visualstudio.com/docs/editor/workspace-trust). The extension is off in an untrusted workspace and in a virtual one.
- The Spellwarden scanner, version 1.36.0 or later, on your machine. The extension never installs it. When it is missing or too old, it says so once and gives you the command to copy:

  ```
  pipx install spellwarden
  ```

  To update: `pipx upgrade spellwarden`. The scanner needs Python 3.11 or later.
- Optional: set `spellwarden.scannerPath` to the full path of the program (on Windows, `spellwarden.exe`). Otherwise `spellwarden` on your PATH is used, unless it lies inside a folder of the workspace, by its path or by where a link leads (the extension then says so and does not run it). This setting belongs to you, not to a workspace: a workspace cannot set it, so a repository you open cannot choose what program runs.

## Nothing leaves your machine

The extension runs two commands and nothing else: `spellwarden version`, and this one, with the full path of the folder to scan:

```
spellwarden scan <folder> --format json --fail-on never --no-probe --no-probe-private --no-osv --no-upload --no-telemetry --no-invite --time-limit 60 --quiet
```

- No probe of MCP servers, no lookup of known vulnerabilities (OSV), no live list of advisories (a scanner option from 1.37.0 on), no model analysis, no upload to a Spellwarden organisation, no usage ping, and no connected mode.
- The same switches are also set in the environment of the program, and the program gets only the variables it needs to start: your credentials for connected mode, proxy settings and CI variables are not passed on. A `.spellwarden/config.yml` in the workspace that asks for probing, a lookup or connected mode cannot switch them on.
- The scanner is started without a shell, with an argument array and a time limit, and its output is read as untrusted data with size bounds. Paths in its report are checked to be inside the folder. Messages are plain text.
- A `connected` section in the workspace's `.spellwarden/config.yml`, `required: true` included, is read and ignored: the scanner applies `required` only in a CI run, and the extension's environment holds no CI variables. Such a repository is scanned in free mode, and nothing is sent.
- The scanner is started in a folder of the extension's own storage, never in the folder it scans, and gets the folder's full path as an argument. A program that a repository places in its own folder is not found as "the current directory's" (on Windows that is searched first). A `spellwarden` found inside a folder of the workspace is not used from your PATH either, and the scanner gets a PATH without the folders of the workspace, so a `git` that a repository brings is not run.
- git, which the scanner runs to list files, is told not to connect, fetch or prompt, whatever the repository's `.git/config` says.

## What it checks

The 70+ rules cover prompt-injection phrases and hidden instructions in skills, risky commands and installs, secrets, MCP server configuration (unpinned launchers, plain-text addresses, broad write access), hooks that run commands, plugin and marketplace sources, and agent cards. Each finding links to the page of its rule on spellwarden.ai, which has the full steps. The list of rules and what a scan reads are in the [scanner's README](https://github.com/spellwarden-ai/spellwarden#readme), and the [documentation](https://spellwarden.ai/docs?utm_source=vscode&utm_medium=extension&utm_campaign=readme-docs) has a page for each rule.

The extension shows what the scanner finds. It is not a guarantee that a skill or a server is safe, and a rule can miss something or flag something harmless. The scanner's README says how each rule was measured.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `spellwarden.scannerPath` | empty | Full path of the scanner; empty uses PATH. Machine scope: a workspace cannot set it. |
| `spellwarden.scanOnSave` | on | Scan when a file is saved, and when agent content changes outside the editor. |
| `spellwarden.scanOnOpen` | on | Scan a folder once when it is opened. |
| `spellwarden.debounceMs` | 800 | Milliseconds to wait after the last change before scanning, up to 5000. A scan starts at most 5 seconds after the first change. |
| `spellwarden.timeLimitSeconds` | 60 | The scanner's time limit for reading skills and instruction files. |

## Commands

- **Spellwarden: Scan the workspace**
- **Spellwarden: Show the scan log**

## Security and licence

Report a security problem as [SECURITY.md](https://github.com/spellwarden-ai/spellwarden-vscode/blob/main/SECURITY.md) says. Apache-2.0, as the scanner.

Want the same checks on every pull request, and the results of all your repositories in one place? See [Spellwarden](https://spellwarden.ai/?utm_source=vscode&utm_medium=extension&utm_campaign=readme-footer).
