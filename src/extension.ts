// The editor glue: events in, diagnostics and a status bar item out. Every decision is made in the modules beside this
// one, which have no editor API and are tested without one. This file makes no network call of its own.

import * as vscode from "vscode";
import { promises as fs, constants as fsConstants } from "node:fs";
import * as nodePath from "node:path";
import { isAgentContentPath, isFrameworkManifestPath, isFrameworkSourcePath, isSkillMember, isSkippedPath, mentionsMcpFramework } from "./agentFiles";
import { checkScannerVersion, scanFolder } from "./folderScan";
import { INSTALL_COMMAND, locateScanner, UPGRADE_COMMAND } from "./locate";
import { describeAll, type Level, type Plan, type ScanState } from "./model";
import { relativeInside, type Platform } from "./paths";
import { clampInt } from "./scanArgs";
import { FolderScheduler } from "./scheduler";
import { neutralizeForLog, plainText } from "./sanitize";

const platform: Platform = process.platform === "win32" ? "win32" : "posix";
const WHOLE_LINE_END = 1_000_000;
const MAX_SETTINGS_BYTES = 64 * 1024;
const MAX_SOURCE_BYTES = 1024 * 1024;
const STALE_PREFIX = "(From an earlier scan.) ";

interface FolderRecord {
  folder: vscode.WorkspaceFolder;
  state: ScanState;
  /** This folder's own diagnostics: folders that contain one another never share or delete each other's. */
  collection: vscode.DiagnosticCollection;
  shown: Map<string, vscode.Uri>;
}

export interface ExtensionApi {
  /** Resolves when no scan is waiting or running. For tests. */
  idle(): Promise<void>;
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
  const output = vscode.window.createOutputChannel("Spellwarden");
  const status = vscode.window.createStatusBarItem("spellwarden.status", vscode.StatusBarAlignment.Left, 0);
  status.name = "Spellwarden";
  status.command = "spellwarden.showOutput";
  const records = new Map<string, FolderRecord>();
  const notified = new Set<string>();
  let scannerPath: string | undefined;
  let neutralCwd: string | undefined;

  const config = (): { scanOnSave: boolean; scanOnOpen: boolean; debounceMs: number; timeLimit: number } => {
    const cfg = vscode.workspace.getConfiguration("spellwarden");
    return {
      scanOnSave: cfg.get<boolean>("scanOnSave", true),
      scanOnOpen: cfg.get<boolean>("scanOnOpen", true),
      debounceMs: clampInt(cfg.get<number>("debounceMs", 800), 200, 10_000, 800),
      timeLimit: clampInt(cfg.get<number>("timeLimitSeconds", 60), 5, 600, 60),
    };
  };

  /** The scanner's path from the user's own settings only; a value in the workspace is never used. */
  const scannerSetting = (): string => {
    const inspected = vscode.workspace.getConfiguration("spellwarden").inspect<string>("scannerPath");
    const value = inspected?.globalValue ?? inspected?.defaultValue ?? "";
    return typeof value === "string" ? value : "";
  };

  /**
   * The directory the scanner is started in: a folder of the extension's own storage, which no workspace can write and
   * which is not the shared temp root. The scanner is given the folder to scan as an argument.
   */
  const ensureNeutralCwd = async (): Promise<string> => {
    if (neutralCwd === undefined) {
      const directory = nodePath.join(context.globalStorageUri.fsPath, "run");
      await fs.mkdir(directory, { recursive: true });
      neutralCwd = directory;
    }
    return neutralCwd;
  };

  const log = (folder: string, lines: readonly string[]): void => {
    const stamp = new Date().toISOString().slice(11, 19);
    for (const line of lines) {
      output.appendLine(neutralizeForLog(`[${stamp}] ${plainText(folder, 80)}: ${plainText(line, 1200)}`));
    }
  };

  const updateStatus = (): void => {
    const description = describeAll([...records.values()].map((r) => ({ name: r.folder.name, state: r.state })));
    const icon: Record<Level, string> = { ok: "$(shield)", busy: "$(sync~spin)", warn: "$(warning)", error: "$(error)", off: "$(circle-outline)" };
    status.text = `${icon[description.level]} Spellwarden: ${description.text}`;
    status.tooltip = `${description.detail}\n\nClick for the scan log.`;
    status.backgroundColor =
      description.level === "error"
        ? new vscode.ThemeColor("statusBarItem.errorBackground")
        : description.level === "warn"
          ? new vscode.ThemeColor("statusBarItem.warningBackground")
          : undefined;
    status.show();
  };

