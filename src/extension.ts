// The editor glue: events in, diagnostics and a status bar item out. Every decision is made in the modules beside this
// one, which have no editor API and are tested without one. This file makes no network call of its own.

import * as vscode from "vscode";
import { promises as fs } from "node:fs";
import * as nodePath from "node:path";
import { isAgentContentPath, isSkillMember, WATCH_GLOB } from "./agentFiles";
import { checkScannerVersion, scanFolder } from "./folderScan";
import { INSTALL_COMMAND, locateScanner, UPGRADE_COMMAND } from "./locate";
import { describeAll, type Level, type Plan, type ScanState } from "./model";
import { relativeInside, type Platform } from "./paths";
import { clampInt } from "./scanArgs";
import { FolderScheduler } from "./scheduler";
import { plainText } from "./sanitize";

const platform: Platform = process.platform === "win32" ? "win32" : "posix";
const WHOLE_LINE_END = 1_000_000;

interface Record_ {
  folder: vscode.WorkspaceFolder;
  state: ScanState;
  shown: Map<string, vscode.Uri>;
}

export interface ExtensionApi {
  /** Resolves when no scan is waiting or running. For tests. */
  idle(): Promise<void>;
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
  const output = vscode.window.createOutputChannel("Spellwarden");
  const collection = vscode.languages.createDiagnosticCollection("spellwarden");
  const status = vscode.window.createStatusBarItem("spellwarden.status", vscode.StatusBarAlignment.Left, 0);
  status.name = "Spellwarden";
  status.command = "spellwarden.showOutput";
  const records = new Map<string, Record_>();
  const notified = new Set<string>();
  let scannerPath: string | undefined;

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

  const log = (folder: string, lines: readonly string[]): void => {
    const stamp = new Date().toISOString().slice(11, 19);
    for (const line of lines) {
      output.appendLine(`[${stamp}] ${plainText(folder, 80)}: ${plainText(line, 1200)}`);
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

  const setState = (record: Record_, state: ScanState): void => {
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

  const applyPlan = (record: Record_, plan: Plan): void => {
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
        collection.delete(uri);
      }
    }
    record.shown = new Map();
    for (const [key, group] of grouped) {
      collection.set(group.uri, group.list);
      record.shown.set(key, group.uri);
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

  /** Finds the scanner and checks its version. Returns a state when the scan cannot start. */
  const prepareScanner = async (record: Record_): Promise<string | ScanState> => {
    if (scannerPath !== undefined) {
      return scannerPath;
    }
    const located = await locateScanner({
      setting: scannerSetting(),
      env: process.env,
      platform,
      isFile: async (p) => {
        try {
          return (await fs.stat(p)).isFile();
        } catch {
          return false;
        }
      },
    });
    if (!located.ok) {
      const state: ScanState = { kind: "missing", reason: located.reason, detail: located.detail };
      notifyOnce(
        `missing:${located.reason}`,
        located.reason === "not_found"
          ? `Spellwarden needs its scanner and did not find it on your PATH. Nothing is installed for you. To install it, run: ${INSTALL_COMMAND}`
          : located.detail,
        located.reason === "not_found" ? INSTALL_COMMAND : undefined,
      );
      return state;
    }
    const check = await checkScannerVersion(located.path, process.env, record.folder.uri.fsPath);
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

  const scheduler = new FolderScheduler({
    delayMs: () => config().debounceMs,
    run: async (key, signal) => {
      const record = records.get(key);
      if (record === undefined || !vscode.workspace.isTrusted) {
        return;
      }
      setState(record, { kind: "scanning" });
      const prepared = await prepareScanner(record);
      if (typeof prepared !== "string") {
        setState(record, prepared);
        log(record.folder.name, [`Not scanned: ${prepared.kind === "missing" ? prepared.detail : ""}`]);
        return;
      }
      const result = await scanFolder({
        executable: prepared,
        root: record.folder.uri.fsPath,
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
      }
      setState(record, result.state);
      log(record.folder.name, result.log.length > 0 ? result.log : [`Scan finished: ${describeAll([{ name: "", state: result.state }]).text}.`]);
    },
    onError: (key, error) => {
      const record = records.get(key);
      if (record !== undefined) {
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
    records.set(key, { folder, state: config().scanOnSave ? { kind: "idle" } : { kind: "off" }, shown: new Map() });
    updateStatus();
    if (config().scanOnOpen) {
      void vscode.workspace
        .findFiles(new vscode.RelativePattern(folder, WATCH_GLOB), "**/{node_modules,.git,.venv,venv}/**", 20)
        .then((found) => {
          if (found.some((uri) => {
            const rel = relativeInside(folder.uri.fsPath, uri.fsPath, platform);
            return rel !== undefined && isAgentContentPath(rel);
          })) {
            scheduler.runNow(key);
          }
        });
    }
  };

  const removeFolder = (folder: vscode.WorkspaceFolder): void => {
    const key = folder.uri.toString();
    scheduler.cancel(key);
    const record = records.get(key);
    if (record !== undefined) {
      for (const uri of record.shown.values()) {
        collection.delete(uri);
      }
      records.delete(key);
    }
    updateStatus();
  };

  const handleFile = async (uri: vscode.Uri): Promise<void> => {
    if (uri.scheme !== "file" || !config().scanOnSave) {
      return;
    }
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (folder === undefined || !records.has(folder.uri.toString())) {
      return;
    }
    const root = folder.uri.fsPath;
    const relative = relativeInside(root, uri.fsPath, platform);
    if (relative === undefined) {
      return;
    }
    const matches =
      isAgentContentPath(relative) ||
      (await isSkillMember(relative, async (relFolder) => fs.readdir(relFolder === "" ? root : nodePath.join(root, ...relFolder.split("/")))));
    if (matches) {
      scheduler.request(folder.uri.toString());
    }
  };

  const watcher = vscode.workspace.createFileSystemWatcher(WATCH_GLOB);

  context.subscriptions.push(
    output,
    collection,
    status,
    watcher,
    { dispose: () => scheduler.dispose() },
    watcher.onDidCreate((uri) => void handleFile(uri)),
    watcher.onDidChange((uri) => void handleFile(uri)),
    watcher.onDidDelete((uri) => void handleFile(uri)),
    vscode.workspace.onDidSaveTextDocument((doc) => void handleFile(doc.uri)),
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
