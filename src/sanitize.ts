// Text that comes from a repository or from the scanner's report is data. Everything shown to a person goes through
// plainText: one line, no control, hidden or direction-changing characters, bounded in length. The extension never
// builds Markdown from it.

const HIDDEN = /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]/g;
const TAGS = /[\u{E0000}-\u{E007F}]/gu;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function plainText(input: unknown, max: number): string {
  if (typeof input !== "string") {
    return "";
  }
  const cleaned = input
    .replace(LONE_SURROGATE, " ")
    .replace(TAGS, " ")
    .replace(HIDDEN, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= max) {
    return cleaned;
  }
  let cut = cleaned.slice(0, Math.max(0, max - 1));
  // Never cut between the halves of a surrogate pair.
  if (/[\uD800-\uDBFF]$/.test(cut)) {
    cut = cut.slice(0, -1);
  }
  return `${cut}\u2026`;
}

/**
 * Text for the output channel, which turns an address or a file path in a line into a link that opens it. Text from a
 * repository must not become one: an address gets its colon bracketed, and a path that starts at a root (or at the
 * home directory) is broken after its first character. Relative paths stay as they are.
 */
export function neutralizeForLog(text: string): string {
  return text
    .replace(/([A-Za-z][A-Za-z0-9+.-]*):\/\//g, "$1[:]//")
    .replace(/\bwww\./gi, "www[.]")
    .replace(/(^|[\s("'=,;<>[\]])([\\/~]|[A-Za-z]:[\\/])/g, "$1$2 ");
}