  const setState = (record: FolderRecord, state: ScanState): void => {
    record.state = state;
    updateStatus();
  };

  const rangeFor = (uri: vscode.Uri, line: number | null): vscode.Range => {
    const index = line === null ? 0 : line - 1;
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (open !== undefined && open.lineCount > 0) {
      const clamped = Math.min(index, open.lineCount - 1);
      const text = open.lineAt(clamped);
      return new vscode.Range(clamped, 0, clamped, text.text.length);
    }
    return new vscode.Range(index, 0, index, WHOLE_LINE_END);
  };

  const applyPlan = (record: FolderRecord, plan: Plan): void => {
    const grouped = new Map<string, { uri: vscode.Uri; list: vscode.Diagnostic[] }>();
    for (const planned of plan.diagnostics) {
      const uri = vscode.Uri.file(planned.absPath);
      const diagnostic = new vscode.Diagnostic(rangeFor(uri, planned.line), planned.message, planned.severity as vscode.DiagnosticSeverity);
      diagnostic.source = "Spellwarden";
      diagnostic.code = planned.link !== null ? { value: planned.code, target: vscode.Uri.parse(planned.link, true) } : planned.code;
      const key = uri.toString();
      const group = grouped.get(key) ?? { uri, list: [] };
      group.list.push(diagnostic);
      grouped.set(key, group);
    }
    for (const [key, uri] of record.shown) {
      if (!grouped.has(key)) {
        record.collection.delete(uri);
      }
    }
    record.shown = new Map();
    for (const [key, group] of grouped) {
      record.collection.set(group.uri, group.list);
      record.shown.set(key, group.uri);
    }
  };

  /** The scan did not read the content: the earlier findings stay, marked as from the earlier scan. */
  const markStale = (record: FolderRecord): void => {
    for (const uri of record.shown.values()) {
      const current = record.collection.get(uri) ?? [];
      record.collection.set(
        uri,
        current.map((d) => {
          if (d.message.startsWith(STALE_PREFIX)) {
            return d;
          }
          const marked = new vscode.Diagnostic(d.range, `${STALE_PREFIX}${d.message}`, d.severity);
          marked.source = d.source;
          if (d.code !== undefined) {
            marked.code = d.code;
          }
          return marked;
        }),
      );
    }
  };

  const notifyOnce = (key: string, message: string, copy: string | undefined): void => {
    if (notified.has(key)) {
      return;
    }
    notified.add(key);
    const buttons = copy !== undefined ? ["Copy the command", "Open the setting"] : ["Open the setting"];
    void vscode.window.showWarningMessage(message, ...buttons).then((choice) => {
      if (choice === "Copy the command" && copy !== undefined) {
        void vscode.env.clipboard.writeText(copy);
      } else if (choice === "Open the setting") {
        void vscode.commands.executeCommand("workbench.action.openSettings", "spellwarden.scannerPath");
      }
    });
  };

  const isExecutable = async (p: string): Promise<boolean> => {
    try {
      if (!(await fs.stat(p)).isFile()) {
        return false;
      }
      if (platform !== "win32") {
        await fs.access(p, fsConstants.X_OK);
      }
      return true;
    } catch {
      return false;
    }
  };

