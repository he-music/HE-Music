import type { LyricInfo, SongInfo } from "@/types/main.hemusic";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import md5 from "md5";

type ManualLyricSong = Pick<SongInfo, "id" | "platform" | "path">;
export interface ManualLyricKeys {
  key: string;
  legacyKey?: string;
}

const encoder = new TextEncoder();

export function manualLyricKey({ platform, id, path }: ManualLyricSong): string | null {
  if (!id || !platform || (platform === "local" ? !path : !!path)) return null;
  // 本地曲目 ID 可能包含很长的目录路径，原样存入会超出桌面存储键的上限。
  const value = platform === "local" ? `sha256:${bytesToHex(sha256(encoder.encode(id)))}` : id;
  return JSON.stringify([platform, value]);
}

export function manualLyricKeys(song: ManualLyricSong): ManualLyricKeys | null {
  const key = manualLyricKey(song);
  if (!key) return null;
  return song.platform === "local"
    ? { key, legacyKey: JSON.stringify(["local", md5(song.id)]) }
    : { key };
}

export function isManualLyricKey(key: string): boolean {
  try {
    const value: unknown = JSON.parse(key);
    if (
      !Array.isArray(value) ||
      value.length !== 2 ||
      typeof value[0] !== "string" ||
      !value[0] ||
      typeof value[1] !== "string" ||
      !value[1]
    ) {
      return false;
    }
    return (
      (value[0] !== "local" || /^(?:[0-9a-f]{32}|sha256:[0-9a-f]{64})$/.test(value[1])) &&
      key === JSON.stringify(value)
    );
  } catch {
    return false;
  }
}

export function isManualLyric(value: unknown): value is LyricInfo {
  return (
    !!value &&
    typeof value === "object" &&
    "platform" in value &&
    typeof value.platform === "string" &&
    !!value.platform &&
    "id" in value &&
    typeof value.id === "string" &&
    !!value.id &&
    "lyric" in value &&
    typeof value.lyric === "string" &&
    "trans" in value &&
    typeof value.trans === "string" &&
    "roma" in value &&
    typeof value.roma === "string"
  );
}
