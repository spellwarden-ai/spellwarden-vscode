import { test } from "node:test";
import * as assert from "node:assert/strict";
import { FolderScheduler, type Timers } from "../../scheduler";

function fakeTimers(): { timers: Timers; fire(): void; pending(): number } {
  let next = 1;
  const waiting = new Map<number, () => void>();
  return {
    timers: {
      set: (callback) => { const id = next++; waiting.set(id, callback); return id; },
      clear: (handle) => { waiting.delete(handle as number); },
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
