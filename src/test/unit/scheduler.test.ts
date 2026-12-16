import { test } from "node:test";
import * as assert from "node:assert/strict";
import { FolderScheduler, MAX_WAIT_MS, type Timers } from "../../scheduler";

function fakeTimers(): { timers: Timers; fire(): void; pending(): number } {
  let next = 1;
  const waiting = new Map<number, () => void>();
  return {
    timers: {
      set: (callback) => { const id = next++; waiting.set(id, callback); return id; },
      clear: (handle) => { waiting.delete(handle as number); },
      now: () => 0,
    },
    fire: () => { const [first] = [...waiting.entries()]; if (first) { waiting.delete(first[0]); first[1](); } },
    pending: () => waiting.size,
  };
}

function gate(): { promise: Promise<void>; open(): void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

test("many saves in a row are one scan", async () => {
  const fake = fakeTimers();
  const runs: string[] = [];
  const scheduler = new FolderScheduler({ delayMs: () => 800, timers: fake.timers, run: async (key) => { runs.push(key); } });
  scheduler.request("a"); scheduler.request("a"); scheduler.request("a");
  assert.equal(fake.pending(), 1);
  assert.deepEqual(runs, []);
  fake.fire();
  await scheduler.idle();
  assert.deepEqual(runs, ["a"]);
});

test("folders are independent", async () => {
  const fake = fakeTimers();
  const runs: string[] = [];
  const scheduler = new FolderScheduler({ delayMs: () => 1, timers: fake.timers, run: async (key) => { runs.push(key); } });
  scheduler.request("a"); scheduler.request("b");
  fake.fire(); fake.fire();
  await scheduler.idle();
  assert.deepEqual(runs.sort(), ["a", "b"]);
});

test("only one scan runs at a time per folder; a change meanwhile gives exactly one more", async () => {
  const fake = fakeTimers();
  const g = gate();
  let running = 0, maxRunning = 0, count = 0;
  const scheduler = new FolderScheduler({
    delayMs: () => 1, timers: fake.timers,
    run: async () => { running++; maxRunning = Math.max(maxRunning, running); count++; if (count === 1) { await g.promise; } running--; },
  });
  scheduler.request("a"); fake.fire();
  scheduler.request("a"); scheduler.request("a"); scheduler.runNow("a");
  assert.equal(count, 1);
  g.open();
  await scheduler.idle();
  assert.equal(count, 2);
  assert.equal(maxRunning, 1);
});

test("cancel stops a running scan and drops what waits", async () => {
  const fake = fakeTimers();
  let aborted = false;
  const g = gate();
  const scheduler = new FolderScheduler({
    delayMs: () => 1, timers: fake.timers,
    run: async (_key, signal) => { signal.addEventListener("abort", () => { aborted = true; g.open(); }); await g.promise; },
  });
  scheduler.runNow("a");
  scheduler.request("a");
  scheduler.cancel("a");
  await scheduler.idle();
  assert.equal(aborted, true);
  assert.equal(fake.pending(), 0);
});

test("a scan that throws is reported and the next one still runs", async () => {
  const fake = fakeTimers();
  const errors: unknown[] = [];
  let count = 0;
  const scheduler = new FolderScheduler({ delayMs: () => 1, timers: fake.timers, onError: (_k, e) => errors.push(e), run: async () => { count++; if (count === 1) { throw new Error("boom"); } } });
  scheduler.runNow("a"); await scheduler.idle();
  scheduler.runNow("a"); await scheduler.idle();
  assert.equal(errors.length, 1);
  assert.equal(count, 2);
});

test("nothing starts after dispose", async () => {
  const fake = fakeTimers();
  let count = 0;
  const scheduler = new FolderScheduler({ delayMs: () => 1, timers: fake.timers, run: async () => { count++; } });
  scheduler.request("a");
  scheduler.dispose();
  scheduler.request("a"); scheduler.runNow("a");
  await scheduler.idle();
  assert.equal(count, 0);
});

/** Timers on a clock that the test moves: what is due runs, in order of its time. */
function clock(): { timers: Timers; advance(ms: number): Promise<void> } {
  let now = 0, next = 1;
  const waiting = new Map<number, { at: number; callback: () => void }>();
  return {
    timers: {
      set: (callback, ms) => { const id = next++; waiting.set(id, { at: now + ms, callback }); return id; },
      clear: (handle) => { waiting.delete(handle as number); },
      now: () => now,
    },
    advance: async (ms) => {
      const until = now + ms;
      for (;;) {
        const due = [...waiting.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) { break; }
        waiting.delete(due[0]);
        now = due[1].at;
        due[1].callback();
        for (let i = 0; i < 10; i += 1) { await Promise.resolve(); }
      }
      now = until;
    },
  };
}

test("a file written every 500 ms does not put the scan off for ever: it starts 5 s after the first change", async () => {
  const c = clock();
  const starts: number[] = [];
  const scheduler = new FolderScheduler({ delayMs: () => 800, timers: c.timers, run: async () => { starts.push(c.timers.now()); } });
  for (let t = 0; t <= 12_000; t += 500) {
    scheduler.request("a");
    await c.advance(500);
  }
  assert.deepEqual(starts.slice(0, 2), [MAX_WAIT_MS, 2 * MAX_WAIT_MS]);
});

test("a single change waits the delay, and a delay above the limit is cut to it", async () => {
  const c = clock();
  const starts: number[] = [];
  let delay = 800;
  const scheduler = new FolderScheduler({ delayMs: () => delay, timers: c.timers, run: async () => { starts.push(c.timers.now()); } });
  scheduler.request("a");
  await c.advance(799);
  assert.deepEqual(starts, []);
  await c.advance(1);
  assert.deepEqual(starts, [800]);
  delay = 10_000;
  scheduler.request("a");
  await c.advance(MAX_WAIT_MS);
  assert.deepEqual(starts, [800, 800 + MAX_WAIT_MS]);
});

test("a change during a scan is scanned after it, its waiting time counted from the change", async () => {
  const c = clock();
  const starts: number[] = [];
  const g = gate();
  const scheduler = new FolderScheduler({ delayMs: () => 800, timers: c.timers, run: async () => { starts.push(c.timers.now()); if (starts.length === 1) { await g.promise; } } });
  scheduler.runNow("a");
  await c.advance(1000);
  scheduler.request("a");
  await c.advance(500);
  g.open();
  await c.advance(0);
  await new Promise((resolve) => setImmediate(resolve));
  await c.advance(299);
  assert.deepEqual(starts, [0]);
  await c.advance(1);
  assert.deepEqual(starts, [0, 1800]);
});
