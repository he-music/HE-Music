import { beforeEach, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import type { SongLyric } from "@/types/lyric";
import { useStatusStore } from "@/stores/status";
import { localEntry } from "@/test/fixtures/localMedia";
import type { ScanEntry } from "@/platform/mygo.bindings";
import type { SongInfo } from "@/types/main.hemusic";
import { manualLyricKey, manualLyricKeys } from "@/utils/manualLyricRecord";
import { manualLyrics } from "@/utils/manualLyrics";
import lyricManager from "./lyricManager";

const mocks = vi.hoisted(() => {
  const song: SongInfo = {
    id: "shared-id",
    platform: "netease",
    name: "歌名",
    subtitle: "",
    duration: 30,
    mv_id: "",
    album: "",
    links: [],
    cover: "",
  };
  return {
    database: new Map<string, unknown>(),
    save: vi.fn(),
    remove: vi.fn(),
    online: vi.fn(),
    local: vi.fn(),
    entries: [] as ScanEntry[],
    song,
    lyrics: { lrcData: [], yrcData: [] } as SongLyric,
  };
});

vi.mock("@/platform/applicationStorage", () => ({
  manualLyricsDatabase: {},
  createApplicationDatabase: () => ({
    getItem: async (key: string) => mocks.database.get(key),
    setItem: async (key: string, value: unknown) => {
      await mocks.save();
      mocks.database.set(key, structuredClone(value));
    },
    removeItem: async (key: string) => {
      await mocks.remove(key);
      mocks.database.delete(key);
    },
    clear: async () => mocks.database.clear(),
    keys: async () => [...mocks.database.keys()],
  }),
}));
vi.mock("@/stores", async () => ({
  ...(await import("@/stores/status")),
  useMusicStore: () => ({
    playSong: mocks.song,
    get songLyric() {
      return mocks.lyrics;
    },
    setSongLyric(data: Partial<SongLyric>) {
      mocks.lyrics = { lrcData: data.lrcData ?? [], yrcData: data.yrcData ?? [] };
    },
  }),
  useSettingStore: () => ({ localLyricPriority: "embedded", showYrc: true }),
}));
vi.mock("@/api/song", () => ({ songLyric: mocks.online }));
vi.mock("@/platform/filesSession", () => ({
  filesSession: {
    value: {
      ready: { value: true },
      get libraryEntries() {
        return mocks.entries;
      },
    },
  },
}));
vi.mock("@/platform/library/localFilesSession", () => ({
  nativeLocalEntry: () => mocks.entries[0],
}));
vi.mock("@/platform/localResource", () => ({ readLocalLyrics: mocks.local }));

const key = JSON.stringify(["netease", "shared-id"]);
const onlineKeys = { key };
const manual = {
  platform: "kugou",
  id: "candidate-id",
  lyric: "[00:00.00]<0,1000>首句\n[00:20.00]<0,1000>下一句",
  trans: "[00:00.00]translation",
  roma: "[00:00.00]romanization",
};
const load = (download?: ScanEntry) =>
  lyricManager.handleLyric(mocks.song.id, mocks.song.platform, mocks.song.path, download);
const lyricText = (index = 0) =>
  mocks.lyrics.lrcData[index]?.words.map((word) => word.word).join("");

function legacyLocalSong() {
  mocks.song.platform = "local";
  mocks.song.id = "本地歌曲共享 ID";
  mocks.song.path = mocks.entries[0].relativePath;
  mocks.local.mockResolvedValue("[00:00.00]内嵌歌词");
  const keys = manualLyricKeys(mocks.song);
  const legacyKey = '["local","4a3b42971a19b739d5b350fc63561193"]';
  if (!keys?.legacyKey) throw new Error("本地歌曲缺少兼容键");
  expect(keys.legacyKey).toBe(legacyKey);
  expect(keys.key).toBe(
    '["local","sha256:ae4d3aaa381a3abcabceee7ccdbd46de19f233a235d2fd14a7db85e88cd9caf4"]',
  );
  mocks.database.set(legacyKey, manual);
  useStatusStore().manualLyricOffsets[legacyKey] = -0.37;
  return { key: keys.key, legacyKey };
}

beforeEach(() => {
  setActivePinia(createPinia());
  mocks.database.clear();
  mocks.song.id = "shared-id";
  mocks.song.platform = "netease";
  delete mocks.song.path;
  mocks.lyrics = { lrcData: [], yrcData: [] };
  mocks.entries = [localEntry()];
  mocks.save.mockReset();
  mocks.remove.mockReset();
  mocks.local.mockReset().mockResolvedValue("[00:00.00]下载歌词");
  mocks.online.mockReset().mockResolvedValue({ lyric: "[00:00.00]默认歌词" });
});

it("优先读取保存的原始歌词，在暂停位置计算索引，恢复后只读取下载版原歌词", async () => {
  const status = useStatusStore();
  const song = mocks.song;
  status.setSongOffset(song, 620);
  status.currentTime = 20_100;
  await lyricManager.saveManualLyric(onlineKeys, manual);
  expect(await manualLyrics.get(key)).toEqual(manual);
  await load(mocks.entries[0]);
  expect(mocks.local).not.toHaveBeenCalled();
  expect(mocks.online).not.toHaveBeenCalled();
  expect(status.lyricIndex).toBe(1);
  expect(status.getSongOffset(song)).toBe(0);
  expect(lyricText(status.lyricIndex)).toBe("下一句");
  expect(mocks.lyrics.yrcData[0]).toMatchObject({
    translatedLyric: "translation",
    romanLyric: "romanization",
  });
  status.incSongOffset(song, -500);
  expect(status.getSongOffset(song)).toBe(-500);
  await lyricManager.restoreDefaultLyric(onlineKeys);
  await load(mocks.entries[0]);
  expect(lyricText()).toBe("下载歌词");
  expect(status.lyricIndex).toBe(0);
  expect(status.getSongOffset(song)).toBe(620);
  expect(status.manualLyricOffsets).toEqual({});
  expect(await manualLyrics.get(key)).toBeNull();
  expect(mocks.online).not.toHaveBeenCalled();
});

it("同 ID 不同音乐平台互不影响；配额失败保留旧选择；全清不改默认偏移", async () => {
  await lyricManager.saveManualLyric(onlineKeys, manual);
  mocks.save.mockRejectedValueOnce(new Error("QuotaExceededError"));
  await expect(lyricManager.saveManualLyric(onlineKeys, { ...manual, id: "new" })).rejects.toThrow(
    "Quota",
  );
  expect(await manualLyrics.get(key)).toEqual(manual);
  expect(await manualLyrics.usage()).toEqual({ count: 1, bytes: expect.any(Number) });
  mocks.song.platform = "qq";
  await load();
  expect(lyricText()).toBe("默认歌词");
  expect(mocks.online).toHaveBeenCalledExactlyOnceWith("shared-id", "qq");
  const status = useStatusStore();
  status.currentTimeOffsetMap = { "netease-shared-id": 0.5 };
  status.manualLyricOffsets = { [key]: -0.5 };
  await lyricManager.clearManualLyrics();
  expect(await manualLyrics.usage()).toEqual({ count: 0, bytes: 0 });
  expect(status.manualLyricOffsets).toEqual({});
  expect(status.currentTimeOffsetMap).toEqual({ "netease-shared-id": 0.5 });
});

it("不会把预览空内容写入，也不为缺少本地路径的曲目生成替换键", async () => {
  await expect(
    lyricManager.saveManualLyric(onlineKeys, { ...manual, lyric: "[00:00.00] " }),
  ).rejects.toThrow();
  expect(await manualLyrics.get(key)).toBeNull();
  expect(manualLyricKey({ ...mocks.song, path: "album/song.mp3" })).toBeNull();
  expect(manualLyricKey({ ...mocks.song, platform: "local" })).toBeNull();
});

it("为本地歌曲保存独立的歌词选择，切回时仍生效，恢复后按原优先级读取本地歌词", async () => {
  mocks.local.mockResolvedValue("[00:00.00]内嵌歌词");
  mocks.song.platform = "local";
  mocks.song.path = mocks.entries[0].relativePath;
  const localKeys = manualLyricKeys(mocks.song);
  if (!localKeys) throw new Error("本地歌曲缺少手动歌词键");
  const { key: localKey } = localKeys;
  const status = useStatusStore();
  status.setSongOffset(mocks.song, 500);

  await lyricManager.saveManualLyric(onlineKeys, { ...manual, lyric: "[00:00.00]在线手动歌词" });
  await lyricManager.saveManualLyric(localKeys, manual);
  await load();
  expect(lyricText()).toBe("首句");
  expect(status.manualLyricTarget).toBe(localKey);
  expect(status.getSongOffset(mocks.song)).toBe(0);
  status.setSongOffset(mocks.song, -250);
  expect(mocks.local).not.toHaveBeenCalled();

  mocks.song.id = "another-local-song";
  await load();
  expect(lyricText()).toBe("内嵌歌词");
  expect(status.manualLyricTarget).toBeNull();

  mocks.song.id = "shared-id";
  await load();
  expect(lyricText()).toBe("首句");
  expect(status.getSongOffset(mocks.song)).toBe(-250);
  expect(mocks.local).toHaveBeenCalledTimes(1);

  mocks.local.mockClear().mockResolvedValueOnce("").mockResolvedValueOnce("[00:00.00]同名歌词");
  await lyricManager.restoreDefaultLyric(localKeys);
  await load();
  expect(status.manualLyricTarget).toBeNull();
  expect(status.getSongOffset(mocks.song)).toBe(500);
  expect(lyricText()).toBe("同名歌词");
  expect(mocks.local.mock.calls.map(([, source]) => source)).toEqual(["embedded", "sidecar"]);
  expect(mocks.online).not.toHaveBeenCalled();
  expect(await manualLyrics.get(localKey)).toBeNull();
  expect(await manualLyrics.get(key)).toMatchObject({ lyric: "[00:00.00]在线手动歌词" });
});

it("只迁移实际读取的旧手动歌词，同时保留歌词偏移", async () => {
  const { key, legacyKey } = legacyLocalSong();
  const unrelated = JSON.stringify(["local", "0".repeat(32)]);
  mocks.database.set(unrelated, manual);

  await load();
  const status = useStatusStore();
  expect(lyricText()).toBe("首句");
  expect(status.manualLyricTarget).toBe(key);
  expect(status.getSongOffset(mocks.song)).toBe(-370);
  expect(status.manualLyricOffsets).toEqual({ [key]: -0.37 });
  expect(await manualLyrics.get(key)).toEqual(manual);
  expect(await manualLyrics.get(legacyKey)).toBeNull();
  expect(await manualLyrics.get(unrelated)).toEqual(manual);

  await load();
  expect(mocks.save).toHaveBeenCalledOnce();
});

it("迁移写入失败时继续使用旧歌词和偏移，下次加载重试", async () => {
  const { key, legacyKey } = legacyLocalSong();
  mocks.save.mockRejectedValueOnce(new Error("quota exceeded"));

  await load();
  const status = useStatusStore();
  expect(lyricText()).toBe("首句");
  expect(status.getSongOffset(mocks.song)).toBe(-370);
  expect(status.manualLyricOffsets[legacyKey]).toBe(-0.37);
  expect(await manualLyrics.get(legacyKey)).toEqual(manual);
  expect(await manualLyrics.get(key)).toBeNull();
  expect(mocks.remove).not.toHaveBeenCalled();

  await load();
  expect(await manualLyrics.get(key)).toEqual(manual);
  expect(await manualLyrics.get(legacyKey)).toBeNull();
  expect(status.manualLyricOffsets).toEqual({ [key]: -0.37 });
});

it("迁移失败后主动将偏移调回零，重试时不会恢复旧偏移", async () => {
  const { key, legacyKey } = legacyLocalSong();
  mocks.save.mockRejectedValueOnce(new Error("quota exceeded"));
  await load();

  const status = useStatusStore();
  status.setSongOffset(mocks.song, 0);
  await load();
  expect(status.getSongOffset(mocks.song)).toBe(0);
  expect(status.manualLyricOffsets).toEqual({});
  expect(await manualLyrics.get(key)).toEqual(manual);
  expect(await manualLyrics.get(legacyKey)).toBeNull();
});

it("旧键清理失败时优先读取新键，恢复默认时同时移除两个键", async () => {
  const keys = legacyLocalSong();
  mocks.remove.mockRejectedValueOnce(new Error("storage unavailable"));
  await load();
  expect(await manualLyrics.get(keys.legacyKey)).toEqual(manual);

  mocks.database.set(keys.key, { ...manual, lyric: "[00:00.00]新歌词" });
  await load();
  expect(lyricText()).toBe("新歌词");
  expect(mocks.save).toHaveBeenCalledOnce();

  await lyricManager.restoreDefaultLyric(keys);
  await load();
  expect(lyricText()).toBe("内嵌歌词");
  expect(await manualLyrics.get(keys.key)).toBeNull();
  expect(await manualLyrics.get(keys.legacyKey)).toBeNull();
  expect(useStatusStore().manualLyricOffsets).toEqual({});
});

it("迁移期间恢复默认不会重新写回旧歌词", async () => {
  const keys = legacyLocalSong();
  let releaseWrite = () => {};
  let startWrite = () => {};
  const started = new Promise<void>((resolve) => {
    startWrite = resolve;
  });
  mocks.save.mockImplementationOnce(() => {
    startWrite();
    return new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
  });

  const loading = load();
  await started;
  const restoring = lyricManager.restoreDefaultLyric(keys);
  releaseWrite();
  await Promise.all([loading, restoring]);
  expect(lyricText()).toBe("内嵌歌词");
  expect(await manualLyrics.get(keys.key)).toBeNull();
  expect(await manualLyrics.get(keys.legacyKey)).toBeNull();
  expect(useStatusStore().manualLyricOffsets).toEqual({});
});

it("默认在线词晚到时，不能覆盖同一首歌已经换上的歌词", async () => {
  let resolveOriginal: (value: { lyric: string }) => void = () => {};
  let started: () => void = () => {};
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  mocks.online.mockImplementationOnce(() => {
    started();
    return new Promise((resolve) => {
      resolveOriginal = resolve;
    });
  });
  const stale = load();
  await requestStarted;
  await lyricManager.saveManualLyric(onlineKeys, manual);
  await load(mocks.entries[0]);
  resolveOriginal({ lyric: "[00:00.00]迟到的默认歌词" });
  await stale;
  expect(lyricText()).toBe("首句");
  expect(useStatusStore().lyricLoading).toBe(false);
});
