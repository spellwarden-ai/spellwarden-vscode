// What each notice of the scanner means for a local scan, decided for every code the scanner can send (its
// src/spellwarden_cli/report.py NOTICE_CODES, 1.36.0). Three effects:
//
//  - incomplete: content was skipped that may be agent content; the scan is shown as incomplete;
//  - left_out:   the scan finished, and part of the content or part of the judgement was left out by design; the state is
//                "no findings (or N findings) in what was scanned", with the part named in the tooltip and the log;
//  - none:       about something this extension never does (connected mode, upload, probing, CI comments, the model
//                analyzer, the OSV lookup) or only informational (description lint, name case, a baseline entry).
//
// A code this table does not know is left_out: a newer scanner may skip something, and the extension never calls that clean.

import type { Problem } from "./report";
import { plainText } from "./sanitize";

export type NoticeEffect = "incomplete" | "left_out" | "none";

const INCOMPLETE: ReadonlySet<string> = new Set([
  "non_utf8_path", // a file whose name is not valid UTF-8 was skipped
  "file_too_large", // a file over the size bound was skipped
]);

const LEFT_OUT_TEXT: Readonly<Record<string, string>> = {
  symlink_skipped: "a linked file or folder was not followed, so what it leads to was not judged",
  archive_members_not_read: "script or Markdown members of archives were not read",
  document_text_not_read: "documents whose text the scanner does not read were not judged",
  binary_named_as_text: "files with a text name whose bytes are another kind of data were not judged as text",
  bytecode_not_judged: "compiled Python files were not judged",
  text_read_with_errors: "files read as text although many bytes did not decode were judged on that reading",
  file_missing: "a file that a manifest references is not in the scan",
  reference_not_config: "a referenced file is not a configuration file and was not judged",
  framework_declaration_computed: "an MCP server declared in code with a value computed at run time was not judged",
  guard_not_read: "an entry that starts spellwarden guard in a form the scanner does not read through",
  instructions_front_matter: "the front matter of a rule file could not be read",
  findings_truncated: "more findings than the scanner keeps were left out of the report",
  preset: "a preset turned some findings off or changed their severity",
  a2a_not_card: "a file named like an agent card was not checked as one",
  a2a_signature_unverified: "a signed agent card was not verified",
  a2a_keys_unavailable: "the key set of an agent card could not be used",
  a2a_keys_missing: "the key set named in the settings was not found",
  a2a_key_without_kid: "a key of an agent card's key set has no id",
  a2a_private_key_in_jwks: "an agent card's key set holds a private key",
};

const NONE: ReadonlySet<string> = new Set([
  "no_agent_content", "git_unavailable", "exec_bits_unknown", "upload_paths_scan_root", "baseline_mismatch", "baseline_expired",
  "probe_private_untrusted", "probe_fork_disabled", "probe_skipped", "comment_permission", "comment_failed", "comment_token_missing",
  "comment_no_request", "ping_url_ignored", "settings_from_base", "base_unavailable", "skill_name_case",
  "connected", "connected_fallback", "dependabot_free_mode", "fork_free_mode", "api_url_override", "reg_baseline_from_base",
  "gate_scope_all", "org_rules_skipped", "plugin_marketplace_unknown", "uploaded", "upload_failed", "upload_skipped",
  "upload_ci_only", "upload_disabled", "registry_gate_off", "mcp_rules_need_probe", "policy_newer_than_scanner",
  "a2a_agents_need_probe", "a2a_fetch_failed", "probe_list_incomplete", "workstation_uploaded", "client_not_found",
  "tools_changed", "tools_not_compared", "description_lint", "model_assisted", "analysis_incomplete", "analyzer_no_key",
  "staged_credentials_ignored", "staged_connected_required", "osv_fork_disabled", "osv_lookup_incomplete", "osv_record_unread",
  "osv_not_looked_up", "osv_db_age", "dependency_findings_not_uploaded", "package_sources_accepted",
]);

export function classifyNotice(code: string): NoticeEffect {
  if (INCOMPLETE.has(code)) {
    return "incomplete";
  }
  if (code in LEFT_OUT_TEXT) {
    return "left_out";
  }
  if (NONE.has(code)) {
    return "none";
  }
  return "left_out";
}

/** One line for a notice that leaves something out: fixed words, then the path the scanner named, as plain text. */
export function describeLeftOut(notice: Problem): string {
  const words = LEFT_OUT_TEXT[notice.code] ?? `the scanner sent a notice this extension does not know (${plainText(notice.code, 64)})`;
  const where = notice.path !== "" ? `: ${plainText(notice.path, 200)}` : "";
  return `${words}${where}`;
}

/**
 * Settings of the repository that leave content out of a scan, read from the text of `.spellwarden/config.yml`. This is
 * a deliberately simple reading of the keys at the top level: it only has to notice that the key is there with a value
 * other than an empty list. The scanner reads the file for real and applies it.
 */
export function settingsLeaveOut(text: string): string[] {
  const reasons: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(exclude|include|instructions)\s*:\s*(.*?)\s*(?:#.*)?$/.exec(lines[i] ?? "");
    if (!match) {
      continue;
    }
    const key = match[1] as string;
    const value = (match[2] as string).replace(/^['"]|['"]$/g, "");
    if (key === "instructions") {
      if (/^(false|no|off)$/i.test(value)) {
        reasons.push("instruction files are turned off (instructions: false)");
      }
      continue;
    }
    const empty = /^(\[\s*\]|null|~)$/i.test(value);
    const block = value === "" && /^\s*-\s*\S/.test(lines[i + 1] ?? "");
    if (!empty && (value !== "" || block)) {
      reasons.push(key === "exclude" ? "files the repository leaves out with exclude" : "only the files the repository lists in include are scanned");
    }
  }
  return reasons;
}
