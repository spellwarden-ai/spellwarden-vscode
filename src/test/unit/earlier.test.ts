import { test } from "node:test";
import * as assert from "node:assert/strict";
import { fromReport, keptFindings } from "../../earlier";
import { parseReport } from "../../report";

interface Spec { rule?: string; path: string; item?: string; text?: string; suppressed?: boolean }

const finding = (f: Spec): Record<string, unknown> => ({
  rule_id: f.rule ?? "SW-SKL-001", severity: "high", title: "t", location: { path: f.path, line: 3 }, item: f.item ?? f.path,
  fingerprint: Buffer.from(`${f.path}${f.text ?? ""}`).toString("hex").padEnd(64, "0").slice(0, 64), suppressed: f.suppressed === true,
});

/** A report of the scanner: `skills` are listed items, and each is in `lint` (judged) unless it is in `refused`. */
function report(over: { findings?: Spec[]; errors?: [string, string][]; skills?: string[]; refused?: string[]; items?: [string, string, string?][]; cards?: string[]; exit?: number }) {
  const skills = over.skills ?? [];
  return parseReport(JSON.stringify({
    schema: 1,
    exit_code: over.exit ?? ((over.errors ?? []).length > 0 ? 2 : 0),
    findings: (over.findings ?? []).map(finding),
    errors: (over.errors ?? []).map(([code, path]) => ({ code, path, message: "m" })),
    notices: [],
    items: [...skills.map((path) => ({ kind: "skill", path, name: path })), ...(over.items ?? []).map(([kind, path, name]) => ({ kind, path, name: name ?? path }))],
    lint: skills.filter((s) => !(over.refused ?? []).includes(s)).map((skill) => ({ skill, notes: [], left_out: 0 })),
    agents: (over.cards ?? []).map((path) => ({ item: `a2a-card:${path}` })),
  }));
}

const inSkill = (skill: string, file = "SKILL.md", over: Partial<Spec> = {}): Spec => ({ path: `${skill}/${file}`, item: skill, ...over });
const kept = (before: Parameters<typeof report>[0], after: Parameters<typeof report>[0]): string[] => {
  const next = report(after);
  const stay = keptFindings(fromReport(report(before)), next, next.exitCode === 2);
  assert.ok(stay.every((f) => f.stale));
  return stay.map((f) => f.path);
};

test("a report without errors replaces everything", () => {
  assert.deepEqual(kept({ findings: [inSkill("s/a")], skills: ["s/a"] }, { skills: ["s/a"] }), []);
});

test("an invalid baseline stops nothing: what is fixed goes, what is open is in the report", () => {
  const before = { findings: [inSkill("s/a"), inSkill("s/b")], skills: ["s/a", "s/b"] };
  assert.deepEqual(kept(before, { findings: [inSkill("s/b")], skills: ["s/a", "s/b"], errors: [["baseline_invalid", ".spellwarden/baseline.yml"]] }), []);
});

test("the time limit and a missing parser keep the findings of the skill that was not judged, and of no other", () => {
  const before = { findings: [inSkill("s/a"), inSkill("s/b"), { path: "AGENTS.md" }], skills: ["s/a", "s/b"], items: [["instructions", "AGENTS.md"]] as [string, string][] };
  for (const code of ["time_limit", "parser_unavailable"]) {
    const after = { skills: ["s/a", "s/b"], refused: ["s/a"], items: before.items };
    assert.deepEqual(kept(before, { ...after, errors: [[code, "s/a"]] }), ["s/a/SKILL.md"], code);
    assert.deepEqual(kept(before, { ...after, refused: [], errors: [[code, "AGENTS.md"]] }), ["AGENTS.md"], code);
    // the limit reached before the skill was read: it is not even listed
    assert.deepEqual(kept(before, { skills: ["s/b"], items: before.items, errors: [[code, "s/a"]] }), ["s/a/SKILL.md"], code);
  }
});

test("a file that could not be read: the whole skill stays when it was not judged, only that file when it was", () => {
  const before = { findings: [inSkill("s/a"), inSkill("s/a", "big.md"), inSkill("s/b")], skills: ["s/a", "s/b"] };
  const errors: [string, string][] = [["unreadable", "s/a/big.md"]];
  assert.deepEqual(kept(before, { skills: ["s/b"], errors }), ["s/a/SKILL.md", "s/a/big.md"]);
  assert.deepEqual(kept(before, { skills: ["s/a", "s/b"], refused: ["s/a"], errors }), ["s/a/SKILL.md", "s/a/big.md"]);
  assert.deepEqual(kept(before, { skills: ["s/a", "s/b"], errors }), ["s/a/big.md"]);
});

