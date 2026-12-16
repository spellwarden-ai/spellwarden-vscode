export interface Version {
  major: number;
  minor: number;
  patch: number;
}

/** Reads the first line of `spellwarden version`: "spellwarden 1.35.0 (rules 2026.12.9)". */
export function parseVersionOutput(text: string): Version | undefined {
  const match = /^\s*spellwarden\s+v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?![\d.])/i.exec(text);
  if (!match) {
    return undefined;
  }
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function parseVersion(text: string): Version | undefined {
  const match = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(text.trim());
  return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) } : undefined;
}

export function compareVersions(a: Version, b: Version): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

export function formatVersion(v: Version): string {
  return `${v.major}.${v.minor}.${v.patch}`;
}
