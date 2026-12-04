import { afterEach, expect, it, vi } from "vitest";
import type { SongInfo } from "@/types/main.hemusic";
import { droppedAudioURL, insertDroppedSongs } from "./droppedAudio";
import { isMygoGatewayResourceUrl } from "./gateway";

const song = (id: string, platform = "local"): SongInfo => ({
  id,
  platform,
  name: id,
  subtitle: "",
  duration: 0,
  album: "",
  artists: "",
  cover: "",
  links: [],
  mv_id: "",
});

afterEach(() => vi.unstubAllGlobals());

it("按拖入顺序插到当前曲目之后，移动重复项而不覆盖其他来源的同 ID 曲目", () => {
  const [first, current, existing, other, added] = [
    song("first"),
    song("current"),
    song("existing"),
    song("existing", "online"),
    song("added"),
  ];
  const previous = [first, existing, current, other];
  expect(insertDroppedSongs(previous, [added, current, existing, added], current)).toEqual({
    queue: [first, current, added, existing, other],
    currentIndex: 1,
  });
  expect(previous).toEqual([first, existing, current, other]);
});

it("空队列可直接播放，且不接受网页或任意路径作为拖入资源", () => {
  const id = "mygo-local:drop:" + "1".repeat(64);
  const track = song(id);
  expect(insertDroppedSongs([], [track], undefined)).toEqual({ queue: [track], currentIndex: -1 });
  expect(droppedAudioURL("audio", id)).toBeUndefined();
  vi.stubGlobal("window", { __HE_MUSIC_GATEWAY_ORIGIN__: "http://127.0.0.1:1234/session" });
  expect(droppedAudioURL("audio", "mygo-local:drop:/tmp/song.mp3")).toBeUndefined();
  expect(isMygoGatewayResourceUrl(droppedAudioURL("audio", id) ?? "")).toBe(true);
});
