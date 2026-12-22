import type { ScanEntry } from "@/platform/mygo.bindings";

export const libraryDigestKey = ({ ref }: ScanEntry) => `${ref.fileId}\0${ref.version}`;

export function libraryDigestCandidates(entries: readonly ScanEntry[]): readonly ScanEntry[] {
  const sizes = new Map<number, number>();
  for (const { size } of entries) sizes.set(size, (sizes.get(size) ?? 0) + 1);
  return entries.filter(({ size }) => (sizes.get(size) ?? 0) > 1);
}

function compareRepresentative(left: ScanEntry, right: ScanEntry): number {
  const depth = left.relativePath.split("/").length - right.relativePath.split("/").length;
  if (depth) return depth;
  const a = left.path ?? left.relativePath;
  const b = right.path ?? right.relativePath;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function deduplicateLibraryEntries(
  entries: readonly ScanEntry[],
  digests: ReadonlyMap<string, string>,
): readonly ScanEntry[] {
  if (!digests.size) return entries;
  const representatives = new Map<string, ScanEntry>();
  const hidden = new Set<ScanEntry>();
  for (const entry of entries) {
    const digest = digests.get(libraryDigestKey(entry));
    if (!digest) continue;
    const key = JSON.stringify([entry.size, digest, entry.cue ?? null]);
    const previous = representatives.get(key);
    if (!previous || compareRepresentative(entry, previous) < 0) {
      if (previous) hidden.add(previous);
      representatives.set(key, entry);
    } else {
      hidden.add(entry);
    }
  }
  return hidden.size ? entries.filter((entry) => !hidden.has(entry)) : entries;
}
