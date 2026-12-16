import { test } from "node:test";
import * as assert from "node:assert/strict";
import { classifyNotice, describeLeftOut, settingsLeaveOut } from "../../notices";

// Every notice code of the scanner 1.36.0 (src/spellwarden_cli/report.py NOTICE_CODES), each decided by name.
const SCANNER_NOTICE_CODES = ["a2a_agents_need_probe", "a2a_fetch_failed", "a2a_key_without_kid", "a2a_keys_missing", "a2a_keys_unavailable", "a2a_not_card", "a2a_private_key_in_jwks", "a2a_signature_unverified", "analysis_incomplete", "analyzer_no_key", "api_url_override", "archive_members_not_read", "base_unavailable", "baseline_expired", "baseline_mismatch", "binary_named_as_text", "bytecode_not_judged", "client_not_found", "comment_failed", "comment_no_request", "comment_permission", "comment_token_missing", "connected", "connected_fallback", "dependabot_free_mode", "dependency_findings_not_uploaded", "description_lint", "document_text_not_read", "exec_bits_unknown", "file_missing", "file_too_large", "findings_truncated", "fork_free_mode", "framework_declaration_computed", "gate_scope_all", "git_unavailable", "guard_not_read", "instructions_front_matter", "mcp_rules_need_probe", "model_assisted", "no_agent_content", "non_utf8_path", "org_rules_skipped", "osv_db_age", "osv_fork_disabled", "osv_lookup_incomplete", "osv_not_looked_up", "osv_record_unread", "package_sources_accepted", "ping_url_ignored", "plugin_marketplace_unknown", "policy_newer_than_scanner", "preset", "probe_fork_disabled", "probe_list_incomplete", "probe_private_untrusted", "probe_skipped", "reference_not_config", "reg_baseline_from_base", "registry_gate_off", "settings_from_base", "skill_name_case", "staged_connected_required", "staged_credentials_ignored", "symlink_skipped", "text_read_with_errors", "tools_changed", "tools_not_compared", "upload_ci_only", "upload_disabled", "upload_failed", "upload_paths_scan_root", "upload_skipped", "uploaded", "workstation_uploaded"];

test("every notice code the scanner can send is decided, and none of the leaving-out ones is no effect", () => {
  for (const code of SCANNER_NOTICE_CODES) {
    assert.ok(["incomplete", "left_out", "none"].includes(classifyNotice(code)), code);
  }
  for (const code of ["symlink_skipped", "archive_members_not_read", "document_text_not_read", "binary_named_as_text", "bytecode_not_judged", "text_read_with_errors", "framework_declaration_computed", "findings_truncated", "preset"]) {
    assert.equal(classifyNotice(code), "left_out", code);
  }
  for (const code of ["non_utf8_path", "file_too_large"]) {
    assert.equal(classifyNotice(code), "incomplete", code);
  }
  for (const code of ["description_lint", "upload_disabled", "probe_skipped", "skill_name_case", "package_sources_accepted"]) {
    assert.equal(classifyNotice(code), "none", code);
  }
});

test("a code the table does not know leaves something out, never nothing", () => {
  assert.equal(classifyNotice("a_notice_of_a_later_scanner"), "left_out");
  assert.match(describeLeftOut({ code: "a_notice_of_a_later_scanner", path: "x/y", message: "m" }), /does not know.*x\/y/);
});

test("settings that leave files out are noticed", () => {
  assert.deepEqual(settingsLeaveOut("version: 1\nexclude: [\"tests/**\"]\n"), ["files the repository leaves out with exclude"]);
  assert.deepEqual(settingsLeaveOut("exclude:\n  - tests/**\n"), ["files the repository leaves out with exclude"]);
  assert.deepEqual(settingsLeaveOut("include: [skills/**]\n"), ["only the files the repository lists in include are scanned"]);
  assert.deepEqual(settingsLeaveOut("instructions: false\n"), ["instruction files are turned off (instructions: false)"]);
  assert.deepEqual(settingsLeaveOut("exclude: []\ninclude: []\ninstructions: true\n# exclude: [x]\nfail-on: high\n"), []);
  assert.deepEqual(settingsLeaveOut(""), []);
});
