// Runs one program: no shell, an argument array, an explicit environment, a time limit, a bound on the output and
// cancellation. The outcome says which of these ended it; the caller decides what that means for the findings.

import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";

export interface RunOptions {
  executable: string;
  args: readonly string[];
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  maxOutputBytes: number;
  signal?: AbortSignal;
  /** For tests. */
  spawn?: (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
  /** For tests: ends the process and its children. */
  killTree?: (child: ChildProcess) => void;
  platform?: NodeJS.Platform;
}

export type RunOutcome =
  | { kind: "exited"; code: number; stdout: string; stderr: string }
  | { kind: "cancelled" }
  | { kind: "timeout" }
  | { kind: "output_too_large" }
  | { kind: "failed"; reason: string };

const MAX_STDERR_BYTES = 64 * 1024;

function defaultKillTree(child: ChildProcess, platform: NodeJS.Platform): void {
  if (platform === "win32" && child.pid !== undefined) {
    // A launcher on Windows starts the real program as a child: end the whole tree.
    try {
      const killer = nodeSpawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { shell: false, windowsHide: true, stdio: "ignore" });
      killer.on("error", () => child.kill());
      return;
    } catch {
      // fall through
    }
  }
  child.kill("SIGKILL");
}

export function runProcess(options: RunOptions): Promise<RunOutcome> {
  const platform = options.platform ?? process.platform;
  const spawn = options.spawn ?? nodeSpawn;
  return new Promise<RunOutcome>((resolve) => {
    if (options.signal?.aborted) {
      resolve({ kind: "cancelled" });
      return;
    }
    let child: ChildProcess;
    try {
      child = spawn(options.executable, options.args, {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolve({ kind: "failed", reason: error instanceof Error ? error.message : String(error) });
      return;
    }

    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let settled = false;
    let ended: RunOutcome | undefined;

    const finish = (outcome: RunOutcome): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const stop = (outcome: RunOutcome): void => {
      if (ended === undefined) {
        ended = outcome;
        (options.killTree ?? ((c: ChildProcess) => defaultKillTree(c, platform)))(child);
      }
      // Do not wait for the close event of a process that may be stuck: the outcome is known.
      finish(ended);
    };
    const onAbort = (): void => stop({ kind: "cancelled" });
    const timer = setTimeout(() => stop({ kind: "timeout" }), options.timeoutMs);
    options.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout?.on("data", (chunk: Buffer) => {
      if (settled) {
        return;
      }
      outBytes += chunk.length;
      if (outBytes > options.maxOutputBytes) {
        stop({ kind: "output_too_large" });
        return;
      }
      out.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (errBytes < MAX_STDERR_BYTES) {
        err.push(chunk);
        errBytes += chunk.length;
      }
    });
    child.on("error", (error) => finish({ kind: "failed", reason: error.message }));
    child.on("close", (code, signalName) => {
      if (ended !== undefined) {
        finish(ended);
      } else if (code === null) {
        finish({ kind: "failed", reason: `the scanner was ended by ${signalName ?? "a signal"}` });
      } else {
        finish({
          kind: "exited",
          code,
          stdout: Buffer.concat(out).toString("utf8"),
          stderr: Buffer.concat(err).toString("utf8").slice(0, MAX_STDERR_BYTES),
        });
      }
    });
  });
}