  /** Finds the scanner and checks its version. Returns a state when the scan cannot start. */
  const prepareScanner = async (cwd: string): Promise<string | ScanState> => {
    if (scannerPath !== undefined) {
      return scannerPath;
    }
    const located = await locateScanner({
      setting: scannerSetting(),
      env: process.env,
      platform,
      isExecutable,
      workspaceFolders: (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
      realPath: async (p) => {
        try {
          return await fs.realpath(p);
        } catch {
          return p;
        }
      },
    });
    if (!located.ok) {
      const state: ScanState = { kind: "missing", reason: located.reason === "not_found" ? "not_found" : "bad_setting", detail: located.detail };
      notifyOnce(
        `missing:${located.reason}`,
        located.reason === "not_found"
          ? `Spellwarden needs its scanner and did not find it on your PATH. Nothing is installed for you. To install it, run: ${INSTALL_COMMAND}`
          : located.detail,
        located.reason === "not_found" ? INSTALL_COMMAND : undefined,
      );
      return state;
    }
    const check = await checkScannerVersion(located.path, process.env, cwd);
    if (!check.ok) {
      const reason = check.reason === "too_old" ? "too_old" : "unreadable_version";
      notifyOnce(
        `version:${reason}`,
        check.reason === "too_old"
          ? `${check.detail} To update it, run: ${UPGRADE_COMMAND}`
          : `${check.detail} Check spellwarden.scannerPath, or install the scanner with: ${INSTALL_COMMAND}`,
        check.reason === "too_old" ? UPGRADE_COMMAND : INSTALL_COMMAND,
      );
      return { kind: "missing", reason, detail: check.detail };
    }
    scannerPath = located.path;
    return scannerPath;
  };

  const readSettings = (root: string) => async (): Promise<string | undefined> => {
    const file = nodePath.join(root, ".spellwarden", "config.yml");
    const handle = await fs.open(file, "r").catch(() => undefined);
    if (handle === undefined) {
      return undefined;
    }
    try {
      const buffer = Buffer.alloc(MAX_SETTINGS_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, MAX_SETTINGS_BYTES, 0);
      return buffer.toString("utf8", 0, bytesRead);
    } finally {
      await handle.close();
    }
  };

  const scheduler = new FolderScheduler({
    delayMs: () => config().debounceMs,
    run: async (key, signal) => {
      const record = records.get(key);
      if (record === undefined || !vscode.workspace.isTrusted) {
        return;
      }
      setState(record, { kind: "scanning" });
      const cwd = await ensureNeutralCwd();
      const prepared = await prepareScanner(cwd);
      if (typeof prepared !== "string") {
        setState(record, prepared);
        log(record.folder.name, [`Not scanned: ${prepared.kind === "missing" ? prepared.detail : ""}`]);
        return;
      }
      const root = record.folder.uri.fsPath;
      const result = await scanFolder({
        executable: prepared,
        root,
        neutralCwd: cwd,
        readSettings: readSettings(root),
        timeLimitSeconds: config().timeLimit,
        parentEnv: process.env,
        platform,
        signal,
      });
      if (!records.has(key)) {
        return;
      }
      if (result.plan !== undefined) {
        applyPlan(record, result.plan);
      } else if (result.state.kind !== "failed" || result.state.reason !== "cancelled") {
        markStale(record);
      }
      setState(record, result.state);
      log(record.folder.name, result.log.length > 0 ? result.log : [`Scan finished: ${describeAll([{ name: "", state: result.state }]).text}.`]);
    },
    onError: (key, error) => {
      const record = records.get(key);
      if (record !== undefined) {
        markStale(record);
        setState(record, { kind: "failed", reason: "crash", detail: "The extension hit an error while scanning." });
        log(record.folder.name, [`Error: ${error instanceof Error ? plainText(error.message, 300) : "unknown"}`]);
      }
    },
  });

  const addFolder = (folder: vscode.WorkspaceFolder): void => {
    const key = folder.uri.toString();
    if (folder.uri.scheme !== "file" || records.has(key)) {
      return;
    }
    records.set(key, {
      folder,
      state: config().scanOnSave ? { kind: "idle" } : { kind: "off" },
      collection: vscode.languages.createDiagnosticCollection("spellwarden"),
      shown: new Map(),
    });
    updateStatus();
    // Always scan on open when the setting is on: a search for agent files could miss some (a limit on results, the
    // user's files.exclude), and a scan of a folder without agent content is quick and says "no findings".
    if (config().scanOnOpen) {
      scheduler.runNow(key);
    }
  };

  const removeFolder = (folder: vscode.WorkspaceFolder): void => {
    const key = folder.uri.toString();
    scheduler.cancel(key);
    const record = records.get(key);
    if (record !== undefined) {
      record.collection.dispose();
      records.delete(key);
    }
    updateStatus();
  };

  // Directory listings for the skill check are remembered for two seconds: a copy of a skill folder reports many files.
  const listings = new Map<string, { at: number; names: readonly string[] }>();
  const listFolder = async (absolute: string): Promise<readonly string[]> => {
    const hit = listings.get(absolute);
    if (hit !== undefined && Date.now() - hit.at < 2000) {
      return hit.names;
    }
    const names = await fs.readdir(absolute);
    listings.set(absolute, { at: Date.now(), names });
    if (listings.size > 500) {
      listings.clear();
    }
    return names;
  };

  const isDirectory = async (p: string): Promise<boolean> => {
    try {
      return (await fs.stat(p)).isDirectory();
    } catch {
      return false;
    }
  };

  const readHead = async (p: string): Promise<string | undefined> => {
    try {
      const stat = await fs.stat(p);
      if (!stat.isFile() || stat.size > MAX_SOURCE_BYTES) {
        return undefined;
      }
      return await fs.readFile(p, "utf8");
    } catch {
      return undefined;
    }
  };

  const shownUnder = (record: FolderRecord, uri: vscode.Uri): boolean => {
    const own = uri.toString();
    return [...record.shown.keys()].some((shown) => shown === own || shown.startsWith(`${own}/`));
  };

  /** A file or folder was saved, created, changed or deleted: decide, for every workspace folder that holds it, whether to scan. */
  const handleFile = async (uri: vscode.Uri, kind: "save" | "create" | "change" | "delete"): Promise<void> => {
    const deleted = kind === "delete";
    if (uri.scheme !== "file" || !config().scanOnSave) {
      return;
    }
    for (const [key, record] of [...records]) {
      const root = record.folder.uri.fsPath;
      const relative = relativeInside(root, uri.fsPath, platform);
      if (relative === undefined) {
        continue;
      }
      if (deleted) {
        // A deleted skill folder or file: its findings must go, whether or not the path looks like agent content.
        if (isAgentContentPath(relative) || shownUnder(record, uri)) {
          scheduler.request(key);
        }
        continue;
      }
      if (isSkippedPath(relative)) {
        continue;
      }
      // A folder that appears (a skill copied or moved in) may hold agent content; one that merely changes does not say more.
      let matches = isAgentContentPath(relative) || (kind === "create" && (await isDirectory(uri.fsPath)));
      if (!matches) {
        matches = await isSkillMember(relative, (folder) => listFolder(folder === "" ? root : nodePath.join(root, ...folder.split("/"))));
      }
      if (!matches && (isFrameworkSourcePath(relative) || isFrameworkManifestPath(relative))) {
        const text = await readHead(uri.fsPath);
        matches = text !== undefined && mentionsMcpFramework(text);
      }
      if (matches) {
        scheduler.request(key);
      }
    }
  };

  // Every file event of the workspace is looked at cheaply (VS Code's own watcher excludes .git and node_modules by
  // default): files inside a skill and framework code have no fixed name to watch.
  const watcher = vscode.workspace.createFileSystemWatcher("**/*");

  context.subscriptions.push(
    output,
    status,
    watcher,
    { dispose: () => scheduler.dispose() },
    { dispose: () => records.forEach((r) => r.collection.dispose()) },
    watcher.onDidCreate((uri) => void handleFile(uri, "create")),
    watcher.onDidChange((uri) => void handleFile(uri, "change")),
    watcher.onDidDelete((uri) => void handleFile(uri, "delete")),
    vscode.workspace.onDidSaveTextDocument((doc) => void handleFile(doc.uri, "save")),
    vscode.workspace.onDidChangeWorkspaceFolders((event) => {
      event.removed.forEach(removeFolder);
      event.added.forEach(addFolder);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("spellwarden.scannerPath")) {
        scannerPath = undefined;
        notified.clear();
        records.forEach((_r, key) => scheduler.runNow(key));
      }
    }),
    vscode.commands.registerCommand("spellwarden.scanWorkspace", () => {
      if (records.size === 0) {
        void vscode.window.showInformationMessage("Spellwarden: open a folder first.");
        return;
      }
      records.forEach((_r, key) => scheduler.runNow(key));
    }),
    vscode.commands.registerCommand("spellwarden.showOutput", () => output.show(true)),
  );

  (vscode.workspace.workspaceFolders ?? []).forEach(addFolder);
  updateStatus();

  return { idle: () => scheduler.idle() };
}

export function deactivate(): void {
  // Everything is disposed through the subscriptions; a running scan is ended by the scheduler's dispose.
}
