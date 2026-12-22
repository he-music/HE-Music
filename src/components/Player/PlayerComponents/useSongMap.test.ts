import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { effectScope, nextTick, reactive, ref, type EffectScope } from "vue";
import type { TrackEnergy } from "@/core/audio-player/autoMixTrack";
import { useSongMap } from "./useSongMap";

const mocks = vi.hoisted(() => ({
  music: vi.fn(),
  status: vi.fn(),
  settings: vi.fn(),
  source: vi.fn(),
  readEnergy: vi.fn(),
}));
vi.mock("@/stores", () => ({
  useMusicStore: mocks.music,
  useStatusStore: mocks.status,
  useSettingStore: mocks.settings,
}));
vi.mock("@/core/playback/player", () => ({
  usePlayer: () => ({ getSongMapSource: mocks.source }),
}));
vi.mock("@/platform/library/localFilesSession", () => ({ nativeLocalEntry: vi.fn() }));
vi.mock("@/core/audio-player/autoMixTrackQueue", () => ({ readSongMapEnergy: mocks.readEnergy }));

const online = { id: "on", platform: "online", path: undefined as string | undefined };
const local = { id: "local", platform: "local", path: "/Music/song.wav" };
const trackKey = (song: typeof online) => JSON.stringify([song.platform, song.id, song.path]);
const source = ref<{ url: string; offset: number }>();
const music = reactive({
  playSong: online,
  songLyricTrack: trackKey(online),
  songLyric: {
    lrcData: [
      { startTime: 4000, endTime: 0, words: [{ startTime: 4000, endTime: 0, word: "云在山后" }] },
      {
        startTime: 22_000,
        endTime: 0,
        words: [{ startTime: 22_000, endTime: 0, word: "风在身旁" }],
      },
    ],
    yrcData: [],
  },
});
const status = reactive({ duration: 42_000, radioMode: false, getSongOffset: () => 0 });
let scope: EffectScope;

beforeEach(() => {
  vi.resetAllMocks();
  music.playSong = online;
  music.songLyricTrack = trackKey(online);
  source.value = undefined;
  status.duration = 42_000;
  status.radioMode = false;
  mocks.music.mockReturnValue(music);
  mocks.status.mockReturnValue(status);
  mocks.settings.mockReturnValue({ showYrc: true });
  mocks.source.mockImplementation(() => source.value);
  scope = effectScope();
});

afterEach(() => scope.stop());

it("在线流只用歌词，跳过 LRC 大空档，切回同一曲目复用段落分析", async () => {
  const { terrain } = scope.run(useSongMap)!;
  const sections = terrain.value.sections;
  expect(terrain.value.mode).toBe("lyrics");
  expect(sections).toContainEqual(expect.objectContaining({ kind: "break" }));
  expect(sections).toContainEqual(expect.objectContaining({ kind: "outro" }));
  expect(mocks.readEnergy).not.toHaveBeenCalled();

  music.playSong = { ...online, id: "another" };
  await nextTick();
  expect(terrain.value.mode).toBe("flat");
  music.playSong = online;
  await nextTick();
  expect(terrain.value.sections).toBe(sections);

  status.radioMode = true;
  expect(terrain.value.mode).toBe("flat");
  expect(terrain.value.sections).toHaveLength(0);
});

it("本地分析未完成时仍显示简图，切歌后丢弃迟到的能量", async () => {
  let resolve!: (result: TrackEnergy) => void;
  const promise = new Promise<TrackEnergy>((done) => {
    resolve = done;
  });
  mocks.readEnergy.mockReturnValue(promise);
  music.playSong = local;
  music.songLyricTrack = trackKey(local);
  source.value = { url: "blob:local", offset: 0 };
  const { terrain } = scope.run(useSongMap)!;
  expect(terrain.value.mode).toBe("lyrics");
  const signal = mocks.readEnergy.mock.calls[0][1] as AbortSignal;
  music.playSong = online;
  music.songLyricTrack = trackKey(online);
  source.value = undefined;
  await nextTick();
  expect(signal.aborted).toBe(true);
  resolve({ durationMs: 42_000, power: [0, 0.1, 1] });
  await Promise.resolve();
  expect(terrain.value.mode).toBe("lyrics");
});

it("同 platform、id、duration 的在线流复用已下载版本的包络，不再次读音频", async () => {
  music.playSong = { ...online, id: "downloaded" };
  music.songLyricTrack = trackKey(music.playSong);
  source.value = { url: "blob:downloaded", offset: 0 };
  mocks.readEnergy.mockResolvedValue({ durationMs: 42_000, power: [0, 0.1, 1] });
  const { terrain } = scope.run(useSongMap)!;
  await Promise.resolve();
  expect(terrain.value.mode).toBe("full");
  source.value = undefined;
  await nextTick();
  expect(terrain.value.mode).toBe("full");
  status.duration = 42_001;
  await nextTick();
  expect(terrain.value.mode).toBe("lyrics");
  expect(mocks.readEnergy).toHaveBeenCalledOnce();
});
