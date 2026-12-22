import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadedPlayback } from "@/platform/download/downloadedPlayback";
import { localEntry } from "@/test/fixtures/localMedia";

const mocks = vi.hoisted(() => ({
  candidates: new Array<{ url: string }>(),
  song: { id: "online", platform: "test", name: "Online", links: [], path: undefined },
  next: { id: "next", platform: "test", name: "Next", links: [], path: undefined },
  music: {
    playSong: { id: "", platform: "", name: "", path: undefined },
    songCover: "",
    setSongLyric: vi.fn(),
  },
  status: {
    playLoading: false,
    playStatus: false,
    playVolume: 1,
    playRate: 1,
    getSongOffset: () => 0,
    playQuality: "320mp3",
    selectedQuality: "320mp3",
    playIndex: 0,
    playSongMode: "repeat",
    $patch: vi.fn(),
    autoClose: { enable: false, time: 30, remainTime: 0, waitSongEnd: true },
  },
  setting: {
    preferDownloaded: true,
    autoMixEnabled: false,
    playbackEngine: "web-audio",
    songLevel: "320mp3",
    smtcOpen: false,
  },
  analyze: vi.fn(),
  resolve: vi.fn(),
  online: vi.fn(),
  lyrics: vi.fn(),
  history: vi.fn(),
  owner: {},
  stopper: vi.fn(),
  audio: {
    on: vi.fn(),
    off: vi.fn(),
    setEqualizerGains: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    clearSource: vi.fn(),
    setEngine: vi.fn(),
    setVolume: vi.fn(),
    setRate: vi.fn(),
    getErrorCode: vi.fn(() => 0),
    currentTime: 4,
    duration: 30,
    src: "https://audio.fixture.invalid/current.mp3",
    paused: false,
    prepareAutoMix: vi.fn(),
    tryAutoMix: vi.fn<typeof import("./audioManager").default.tryAutoMix>(),
    cancelAutoMix: vi.fn(),
    seek: vi.fn(),
  },
}));
vi.mock("@/core/audio-player/autoMix", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/core/audio-player/autoMix")>()),
  analyzeAutoMixEdge: mocks.analyze,
}));
vi.mock("@/platform/download/downloadedPlayback", () => ({
  resolveDownloadedPlayback: mocks.resolve,
  downloadedPlaybackCandidates: () => mocks.candidates.values(),
}));
vi.mock("@/platform/filesSession", () => ({
  filesSession: {
    get value() {
      return mocks.owner;
    },
  },
}));
vi.mock("@/platform/localAudioSession", () => ({
  localAudioBlocked: () => false,
  registerLocalAudioStopper: mocks.stopper,
}));
vi.mock("@/stores", () => ({
  useMusicStore: () => mocks.music,
  useStatusStore: () => mocks.status,
  useSettingStore: () => mocks.setting,
  useDataStore: () => ({ setHistory: mocks.history, playList: [mocks.song, mocks.next] }),
}));
vi.mock("./audioManager", () => ({ default: mocks.audio }));
vi.mock("./songManager", () => ({
  default: {
    getPlaySongData: () => mocks.song,
    getOnlineSource: mocks.online,
    getCoverColor: vi.fn(),
    getPlayerInfoObj: () => ({ name: "Online", artist: "Artist" }),
  },
}));
vi.mock("./playbackQuality", () => ({
  selectPlaybackQuality: () => ({ name: "320mp3", format: "mp3" }),
}));
vi.mock("./lyricManager", () => ({
  default: {
    handleLyric: mocks.lyrics,
    previewLyric: async () => undefined,
    calculateLyricIndex: () => -1,
  },
}));
vi.mock("@/utils/env", () => ({ isMygo: true, hasNativeSystemMedia: true }));
vi.mock("@/utils/helper", () => ({ shuffleArray: vi.fn() }));
vi.mock("@/api/radio", () => ({ listRadioSongs: vi.fn() }));
vi.mock("@/i18n", () => ({ t: (key: string) => key }));

