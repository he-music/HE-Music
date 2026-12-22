import type { SongInfo } from "@/types/main.hemusic";
import { localPlaybackAudioInfo } from "@/core/audio-player/playbackAudioInfo";
import { mygoGatewayOrigin } from "./gateway";
import { localSongQuality } from "./library/librarySongRows";
import type { DroppedAudio } from "./mygo.bindings";

const prefix = "mygo-local:drop:";
const idPattern = /^[0-9a-f]{64}$/;

export function droppedAudioURL(kind: "audio" | "artwork" | "lyrics", songId: string) {
  const id = songId.startsWith(prefix) ? songId.slice(prefix.length) : "";
  if (!idPattern.test(id)) return undefined;
  const gateway = mygoGatewayOrigin();
  return gateway ? `${gateway}/__local/${kind}?drop=${id}` : undefined;
}

/** 保留当前曲目作为插入锚点；重复拖入的曲目移到队列中的新位置。 */
export function insertDroppedSongs(
  queue: SongInfo[],
  dropped: SongInfo[],
  current: SongInfo | undefined,
) {
  const key = ({ id, platform }: SongInfo) => JSON.stringify([platform, id]);
  const currentKey = current && key(current);
  const batch = new Map(dropped.map((song) => [key(song), song]));
  const next = queue.filter((song) => key(song) === currentKey || !batch.has(key(song)));
  const anchor = next.findIndex((song) => key(song) === currentKey);
  if (anchor >= 0 && currentKey) batch.delete(currentKey);
  next.splice(anchor + 1, 0, ...batch.values());
  return { queue: next, currentIndex: anchor };
}

export function toDroppedSong(track: DroppedAudio): SongInfo {
  const { id, filename, size, metadata } = track;
  const audioInfo = localPlaybackAudioInfo(metadata);
  return {
    id: prefix + id,
    name: metadata.Title || filename,
    subtitle: "",
    artists: metadata.Artists.join(" / "),
    album: metadata.Album,
    duration: metadata.DurationSeconds,
    quality: localSongQuality(metadata),
    path: filename,
    size,
    ...(metadata.replayGain ? { localReplayGain: metadata.replayGain } : {}),
    ...(audioInfo ? { localAudioInfo: audioInfo } : {}),
    mv_id: "",
    platform: "local",
    links: [],
    cover: "/images/song.jpg?asset",
  };
}
