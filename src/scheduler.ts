// Debounce and one scan at a time per key (a workspace folder). A change while a scan runs does not start a second
// scan and does not stop the running one: it marks the folder dirty, and one more scan follows when the running one
// ends. Many saves in a row become one scan, and a file that is written all the time cannot put the scan off: it starts
// at most MAX_WAIT_MS after the first change it answers (or when the running scan ends, if that is later).

export const MAX_WAIT_MS = 5000;

export interface Timers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
  /** Milliseconds on a clock that never goes back. */
  now(): number;
}

const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as NodeJS.Timeout),
  now: () => performance.now(),
};

export interface SchedulerOptions {
  delayMs: () => number;
  run: (key: string, signal: AbortSignal) => Promise<void>;
  onError?: (key: string, error: unknown) => void;
  timers?: Timers;
}

interface Entry {
  timer: unknown;
  running: { controller: AbortController; done: Promise<void> } | undefined;
  dirty: boolean;
  dirtyNow: boolean;
  /** The times of the first and the last change that no scan has answered yet. */
  changes: { first: number; last: number } | undefined;
}

export class FolderScheduler {
  private readonly entries = new Map<string, Entry>();
  private readonly timers: Timers;
  private disposed = false;

  constructor(private readonly options: SchedulerOptions) {
    this.timers = options.timers ?? realTimers;
  }

  private entry(key: string): Entry {
    let entry = this.entries.get(key);
    if (entry === undefined) {
      entry = { timer: undefined, running: undefined, dirty: false, dirtyNow: false, changes: undefined };
      this.entries.set(key, entry);
    }
    return entry;
  }

  /** A change was seen: scan after the delay, and no later than MAX_WAIT_MS after the first change. */
  request(key: string): void {
    if (this.disposed) {
      return;
    }
    const entry = this.entry(key);
    const now = this.timers.now();
    entry.changes = { first: entry.changes?.first ?? now, last: now };
    if (entry.running !== undefined) {
      entry.dirty = true;
      return;
    }
    this.arm(key, entry);
  }

  /** A person asked: scan now (after the running scan, when there is one). */
  runNow(key: string): void {
    if (this.disposed) {
      return;
    }
    const entry = this.entry(key);
    if (entry.running !== undefined) {
      entry.dirty = true;
      entry.dirtyNow = true;
      return;
    }
    this.start(key, entry);
  }

  /** Stops what is waiting or running for one key. */
  cancel(key: string): void {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return;
    }
    if (entry.timer !== undefined) {
      this.timers.clear(entry.timer);
      entry.timer = undefined;
    }
    entry.dirty = false;
    entry.dirtyNow = false;
    entry.running?.controller.abort();
    this.entries.delete(key);
  }

  isBusy(key: string): boolean {
    const entry = this.entries.get(key);
    return entry !== undefined && (entry.running !== undefined || entry.timer !== undefined || entry.dirty);
  }

  /** Resolves when nothing is waiting or running. For tests and for shutdown. */
  async idle(): Promise<void> {
    for (;;) {
      const pending = [...this.entries.values()].map((e) => e.running?.done).filter((p): p is Promise<void> => p !== undefined);
      if (pending.length === 0 && ![...this.entries.values()].some((e) => e.timer !== undefined)) {
        return;
      }
      if (pending.length > 0) {
        await Promise.all(pending);
      } else {
        await new Promise<void>((resolve) => setTimeout(resolve, 5));
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const key of [...this.entries.keys()]) {
      this.cancel(key);
    }
  }

  private arm(key: string, entry: Entry): void {
    const now = this.timers.now();
    const { first, last } = entry.changes ?? { first: now, last: now };
    const ms = Math.max(0, Math.min(last + this.options.delayMs(), first + MAX_WAIT_MS) - now);
    if (entry.timer !== undefined) {
      this.timers.clear(entry.timer);
    }
    entry.timer = this.timers.set(() => {
      entry.timer = undefined;
      this.start(key, entry);
    }, ms);
  }

  private start(key: string, entry: Entry): void {
    if (this.disposed || this.entries.get(key) !== entry) {
      return;
    }
    if (entry.timer !== undefined) {
      this.timers.clear(entry.timer);
      entry.timer = undefined;
    }
    entry.changes = undefined;
    const controller = new AbortController();
    const done = (async () => {
      try {
        await this.options.run(key, controller.signal);
      } catch (error) {
        this.options.onError?.(key, error);
      }
    })().then(() => {
      entry.running = undefined;
      if (this.disposed || this.entries.get(key) !== entry || !entry.dirty) {
        return;
      }
      const now = entry.dirtyNow;
      entry.dirty = false;
      entry.dirtyNow = false;
      if (now) {
        this.start(key, entry);
      } else {
        this.arm(key, entry);
      }
    });
    entry.running = { controller, done };
  }
}