test("a scan that judged nothing keeps everything", () => {
  const before = { findings: [inSkill("s/a"), { path: "AGENTS.md" }, { rule: "SW-CFG-003", path: "agent.py", item: "agent.py#x" }], skills: ["s/a"] };
  for (const [code, path] of [["settings_invalid", ".spellwarden/config.yml"], ["crash", ""], ["connected_required", ""], ["path_not_directory", "/w"]] as [string, string][]) {
    assert.equal(kept(before, { errors: [[code, path]] }).length, 3, code);
  }
  assert.equal(kept(before, { exit: 2 }).length, 3, "exit 2 without a reason");
});

test("a key set of the settings that cannot be read is settings_invalid too, and stops nothing", () => {
  assert.deepEqual(kept({ findings: [inSkill("s/a")], skills: ["s/a"] }, { skills: ["s/a"], errors: [["settings_invalid", "keys.json"]] }), []);
});

test("a limit that names no file keeps the findings of its own kind that were not read", () => {
  const items: [string, string][] = [["instructions", "AGENTS.md"]];
  const before = { findings: [{ path: "AGENTS.md" }, { path: "deep/AGENTS.md" }, inSkill("gone")], items: [...items, ["instructions", "deep/AGENTS.md"]] as [string, string][], skills: ["gone"] };
  assert.deepEqual(kept(before, { items, errors: [["instructions_limit", ""]] }), ["deep/AGENTS.md"]);
});

test("the time limit in framework code keeps the source files from the named one on", () => {
  const code = (path: string): Spec => ({ rule: "SW-CFG-003", path, item: `${path}#srv` });
  const before = { findings: [code("a.py"), code("b.py"), code("c.py"), { rule: "SW-CFG-001", path: ".mcp.json", item: ".mcp.json#s" }] };
  assert.deepEqual(kept(before, { errors: [["time_limit", "b.py"]], items: [["mcp-config", ".mcp.json"]] }), ["b.py", "c.py"]);
});

test("a broken plugin manifest keeps the findings of the files that are read only through it", () => {
  const hooks: Spec = { rule: "SW-CFG-005", path: "plugin/cfg/h.json" };
  const before = { findings: [hooks, { rule: "SW-CFG-005", path: "elsewhere/h.json" }], items: [["hooks", "plugin/cfg/h.json"]] as [string, string][] };
  for (const manifest of ["plugin/.claude-plugin/plugin.json", "plugin/.claude-plugin/marketplace.json"]) {
    assert.deepEqual(kept(before, { errors: [["not_json", manifest]], items: [["plugin-manifest", manifest]] }), ["plugin/cfg/h.json"]);
  }
});

test("a SKILL.md that could not be read keeps the instruction files it now owns, and no other", () => {
  const items: [string, string][] = [["instructions", "AGENTS.md"], ["instructions", "pkg/CLAUDE.md"]];
  const before = { findings: [{ path: "AGENTS.md" }, { path: "pkg/CLAUDE.md" }], items };
  assert.deepEqual(kept(before, { errors: [["unreadable", "SKILL.md"]] }), ["AGENTS.md", "pkg/CLAUDE.md"]);
  assert.deepEqual(kept(before, { errors: [["unreadable", "pkg/SKILL.md"]], items: [items[0]!] }), ["pkg/CLAUDE.md"]);
  assert.deepEqual(kept(before, { errors: [["unreadable", "SKILL.md"]], items }), [], "both were judged");
});

test("a nested skill that could not be read keeps the findings of its folder, though the outer skill was judged", () => {
  const before = { findings: [inSkill("s"), inSkill("s", "sub/x.md")], skills: ["s"] };
  for (const path of ["s/sub/SKILL.md", "s/sub/other.md"]) {
    assert.deepEqual(kept(before, { skills: ["s"], errors: [["unreadable", path]] }), ["s/sub/x.md"], path);
  }
});

test("a framework manifest that could not be read keeps the findings in the source below it", () => {
  const before = { findings: ["app/agent.py", "other/agent.py"].map((path) => ({ rule: "SW-CFG-003", path, item: `${path}#srv` })) };
  assert.deepEqual(kept(before, { errors: [["unreadable", "app/pyproject.toml"]] }), ["app/agent.py"]);
});

test("a finding that the new report accepts does not stay as an earlier one", () => {
  const before = { findings: [inSkill("s/a")], skills: ["s/a"] };
  assert.deepEqual(kept(before, { findings: [inSkill("s/a", "SKILL.md", { suppressed: true })], skills: [], errors: [["unreadable", "s/a/x"]] }), []);
});

test("entries of the report that cannot be read keep what is not known to be judged", () => {
  const before = { findings: [inSkill("s/a"), inSkill("s/b")], skills: ["s/a", "s/b"] };
  assert.deepEqual(kept(before, { skills: ["s/b"], errors: [["Bad Code", "x"]] }), ["s/a/SKILL.md"]);
});
