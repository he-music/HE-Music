import type { LocalFilesSession } from "@/platform/library/localFilesSession";
import type { SongInfo } from "@/types/main.hemusic";

interface LibraryFolder {
  key: string;
  path: string;
  songs: SongInfo[];
}

export function groupLibraryFolders(
  songs: readonly SongInfo[],
  source: Pick<LocalFilesSession, "findEntry" | "directoryPath"> | undefined,
): LibraryFolder[] {
  if (!source) return [];
  const groups = new Map<string, LibraryFolder>();
  for (const song of songs) {
    const entry = source.findEntry(song.id);
    if (!entry) continue;
    const root = source.directoryPath(entry.ref.grantToken);
    if (!root) continue;
    // 扫描结果的相对路径在所有平台上都使用正斜杠。
    const folder = entry.relativePath.substring(0, entry.relativePath.lastIndexOf("/"));
    const key = JSON.stringify([root, folder]);
    let group = groups.get(key);
    if (!group) {
      const separator = /^(?:[a-z]:\\|\\\\)/i.test(root) ? "\\" : "/";
      const path = folder
        ? `${root}${root.endsWith(separator) ? "" : separator}${folder.replaceAll("/", separator)}`
        : root;
      group = { key, path, songs: [] };
      groups.set(key, group);
    }
    group.songs.push(song);
  }
  return [...groups.values()].sort((a, b) => a.path.localeCompare(b.path));
}
