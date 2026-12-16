import { test } from "node:test";
import * as assert from "node:assert/strict";
import { runProcess } from "../../process";

const node = process.execPath;
const base = { executable: node, cwd: process.cwd(), env: { PATH: process.env["PATH"] ?? "" }, timeoutMs: 20_000, maxOutputBytes: 1024 * 1024 };

test("an exit code and the output are returned", async () => {
  const outcome = await runProcess({ ...base, args: ["-e", "process.stdout.write('out'); process.stderr.write('err'); process.exit(3)"] });
  assert.deepEqual(outcome, { kind: "exited", code: 3, stdout: "out", stderr: "err" });
});

test("no shell: metacharacters in an argument arrive as they are", async () => {
  const nasty = "a b; echo pwned && `id` $(id) | cat > x";
  const outcome = await runProcess({ ...base, args: ["-e", "process.stdout.write(process.argv[1])", nasty] });
  assert.equal(outcome.kind, "exited");
  assert.equal(outcome.kind === "exited" ? outcome.stdout : "", nasty);
});

test("the environment is the one given, not the parent's", async () => {
  process.env["SPELLWARDEN_TEST_PARENT_ONLY"] = "leak";
  const outcome = await runProcess({ ...base, env: { ...base.env, ONLY_THIS: "1" }, args: ["-e", "process.stdout.write(String(process.env.SPELLWARDEN_TEST_PARENT_ONLY) + process.env.ONLY_THIS)"] });
  delete process.env["SPELLWARDEN_TEST_PARENT_ONLY"];
  assert.equal(outcome.kind === "exited" ? outcome.stdout : "", "undefined1");
});

test("a run past its time limit is stopped and reported as a timeout", async () => {
  const outcome = await runProcess({ ...base, timeoutMs: 300, args: ["-e", "setTimeout(()=>{}, 60000)"] });
  assert.deepEqual(outcome, { kind: "timeout" });
});

test("cancelling ends the run as cancelled, and a signal already aborted never starts it", async () => {
  const controller = new AbortController();
  const pending = runProcess({ ...base, signal: controller.signal, args: ["-e", "setTimeout(()=>{}, 60000)"] });
  setTimeout(() => controller.abort(), 200);
  assert.deepEqual(await pending, { kind: "cancelled" });
  assert.deepEqual(await runProcess({ ...base, signal: controller.signal, args: ["-e", "1"] }), { kind: "cancelled" });
});

test("output past the bound ends the run", async () => {
  const outcome = await runProcess({ ...base, maxOutputBytes: 1000, args: ["-e", "process.stdout.write('x'.repeat(100000)); setTimeout(()=>{}, 60000)"] });
  assert.deepEqual(outcome, { kind: "output_too_large" });
});

test("a program that does not exist is a failure, not an exception", async () => {
  const outcome = await runProcess({ ...base, executable: "/nonexistent/spellwarden-test-binary", args: [] });
  assert.equal(outcome.kind, "failed");
});
