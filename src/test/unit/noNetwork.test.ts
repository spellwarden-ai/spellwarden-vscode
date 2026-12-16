import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

// The extension makes no network call itself: none of its sources loads a network module or calls fetch.
test("no source of the extension can open a network connection", () => {
  const dir = path.resolve(__dirname, "..", "..", "..", "src");
  const sources = fs.readdirSync(dir).filter((name) => name.endsWith(".ts"));
  assert.ok(sources.includes("extension.ts") && sources.length >= 10);
  const forbidden = /(?:from|require\()\s*["'](?:node:)?(?:http|https|http2|net|tls|dgram|dns|worker_threads|cluster)["']|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/;
  for (const name of sources) {
    const text = fs.readFileSync(path.join(dir, name), "utf8");
    assert.ok(!forbidden.test(text), `${name} must not use the network`);
  }
  // The one module that starts a program is process.ts, and it never starts a shell.
  const process_ = fs.readFileSync(path.join(dir, "process.ts"), "utf8");
  assert.ok(/shell:\s*false/.test(process_));
  for (const name of sources.filter((n) => n !== "process.ts")) {
    assert.ok(!/child_process/.test(fs.readFileSync(path.join(dir, name), "utf8")), `${name} must not start programs`);
  }
});
