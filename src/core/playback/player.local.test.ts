import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toDroppedSong } from "@/platform/droppedAudio";
import { localEntry } from "@/test/fixtures/localMedia";
import { createPlaybackSongSnapshot } from "@/utils/song";

const mocks = vi.hoisted(() => ({
  song: {
    id: "mygo-local:file",
    platform: "local",
    path: "song.mp3",
    name: "Local",
    artists: "Artist",
    album: "Album",
    links: [],
  },
  music: { playSong: { id: "", platform: "", path: "", name: "" } },
  status: { playLoading: false, playStatus: false, playVolume: 1, playRate: 1 },
  setting: { playbackEngine: "web-audio", showSpectrums: true, smtcOpen: false },
  audio: {
    engineId: "web-audio",
    on: vi.fn(),
    off: vi.fn(),
    setEqualizerGains: vi.fn(),
    play: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    clearSource: vi.fn(),
    setEngine: vi.fn((id: string) => {
      mocks.audio.engineId = id;
    }),
    setVolume: vi.fn(),
    setRate: vi.fn(),
    seek: vi.fn(),
    getErrorCode: vi.fn(() => 0),
  },
  lookup: vi.fn(),
  history: vi.fn(),
  lyrics: vi.fn(),
}));

vi.mock("@/platform/library/localFilesSession", () => ({ nativeLocalEntry: mocks.lookup }));
vi.mock("@/platform/localAudioSession", () => ({
  localAudioBlocked: () => false,
  registerLocalAudioStopper: () => {},
  blockLocalAudio: () => () => {},
}));
vi.mock("@/stores", () => ({
  useMusicStore: () => mocks.music,
  useStatusStore: () => mocks.status,
  useSettingStore: () => mocks.setting,
  useDataStore: () => ({ setHistory: mocks.history }),
}));
vi.mock("./audioManager", () => ({ default: mocks.audio }));
vi.mock("./songManager", () => ({ default: { getPlaySongData: () => mocks.song } }));
vi.mock("./lyricManager", () => ({ default: { handleLyric: mocks.lyrics } }));
vi.mock("@/utils/env", () => ({ isElectron: false, isMygo: true, hasNativeSystemMedia: true }));
vi.mock("@/utils/helper", () => ({ shuffleArray: vi.fn() }));
vi.mock("@/utils/blob", () => ({ default: {} }));
vi.mock("@/api/radio", () => ({ listRadioSongs: vi.fn() }));
vi.mock("@/i18n", () => ({ t: (key: string) => key }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.song.id = "mygo-local:file";
  mocks.song.path = "song.mp3";
  mocks.setting.playbackEngine = "web-audio";
  mocks.audio.engineId = "web-audio";
  mocks.status.playVolume = 1;
  mocks.status.playLoading = false;
  mocks.status.playStatus = false;
  mocks.lookup.mockReturnValue({
    path: "/fixture/song.mp3",
    ref: { grantToken: "grant", fileId: "file", relativePath: "song.mp3", version: "one" },
  });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("window", {
    $message: { error: vi.fn(), warning: vi.fn() },
    __HE_MUSIC_GATEWAY_ORIGIN__: "http://127.0.0.1:1234/session",
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Player local file audio", () => {
  it.each([0, 0.5, 1])("同一首歌双向切换引擎时保留线性音量 %s", async (volume) => {
    mocks.status.playVolume = volume;
    const player = (await import("./player")).usePlayer();
    for (const engine of ["web-audio", "mpv", "web-audio"]) {
      mocks.setting.playbackEngine = engine;
      mocks.audio.setVolume.mockClear();
      mocks.audio.play.mockClear();
      await player.initPlayer(false);
      expect(mocks.audio.engineId).toBe(engine);
      expect(mocks.audio.setVolume).toHaveBeenCalledExactlyOnceWith(volume);
      expect(mocks.audio.setVolume).toHaveBeenCalledBefore(mocks.audio.play);
      expect(mocks.status.playVolume).toBe(volume);
    }
  });

  it("从已登记的拖入文件恢复进度，不依赖曲库目录", async () => {
    mocks.song.id = "mygo-local:drop:" + "a".repeat(64);
    mocks.lookup.mockReturnValue(undefined);
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetch);
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(false, 5000);
    const url = "http://127.0.0.1:1234/session/__local/audio?drop=" + "a".repeat(64);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ method: "HEAD" }));
    expect(mocks.audio.play).toHaveBeenCalledExactlyOnceWith(url, {
      fadeIn: false,
      autoPlay: false,
      seek: 5,
    });
  });

  it("拖入文件已移动时不播放并提示", async () => {
    mocks.song.id = "mygo-local:drop:" + "b".repeat(64);
    mocks.lookup.mockReturnValue(undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(true);
    expect(mocks.audio.play).not.toHaveBeenCalled();
    expect(mocks.status.playLoading).toBe(false);
    expect(window.$message.warning).toHaveBeenCalledWith("message.dropped_audio_missing");
  });

  it.each(["web-audio", "mpv"])("%s 播放从队列恢复的拖入文件时保留响度标签", async (engine) => {
    mocks.setting.playbackEngine = engine;
    mocks.lookup.mockReturnValue(undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true }));
    const { filename, size, metadata } = localEntry();
    const replayGain = { track_gain_db: -9, track_peak: 0.95 };
    const track = toDroppedSong({
      id: "a".repeat(64),
      filename,
      size,
      metadata: { ...metadata, replayGain },
    });
    const restored = structuredClone(createPlaybackSongSnapshot(track));
    const { default: songManager } = await import("./songManager");
    vi.spyOn(songManager, "getPlaySongData").mockReturnValue(restored);
    const player = (await import("./player")).usePlayer();

    await player.initPlayer(false);

    expect(mocks.audio.play).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("/__local/audio?drop="),
      expect.objectContaining({
        source: expect.objectContaining({ platform: "local", format: "mp3", replayGain }),
      }),
    );
  });

  it("loads the local HTTP URL and preserves the normal seek path", async () => {
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(false, 5000);
    const url = "http://127.0.0.1:1234/session/__local/audio?path=%2Ffixture%2Fsong.mp3";
    expect(mocks.audio.play).toHaveBeenCalledOnce();
    expect(mocks.audio.play.mock.calls[0][0]).toContain(url + "&v=");
    expect(mocks.audio.play.mock.calls[0][1]).toEqual({ fadeIn: false, autoPlay: false, seek: 5 });
    expect(mocks.audio.seek).not.toHaveBeenCalled();
    expect(mocks.history).toHaveBeenCalledOnce();
  });

  it("keeps a cached local path unavailable when no current backend ref exists", async () => {
    mocks.lookup.mockReturnValue(undefined);
    const player = (await import("./player")).usePlayer();
    await player.initPlayer();
    expect(mocks.audio.play).not.toHaveBeenCalled();
    expect(mocks.status.playLoading).toBe(false);
    await player.reloadLocalLyrics();
    expect(mocks.lyrics).not.toHaveBeenCalled();
  });

  it("切换歌词优先级只重新加载当前歌词，不改变音源或进度", async () => {
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(false, 5000);
    await player.reloadLocalLyrics();
    expect(mocks.lyrics).toHaveBeenCalledTimes(2);
    expect(mocks.lyrics).toHaveBeenLastCalledWith(
      mocks.song.id,
      "local",
      "song.mp3",
      undefined,
      expect.any(Function),
      true,
    );
    expect(mocks.audio.play).toHaveBeenCalledOnce();
    expect(mocks.audio.clearSource).toHaveBeenCalledOnce();
    expect(mocks.audio.pause).toHaveBeenCalledOnce();
    expect(mocks.audio.play).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ seek: 5 }),
    );
    expect(mocks.audio.seek).not.toHaveBeenCalled();
    expect(mocks.history).toHaveBeenCalledOnce();
  });
  it("passes the FLAC container hint to the browser driver", async () => {
    mocks.song.path = "我怀念的-孙燕姿.flac";
    mocks.lookup.mockReturnValue({ path: "/Music/我怀念的-孙燕姿.flac" });
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(false);
    const [url, options] = mocks.audio.play.mock.calls[0];
    expect(new URL(url).searchParams.get("path")).toBe("/Music/我怀念的-孙燕姿.flac");
    expect(options).toMatchObject({ source: { platform: "local", format: "flac" } });
  });
});