let downloaded: DownloadedPlayback;
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.candidates.length = 0;
  mocks.setting.preferDownloaded = true;
  mocks.setting.autoMixEnabled = false;
  mocks.setting.playbackEngine = "web-audio";
  mocks.status.playLoading = false;
  mocks.status.playStatus = false;
  Object.assign(mocks.status.autoClose, { enable: false, remainTime: 0 });
  mocks.audio.currentTime = 4;
  mocks.status.playRate = 1;
  mocks.audio.duration = 30;
  mocks.audio.play.mockResolvedValue(undefined);
  mocks.audio.pause.mockResolvedValue(undefined);
  mocks.audio.clearSource.mockResolvedValue(undefined);
  mocks.online.mockResolvedValue({ url: "https://audio.fixture.invalid/song.mp3", format: "mp3" });
  downloaded = {
    key: "task:version",
    entry: localEntry(),
    url: "http://127.0.0.1/local.mp3",
    source: { platform: "local", format: "mp3" },
  };
  mocks.resolve.mockImplementation(async (_song, _quality, _engine, _owner, current, excluded) =>
    current() && !excluded.has(downloaded.key) ? downloaded : undefined,
  );
  vi.stubGlobal("window", { $message: { error: vi.fn() }, document: { title: "" } });
  vi.stubGlobal("navigator", {});
});
afterEach(() => vi.unstubAllGlobals());

describe("播放器已下载优先", () => {
  it.each(["完成", "未完成", "版本已变"])(
    "已下载备曲画像%s：只复用匹配结果，不阻塞规划或随进度重复",
    async (state) => {
      mocks.setting.autoMixEnabled = true;
      mocks.audio.duration = 180;
      mocks.audio.prepareAutoMix.mockReturnValue(true);
      const current = "blob:current";
      const next = "blob:next";
      const candidate = state === "版本已变" ? "blob:old" : next;
      mocks.candidates.push({ url: candidate });
      mocks.resolve.mockImplementation(async (song) => ({
        ...downloaded,
        url: song === mocks.song ? current : next,
      }));
      const edge = { duration: 180, trim: 0, power: Array<number>(80).fill(0.01) };
      const profile = { intro: 16, outro: 24, period: 0.5 };
      mocks.analyze.mockResolvedValue(edge);
      const terminate = vi.fn();
      const post = vi.fn();
      vi.stubGlobal(
        "Worker",
        class {
          onmessage!: (event: { data: unknown }) => void;
          terminate = terminate;
          postMessage(url: string) {
            post(url);
            if (url === current) this.onmessage({ data: { tail: edge, profile } });
            if (url === candidate && state !== "未完成")
              this.onmessage({ data: { head: edge, profile } });
          }
        },
      );
      const planner = vi.spyOn(await import("@/core/audio-player/autoMixPlanner"), "planMix");
      const player = (await import("./player")).usePlayer();
      (await import("@/core/audio-player/playbackCapabilities")).audioProcessingAvailable.value =
        true;
      Object.assign(mocks.audio, { engineId: "web-audio" });
      await player.initPlayer(true);
      mocks.audio.src = current;
      mocks.audio.on.mock.calls.find(([event]) => event === "playing")?.[1]();
      const tick = mocks.audio.on.mock.calls.find(([event]) => event === "timeupdate")?.[1];
      tick();
      tick();
      await vi.waitFor(() => expect(post.mock.calls).toEqual([[current], [candidate]]));
      expect(mocks.audio.prepareAutoMix).not.toHaveBeenCalled();
      mocks.audio.currentTime = 165;
      tick();
      await vi.waitFor(() => expect(mocks.audio.prepareAutoMix).toHaveBeenCalledOnce());
      expect(post).toHaveBeenLastCalledWith(next);
      if (state === "完成") expect(mocks.analyze).not.toHaveBeenCalled();
      else
        expect(mocks.analyze).toHaveBeenCalledExactlyOnceWith(
          next,
          "head",
          expect.any(AbortSignal),
        );
      expect(planner).toHaveBeenCalledWith(
        expect.objectContaining({
          outgoingProfile: profile,
          incomingProfile: state === "完成" ? profile : undefined,
          tail: edge,
        }),
      );
      player.cancelAutoMix();
      await vi.waitFor(() => expect(terminate).toHaveBeenCalledTimes(state === "版本已变" ? 3 : 2));
      planner.mockRestore();
    },
  );

  it.each([26, 3])(
    "同专辑长曲在 1.5 倍速下剩余 %s 秒，分析失败或晚入也可交接",
    async (remaining) => {
      mocks.setting.autoMixEnabled = true;
      Object.assign(mocks.song, { album: "同专辑" });
      Object.assign(mocks.next, { album: "同专辑" });
      mocks.audio.duration = 600;
      mocks.status.playRate = 1.5;
      mocks.audio.currentTime = 600 - remaining * 1.5;
      mocks.analyze.mockRejectedValue(new Error("unsupported"));
      mocks.resolve.mockResolvedValue(undefined);
      mocks.audio.prepareAutoMix.mockReturnValue(true);
      mocks.audio.tryAutoMix.mockResolvedValue(true);
      const player = (await import("./player")).usePlayer();
      (await import("@/core/audio-player/playbackCapabilities")).audioProcessingAvailable.value =
        true;
      Object.assign(mocks.audio, { engineId: "web-audio" });
      await player.initPlayer(true);
      mocks.audio.src = "https://audio.fixture.invalid/current.flac";
      mocks.audio.on.mock.calls.find(([event]) => event === "playing")?.[1]();
      const tick = mocks.audio.on.mock.calls.find(([event]) => event === "timeupdate")?.[1];
      tick();
      await vi.waitFor(() => expect(mocks.audio.prepareAutoMix).toHaveBeenCalledOnce());
      if (remaining > 5) {
        expect(mocks.analyze).toHaveBeenCalledTimes(2);
        mocks.audio.currentTime = 592.5;
        tick();
      }
      expect(mocks.audio.tryAutoMix.mock.calls[0][0].seconds).toBe(Math.min(remaining, 5));
      player.cancelAutoMix();
    },
  );

  it.each([
    { name: "在线 → 在线", fromDownload: false, toDownload: false },
    { name: "在线 → 已下载", fromDownload: false, toDownload: true },
    { name: "已下载 → 在线", fromDownload: true, toDownload: false },
    { name: "已下载 → 已下载", fromDownload: true, toDownload: true },
    { name: "mpv 在线 → 已下载", fromDownload: false, toDownload: true, mpv: true },
    { name: "下一首目录在预读后撤销", fromDownload: false, toDownload: true, revoke: true },
    { name: "定时停止等待当前歌曲播完", fromDownload: false, toDownload: false, sleepTimer: true },
  ])(
    "AutoMix 交接在线歌曲：$name",
    async ({ fromDownload, toDownload, revoke, sleepTimer, mpv }) => {
      mocks.setting.autoMixEnabled = true;
      const firstDownload = { ...downloaded, url: "http://127.0.0.1/current.mp3" };
      mocks.resolve.mockImplementation(async (song) => {
        if (song === mocks.song) return fromDownload ? firstDownload : undefined;
        return toDownload ? downloaded : undefined;
      });
      const edge = {
        duration: 30,
        trim: 1,
        power: [...Array<number>(20).fill(0.0001), ...Array<number>(60).fill(0.01)],
        music: { beat: { period: 0.5, phase: 0.2 } },
      };
      mocks.analyze.mockResolvedValue(edge);
      mocks.audio.prepareAutoMix.mockReturnValue(true);
      mocks.audio.tryAutoMix.mockImplementation(async (_plan, _source, owns, commit) => {
        if (!owns()) return false;
        commit();
        return true;
      });
      const player = (await import("./player")).usePlayer();
      const capabilities = await import("@/core/audio-player/playbackCapabilities");
      capabilities.audioProcessingAvailable.value = !mpv;
      mocks.setting.playbackEngine = mpv ? "mpv" : "web-audio";
      Object.assign(mocks.audio, { engineId: mpv ? "mpv" : "web-audio" });
      await player.initPlayer(true);
      mocks.audio.src = fromDownload
        ? firstDownload.url
        : "https://audio.fixture.invalid/current.mp3";
      mocks.audio.on.mock.calls.find(([event]) => event === "playing")?.[1]();
      const timeupdate = mocks.audio.on.mock.calls.find(([event]) => event === "timeupdate")?.[1];
      timeupdate();

      await vi.waitFor(() => expect(mocks.audio.prepareAutoMix).toHaveBeenCalledOnce());
      expect(mocks.resolve).toHaveBeenCalledTimes(2);
      if (mpv) {
        expect(mocks.resolve.mock.calls.every((call) => call[2] === "mpv")).toBe(true);
      } else {
        expect(mocks.analyze).toHaveBeenCalledWith(
          mocks.audio.src,
          "tail",
          expect.any(AbortSignal),
        );
      }
      expect(mocks.audio.prepareAutoMix).toHaveBeenCalledWith(
        toDownload ? downloaded.url : "https://audio.fixture.invalid/song.mp3",
        { duration: 30, trim: 1, cue: 1.2 },
        expect.objectContaining({ platform: toDownload ? "local" : "test", format: "mp3" }),
      );
      expect(mocks.online).toHaveBeenCalledTimes(Number(!fromDownload) + Number(!toDownload));

      mocks.audio.currentTime = 26;
      if (sleepTimer) {
        Object.assign(mocks.status.autoClose, { enable: true, remainTime: 3 });
        timeupdate();
        expect(mocks.audio.tryAutoMix).not.toHaveBeenCalled();
        mocks.status.autoClose.remainTime = 0;
        mocks.audio.on.mock.calls.find(([event]) => event === "ended")?.[1]();
        expect(mocks.status.autoClose.enable).toBe(false);
        expect(mocks.audio.pause).toHaveBeenCalled();
        expect(mocks.music.playSong).toBe(mocks.song);
        return;
      }
      if (revoke) {
        mocks.audio.cancelAutoMix.mockClear();
        mocks.stopper.mock.calls[0][0](downloaded.entry.ref.grantToken);
        timeupdate();
        expect(mocks.audio.cancelAutoMix).toHaveBeenCalledOnce();
        expect(mocks.audio.clearSource).not.toHaveBeenCalled();
        expect(mocks.audio.tryAutoMix).not.toHaveBeenCalled();
        expect(mocks.music.playSong).toBe(mocks.song);
        return;
      }
      timeupdate();
      expect(mocks.audio.tryAutoMix.mock.calls[0][0]).toEqual({
        tail: 1,
        start: 3,
        seconds: 3,
        cue: 1.2,
      });
      expect(mocks.music.playSong).toBe(mocks.next);
      expect(mocks.lyrics).toHaveBeenLastCalledWith(
        mocks.next.id,
        mocks.next.platform,
        undefined,
        toDownload ? downloaded.entry : undefined,
        expect.any(Function),
        true,
      );
    },
  );

  it("本地文件播放保留在线身份并使用文件歌词", async () => {
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(false, 3000);
    expect(mocks.audio.play).toHaveBeenCalledWith(
      downloaded.url,
      expect.objectContaining({ autoPlay: false, seek: 3, source: downloaded.source }),
    );
    expect(mocks.online).not.toHaveBeenCalled();
    expect(mocks.music.playSong).toBe(mocks.song);
    await player.reloadLocalLyrics();
    expect(mocks.lyrics).toHaveBeenCalledTimes(2);
    expect(mocks.lyrics).toHaveBeenLastCalledWith(
      "online",
      "test",
      undefined,
      downloaded.entry,
      expect.any(Function),
      true,
    );
    expect(mocks.audio.play).toHaveBeenCalledOnce();
    expect(mocks.history).toHaveBeenCalledWith(mocks.song);
  });

  it("关闭偏好或没有有效文件时正常在线取源", async () => {
    mocks.setting.preferDownloaded = false;
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(false);
    await player.reloadLocalLyrics();
    expect(mocks.lyrics).toHaveBeenCalledOnce();
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.online).toHaveBeenCalledOnce();
  });

  it("本地副本失败后回退在线一次并保留进度", async () => {
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(false);
    const handler = mocks.audio.on.mock.calls.find(([name]) => name === "error")?.[1];
    handler({ detail: { errorCode: 2, errorMessage: "missing" } });
    await vi.waitFor(() => expect(mocks.online).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(mocks.audio.play).toHaveBeenCalledTimes(2));
    expect(mocks.audio.play.mock.calls[1][1]).toMatchObject({ autoPlay: false, seek: 4 });
  });

  it("预检期间暂停不会在文件就绪后自动出声", async () => {
    let finish!: (value: DownloadedPlayback) => void;
    mocks.resolve.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const player = (await import("./player")).usePlayer();
    const pending = player.initPlayer(true);
    await player.pause();
    finish(downloaded);
    await pending;
    expect(mocks.audio.play.mock.calls[0][1].autoPlay).toBe(false);
  });

  it("目录撤销能够停止以在线身份播放的本地文件", async () => {
    const player = (await import("./player")).usePlayer();
    await player.initPlayer(false);
    const stop = mocks.stopper.mock.calls[0][0];
    stop("grant");
    expect(mocks.audio.clearSource).toHaveBeenCalled();
    expect(mocks.status.playLoading).toBe(false);
    expect(mocks.status.playStatus).toBe(false);
  });
});
