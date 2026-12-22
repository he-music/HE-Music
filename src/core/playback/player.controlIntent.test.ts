import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, reactive } from "vue";
import type { SongInfo } from "@/types/main.hemusic";
import type { PlatformMpvPlayback, MpvSnapshot, MpvEvent } from "@/platform/mpvPlayback";
import { AxiosError, AxiosHeaders } from "axios";

import type { ControlCommand, ControlProvider } from "@/platform/controlSession";
import type { DownloadedPlayback } from "@/platform/download/downloadedPlayback";

interface PlaybackWarning {
  title?: string;
  content?: string;
  positiveText?: string;
  onPositiveClick?: () => unknown;
  onNegativeClick?: () => unknown;
  onClose?: () => unknown;
  onMaskClick?: () => unknown;
  onEsc?: () => unknown;
}

const mocks = vi.hoisted(() => ({
  mygo: true,
  destroyDialog: vi.fn(),
  engine: "web-audio" as "web-audio" | "mpv",
  downloaded: vi.fn<() => Promise<DownloadedPlayback | undefined>>(),
  preferDownloaded: false,
  mpv: undefined as PlatformMpvPlayback | undefined,
  music: {
    playSong: { id: "A", platform: "test", name: "A", path: "", links: [] as SongInfo["links"] },
    songCover: "cover",
    $patch: vi.fn(),
    resetMusicData: vi.fn(),
    radio: { id: "radio", platform: "test", pageIndex: 1, playIndex: 0, list: [] as SongInfo[] },
  },
  status: {
    $patch: vi.fn<(patch: Record<string, unknown>) => void>(),
    playIndex: 0,
    playSongMode: "repeat",
    radioMode: false,
    playStatus: false,
    playLoading: false,
    playVolume: 1,
    playRate: 1,
    currentTime: 0,
    progress: 0,
    lyricIndex: -1,
    duration: 180000,
    playQuality: "128mp3",
    selectedQuality: "128mp3",
    eqEnabled: false,
    autoClose: { enable: false, waitSongEnd: false, remainTime: 0, time: 0 },
  },
  data: { playList: [] as SongInfo[], setHistory: vi.fn(), playListOriginal: [] as SongInfo[] },
  url: vi.fn<() => Promise<string>>(),
  sink: vi.fn<(device: string) => Promise<void>>(async () => {}),
  device: vi.fn<() => string | undefined>(() => undefined),
  lyrics: vi.fn(),
  cover: vi.fn(),
  warning: vi.fn<(options: PlaybackWarning) => { destroy(): void }>(),
  ref: { grantToken: "grant", fileId: "B", version: "one", relativePath: "B.mp3" },
  radio: vi.fn(),
}));
vi.mock("@/stores", () => ({
  useMusicStore: () => mocks.music,
  useStatusStore: () => mocks.status,
  useDataStore: () => mocks.data,
  useSettingStore: () => ({
    get playbackEngine() {
      return mocks.engine;
    },
    set playbackEngine(engine) {
      mocks.engine = engine;
    },
    smtcOpen: false,
    showSpectrums: true,
    get preferDownloaded() {
      return mocks.preferDownloaded;
    },
    get playDevice() {
      return mocks.device();
    },
    getFadeTime: 0,
    songLevel: "128mp3",
  }),
}));
vi.mock("@/platform", () => ({
  platform: {
    get mpvPlayback() {
      return mocks.mpv;
    },
  },
}));
vi.mock("./songManager", () => ({
  default: {
    getPlaySongData: () =>
      mocks.status.radioMode
        ? mocks.music.radio.list[mocks.music.radio.playIndex]
        : mocks.data.playList[mocks.status.playIndex],
    getPlayerInfoObj: () => ({ name: mocks.music.playSong.name, artist: "Artist" }),
    getOnlineSource: async (_id: string, _platform: string, link?: { format: string }) => ({
      url: await mocks.url(),
      format: link?.format ?? "mp3",
    }),
    getCoverColor: mocks.cover,
  },
}));
vi.mock("./lyricManager", () => ({
  default: { handleLyric: mocks.lyrics, calculateLyricIndex: () => -1 },
}));
vi.mock("@/utils/env", () => ({
  isElectron: false,
  get isMygo() {
    return mocks.mygo;
  },
  hasNativeSystemMedia: true,
}));
vi.mock("@/utils/helper", () => ({ shuffleArray: (items: unknown[]) => items }));
vi.mock("@/utils/blob", () => ({ default: {} }));
vi.mock("@/api/radio", () => ({ listRadioSongs: mocks.radio }));
vi.mock("@/i18n", () => ({ t: (key: string) => key }));
vi.mock("@/platform/gateway", () => ({
  mygoGatewayOrigin: () => "",
  gatewayProxyUrl: (url: string) => url,
  isMygoGatewayResourceUrl: () => false,
}));
vi.mock("@/platform/localResource", () => ({
  localResourceURL: () => "http://127.0.0.1:1234/session/__local/audio?path=B.mp3",
}));
vi.mock("@/platform/download/downloadedPlayback", () => ({
  resolveDownloadedPlayback: mocks.downloaded,
}));
vi.mock("@/platform/library/localFilesSession", () => ({
  nativeLocalEntry: () => ({ path: `/fixture/${mocks.ref.fileId}.mp3`, ref: mocks.ref }),
  localFilesSession: { value: { entries: { value: [{ ref: mocks.ref }] } } },
}));

class InertMedia extends EventTarget {
  src = "";
  paused = true;
  currentTime = 0;
  duration = 180;
  volume = 1;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  crossOrigin: string | null = null;
  error: { code: number } | null = null;
  setSinkId = mocks.sink;
  load() {}
  removeAttribute() {
    this.src = "";
  }
  play = vi.fn(async () => {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const song = (id: string, path = ""): SongInfo => ({
  id,
  name: id,
  platform: "test",
  path,
  subtitle: "",
  duration: 180000,
  mv_id: "",
  album: "Album",
  artists: "Artist",
  cover: "cover",
  links: [{ name: "128mp3", quality: 128, format: "mp3", size: "1", url: "synthetic" }],
});
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};
const elements: InertMedia[] = [];
const stops: Array<() => Promise<void>> = [];
let player: ReturnType<typeof import("./player").usePlayer>;
let manager: typeof import("./audioManager").default;
let retry: (() => unknown) | undefined;

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.mygo = true;
  mocks.engine = "web-audio";
  mocks.mpv = undefined;
  mocks.preferDownloaded = false;
  mocks.downloaded.mockReset();
  mocks.music = reactive({
    playSong: { ...song("A"), path: "" },
    songCover: "cover",
    $patch: vi.fn(),
    resetMusicData: vi.fn(),
    radio: { id: "radio", platform: "test", pageIndex: 1, playIndex: 0, list: [] as SongInfo[] },
  });
  Object.assign(mocks.status, {
    playIndex: 0,
    playSongMode: "repeat",
    radioMode: false,
    playStatus: false,
    playLoading: false,
    playQuality: "128mp3",
    selectedQuality: "128mp3",
  });
  mocks.status.$patch.mockImplementation((patch) => {
    Object.assign(mocks.status, patch);
  });
  mocks.data.playList = [song("A"), song("B")];
  mocks.ref.fileId = "B";
  mocks.radio.mockReset();
  mocks.sink.mockReset().mockResolvedValue(undefined);
  mocks.device.mockReset().mockReturnValue(undefined);
  mocks.url.mockReset().mockResolvedValue("https://synthetic.invalid/current");

  mocks.warning.mockImplementation((options) => {
    retry = options.onNegativeClick;
    return { destroy: mocks.destroyDialog };
  });
  vi.stubGlobal("window", {
    document: { title: "" },
    location: { protocol: "https:" },
    $message: { error: vi.fn(), warning: vi.fn(), success: vi.fn() },
    $dialog: { warning: mocks.warning },
  });
  vi.stubGlobal("navigator", {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 404 })),
  );
  vi.stubGlobal("MediaError", {
    MEDIA_ERR_ABORTED: 1,
    MEDIA_ERR_NETWORK: 2,
    MEDIA_ERR_DECODE: 3,
    MEDIA_ERR_SRC_NOT_SUPPORTED: 4,
  });
  vi.stubGlobal("Audio", function () {
    const element = new InertMedia();
    elements.push(element);
    return element;
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  manager = (await import("./audioManager")).default;
  player = (await import("./player")).usePlayer();
});
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  await manager.clearSource();
  elements.length = 0;
  retry = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function expectPaused() {
  expect(manager.paused).toBe(true);
  expect(mocks.status.playStatus).toBe(false);
  expect(elements.every((element) => element.paused)).toBe(true);
}
async function shell(generation: number) {
  let emit: (command: ControlCommand) => void = () => {};
  const provider: ControlProvider = {
    start: vi.fn(async () => ({ generation, port: 25666 })),
    receipt: vi.fn(async () => {}),
    teardown: vi.fn(async () => {}),
    onCommand: (listener) => {
      emit = listener;
      return () => {};
    },
  };
  const control = (await import("@/composables/desktop/shellControl")).createShellControlSession(
    provider,
  );
  if (!control) throw new Error("Missing control shell");
  await control.start();
  stops.push(() => control.dispose());
  let requestId = 0;
  return {
    control,
    provider,
    emit: (action: string) => emit({ generation, requestId: ++requestId, action }),
  };
}

describe("Player 切换输出时的音质选择", () => {
  beforeEach(() => {
    vi.spyOn(manager, "setEngine").mockResolvedValue(undefined);
    vi.spyOn(manager, "play").mockResolvedValue(undefined);
    mocks.data.playList[0].links.push({
      name: "flac",
      quality: 1000,
      format: "flac",
      size: "1",
      url: "synthetic-flac",
    });
  });

  it.each(["mpv", "web-audio"] as const)(
    "切换到 %s 时保留当前音质，不被偏好覆盖",
    async (engine) => {
      mocks.engine = engine === "mpv" ? "web-audio" : "mpv";
      mocks.status.playQuality = "flac";
      mocks.status.selectedQuality = "flac";

      await player.changePlaybackOutput(engine);

      expect(mocks.engine).toBe(engine);
      expect(mocks.status.playQuality).toBe("flac");
      expect(mocks.status.selectedQuality).toBe("flac");
      expect(mocks.url).toHaveBeenCalledOnce();
      expect(manager.play).toHaveBeenCalledWith(
        "https://synthetic.invalid/current",
        expect.objectContaining({ source: expect.objectContaining({ format: "flac" }) }),
      );
      expect(window.$message.success).not.toHaveBeenCalled();
    },
  );

  it("目标内核不支持当前音质时，使用现有偏好回退", async () => {
    mocks.engine = "mpv";
    mocks.status.playQuality = "dsd";
    mocks.status.selectedQuality = "dsd";
    mocks.data.playList[0].links.push({
      name: "dsd",
      quality: 2000,
      format: "dsf",
      size: "1",
      url: "synthetic-dsd",
    });

    await player.changePlaybackOutput("web-audio");

    expect(mocks.status.playQuality).toBe("128mp3");
    expect(mocks.status.selectedQuality).toBe("dsd");
    expect(manager.play).toHaveBeenCalledWith(
      "https://synthetic.invalid/current",
      expect.not.objectContaining({ source: expect.anything() }),
    );
    expect(window.$message.success).not.toHaveBeenCalled();
  });

  it("正常加载歌曲仍使用音质偏好", async () => {
    mocks.status.playQuality = "flac";
    mocks.status.selectedQuality = "flac";

    await player.initPlayer();

    expect(mocks.status.playQuality).toBe("128mp3");
  });

  it("手动切换音质在播放确认后显示操作反馈", async () => {
    vi.mocked(manager.play).mockRestore();
    mocks.data.playList[0].links.push({
      name: "320mp3",
      quality: 320,
      format: "mp3",
      size: "1",
      url: "synthetic",
    });
    await player.changeQuality("320mp3");

    expect(mocks.status.playQuality).toBe("320mp3");
    expect(window.$message.success).not.toHaveBeenCalled();
    currentMedia().dispatchEvent(new Event("playing"));
    expect(window.$message.success).toHaveBeenCalledWith("message.change_quality_to");
  });
});

function mpvProvider() {
  let snapshot: MpvSnapshot = {
    lifecycle: 1,
    session: 0,
    sequence: 1,
    state: "idle",
    position: 0,
    duration: 180,
    rate: 1,
    volume: 1,
    source: "",
    device: "auto",
    error: null,
    sampleRate: 0,
    supportsEqualizer: false,
  };
  let listener: ((event: MpvEvent) => void) | undefined;
  const emit = (type: MpvEvent["type"], patch: Partial<MpvSnapshot>) =>
    listener?.({ type, snapshot: update(patch) });
  const update = (patch: Partial<MpvSnapshot>) =>
    (snapshot = { ...snapshot, ...patch, sequence: snapshot.sequence + 1 });
  const provider: PlatformMpvPlayback = {
    capabilities: {
      supportsRate: true,
      supportsSinkId: true,
      supportsSpectrum: false,
      supportsFade: false,
    },
    initialize: vi.fn(async () => snapshot),
    load: vi.fn(async (_lifecycle, request) =>
      update({
        session: snapshot.session + 1,
        source: request.url,
        sampleRate: 0,
        position: request.start,
        state: "paused",
        error: null,
      }),
    ),
    play: vi.fn(async () => {
      emit("play", { state: "playing" });
      emit("playing", { state: "playing" });
    }),
    pause: vi.fn(async () => {
      if (snapshot.state === "playing") emit("pause", { state: "paused" });
    }),
    clearSource: vi.fn(async () =>
      update({
        session: snapshot.session + 1,
        source: "",
        sampleRate: 0,
        state: "idle",
        position: 0,
        error: null,
      }),
    ),
    stop: vi.fn(async () => update({ source: "", state: "idle", position: 0 })),
    seek: vi.fn(async (_lifecycle, _session, position) => {
      update({ position });
    }),
    setVolume: vi.fn(async () => {}),
    setReplayGainDb: vi.fn(async () => {}),
    setEqualizer: vi.fn(async () => {}),
    setRate: vi.fn(async () => {}),
    setOutputDevice: vi.fn(async () => {}),
    getOutputDevices: vi.fn(async () => []),
    snapshot: vi.fn(async () => snapshot),
    destroy: vi.fn(async () => {}),
    onEvent: vi.fn((callback) => {
      listener = callback;
      return () => {
        listener = undefined;
      };
    }),
    teardown: vi.fn(),
  };
  return { ...provider, emit, send: (event: MpvEvent) => listener?.(event) };
}

function currentMedia() {
  const element = elements.at(-1);
  if (!element) throw new Error("Missing media element");
  return element;
}

function failMedia(code: number) {
  const element = currentMedia();
  element.error = { code };
  element.dispatchEvent(new Event("error"));
}

function mpvWarning() {
  const options = mocks.warning.mock.calls.find(
    ([options]) => options.title === "mygo.audio.compatibility_title",
  )?.[0];
  if (!options) throw new Error("Missing mpv recovery dialog");
  return options;
}

it("EQ 预览随 mpv 输入采样率更新，播放进度不触发重算，切回 Web Audio 不沿用旧值", async () => {
  const { previewEqualizer } = await import("@/core/audio-player/equalizer");
  const rates: number[] = [];
  vi.stubGlobal(
    "OfflineAudioContext",
    class {
      constructor(
        _channels: number,
        _length: number,
        readonly sampleRate: number,
      ) {
        if (sampleRate > 96000) throw new RangeError("unsupported sample rate");
        rates.push(sampleRate);
      }
    },
  );
  const provider = mpvProvider();
  mocks.mpv = provider;
  await manager.setEngine("mpv");
  await manager.play("first");
  const curve = computed(() => previewEqualizer([], manager.equalizerSampleRate.value));
  expect(curve.value).toBeDefined();
  provider.emit("loadedmetadata", { sampleRate: 44100 });
  const first = curve.value;
  provider.emit("timeupdate", { position: 1 });
  expect(curve.value).toBe(first);
  provider.emit("statechange", { sampleRate: 32000 });
  expect(curve.value?.frequencies.at(-1)).toBe(16000);
  provider.emit("statechange", { sampleRate: 192000 });
  expect(curve.value).toBeDefined();
  expect(rates).toEqual([48000, 44100, 32000, 48000]);
  await manager.setEngine("web-audio");
  expect(manager.equalizerSampleRate.value).toBeUndefined();
});

describe("Web Audio 格式兼容引导", () => {
  beforeEach(() => {
    mocks.mpv = mpvProvider();
  });

  it.each([3, 4])("媒体错误 %s 提供 mpv 重试，保留歌曲、音质和进度", async (code) => {
    await player.initPlayer(true);
    currentMedia().currentTime = 12;
    const next = vi.spyOn(player, "nextOrPrev");

    failMedia(code);
    failMedia(code);

    expect(mocks.warning).toHaveBeenCalledOnce();
    expectPaused();
    expect(mocks.status.playLoading).toBe(false);
    expect(next).not.toHaveBeenCalled();
    expect(mocks.engine).toBe("web-audio");

    await mpvWarning().onPositiveClick?.();

    expect(manager.engineId).toBe("mpv");
    expect(mocks.engine).toBe("mpv");
    expect(mocks.music.playSong.id).toBe("A");
    expect(mocks.mpv?.load).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ format: "mp3", start: 12 }),
    );
    expect(mocks.mpv?.play).toHaveBeenCalledOnce();
    expect(mocks.status.playQuality).toBe("128mp3");
    expect(window.$message.success).not.toHaveBeenCalled();
  });

  it("没有媒体错误事件的 NotSupportedError 也提供引导", async () => {
    vi.spyOn(manager, "play").mockRejectedValueOnce(
      new DOMException("Unsupported", "NotSupportedError"),
    );
    const next = vi.spyOn(player, "nextOrPrev");

    await player.initPlayer();

    expect(mpvWarning().positiveText).toBe("mygo.audio.switch_to_mpv");
    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(next).not.toHaveBeenCalled();
    expect(mocks.status.playLoading).toBe(false);
    expect(window.$message.error).not.toHaveBeenCalled();
  });

  it("HTTP 排查提示优先，媒体事件和播放拒绝不产生两个提示", async () => {
    mocks.url.mockResolvedValueOnce("http://synthetic.invalid/current");
    vi.spyOn(manager, "play").mockImplementationOnce(async () => {
      failMedia(4);
      throw new DOMException("Unsupported", "NotSupportedError");
    });

    await player.initPlayer();

    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(mocks.warning.mock.calls[0][0].title).toBe("音源 HTTPS 访问失败排查");
  });

  it.each(["onNegativeClick", "onClose", "onMaskClick", "onEsc"] as const)(
    "%s 关闭后保持停止，重复错误不再次提示",
    async (action) => {
      await player.initPlayer();
      failMedia(4);
      mpvWarning()[action]?.();
      failMedia(4);
      expectPaused();
      expect(mocks.engine).toBe("web-audio");
      expect(mocks.warning).toHaveBeenCalledOnce();
    },
  );

  it("切换歌曲关闭提示，旧提示不能再切换引擎", async () => {
    await player.initPlayer();
    failMedia(4);
    const old = mpvWarning();
    await player.nextOrPrev("next");
    expect(mocks.destroyDialog).toHaveBeenCalledOnce();
    await old.onPositiveClick?.();
    expect(mocks.engine).toBe("web-audio");
    expect(mocks.music.playSong.id).toBe("B");
    expect(mocks.mpv?.initialize).not.toHaveBeenCalled();
  });

  it.each(["pause", "preload", "owner"])(
    "%s 撤销自动播放后，切换到 mpv 仍保持暂停",
    async (reason) => {
      let owner = true;
      await player.initPlayer(
        reason !== "preload",
        0,
        "",
        reason === "owner" ? () => owner : undefined,
      );
      failMedia(4);
      if (reason === "pause") await player.pause();
      else if (reason === "owner") owner = false;
      await mpvWarning().onPositiveClick?.();
      expect(manager.engineId).toBe("mpv");
      expect(mocks.mpv?.load).toHaveBeenCalledOnce();
      expect(mocks.mpv?.play).not.toHaveBeenCalled();
      expect(manager.paused).toBe(true);
    },
  );

  it("mpv 初始化失败时给出反馈并保持停止", async () => {
    await player.initPlayer();
    failMedia(3);
    const provider = mocks.mpv;
    if (!provider) throw new Error("Missing mpv provider");
    vi.mocked(provider.initialize).mockRejectedValueOnce(new Error("mpv library missing"));
    await mpvWarning().onPositiveClick?.();
    expect(mocks.engine).toBe("mpv");
    expect(mocks.status.playStatus).toBe(false);
    expect(mocks.status.playLoading).toBe(false);
    expect(window.$message.error).toHaveBeenCalledWith("mygo.audio.engine_change_failed");
  });

  it.each([1, 2])("中止或网络错误 %s 不引导切换 mpv", async (code) => {
    await player.initPlayer();
    failMedia(code);
    expect(mocks.warning).not.toHaveBeenCalled();
    await flush();
  });

  it("网页端不提供 mpv 引导", async () => {
    mocks.mygo = false;
    await player.initPlayer();
    failMedia(3);
    expect(mocks.warning).not.toHaveBeenCalled();
  });

  it.each(["device", "engine"] as const)("%s 错误不引导切换 mpv", async (kind) => {
    await player.initPlayer();
    vi.spyOn(manager, "error", "get").mockReturnValue({ kind, message: "Unavailable" });
    failMedia(4);
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(window.$message.error).toHaveBeenCalled();
  });

  it("已使用 mpv 时不再提供切换引导", async () => {
    mocks.engine = "mpv";
    vi.spyOn(manager, "play").mockRejectedValueOnce(
      new DOMException("Unsupported", "NotSupportedError"),
    );
    await player.initPlayer();
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(window.$message.error).toHaveBeenCalledWith("message.song_play_fail");
  });

  it("自动播放权限错误不引导切换 mpv", async () => {
    vi.spyOn(manager, "play").mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
    await player.initPlayer();
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(window.$message.error).toHaveBeenCalledWith("message.song_play_fail");
  });
});

describe("real Player + MpvPlaybackEngine errors", () => {
  it.each(["local-load", "online-load", "online-url", "online-empty"])(
    "%s 拒绝且没有 error 事件时停止并保留当前歌曲",
    async (failure) => {
      let snapshot: MpvSnapshot = {
        lifecycle: 1,
        session: 0,
        sequence: 1,
        state: "idle",
        position: 0,
        duration: 90,
        rate: 1,
        volume: 1,
        source: "",
        device: "auto",
        error: null,
        sampleRate: 0,
        supportsEqualizer: false,
      };
      const next = () => (snapshot = { ...snapshot, sequence: snapshot.sequence + 1 });
      const provider: PlatformMpvPlayback = {
        capabilities: {
          supportsRate: true,
          supportsSinkId: true,
          supportsSpectrum: false,
          supportsFade: false,
        },
        initialize: vi.fn(async () => snapshot),
        load: vi.fn(async () => {
          throw new Error("provider load rejected without native event");
        }),
        play: vi.fn(async () => {}),
        pause: vi.fn(async () => {}),
        clearSource: vi.fn(async () => next()),
        stop: vi.fn(async () => next()),
        seek: vi.fn(async () => {}),
        setVolume: vi.fn(async () => {}),
        setReplayGainDb: vi.fn(async () => {}),
        setEqualizer: vi.fn(async () => {}),
        setRate: vi.fn(async () => {}),
        setOutputDevice: vi.fn(async () => {}),
        getOutputDevices: vi.fn(async () => []),
        snapshot: vi.fn(async () => snapshot),
        destroy: vi.fn(async () => {}),
        onEvent: vi.fn(() => () => {}),
        teardown: vi.fn(),
      };
      mocks.engine = "mpv";
      mocks.mpv = provider;
      if (failure === "local-load") {
        mocks.data.playList[0] = song("A", "/fixture/A.mp3");
        mocks.ref.fileId = "A";
      }
      if (failure === "online-url") mocks.url.mockRejectedValueOnce(new Error("URL failed"));
      if (failure === "online-empty") mocks.url.mockResolvedValueOnce("");
      const nextOrPrev = vi.spyOn(player, "nextOrPrev");
      mocks.status.playStatus = true;
      await player.initPlayer();
      expect(manager.engineId).toBe("mpv");
      expect(mocks.data.playList).toHaveLength(2);
      expect(mocks.status.playIndex).toBe(0);
      expect(mocks.music.playSong.id).toBe("A");
      expect(nextOrPrev).not.toHaveBeenCalled();
      expect(manager.src).toBe("");
      expect(manager.paused).toBe(true);
      expect(mocks.status.playStatus).toBe(false);
      expect(mocks.status.playLoading).toBe(false);
      expect(provider.play).not.toHaveBeenCalled();
      expect(window.$message.error).toHaveBeenCalledWith(
        failure === "online-url" || failure === "online-empty"
          ? "mygo.audio.address_failed"
          : "message.song_play_fail",
      );
      expect(provider.load).toHaveBeenCalledTimes(
        failure === "online-url" || failure === "online-empty" ? 0 : 1,
      );
    },
  );
});

describe.each(["web-audio", "mpv"] as const)("%s 续播失败策略", (engine) => {
  let provider: ReturnType<typeof mpvProvider>;

  beforeEach(() => {
    provider = mpvProvider();
    mocks.engine = engine;
    mocks.mpv = provider;
    mocks.data.playList.push(song("C"));
  });

  function playing() {
    if (engine === "web-audio") currentMedia().dispatchEvent(new Event("playing"));
  }

  function endTrack() {
    if (engine === "mpv") provider.emit("ended", { state: "ended", position: 180 });
    else currentMedia().dispatchEvent(new Event("ended"));
  }

  function decodeFailure() {
    if (engine === "mpv")
      provider.emit("error", { state: "error", error: { kind: "decode", message: "decode" } });
    else failMedia(3);
  }

  async function startNextTrack() {
    await player.initPlayer();
    endTrack();
    await flush();
    expect(mocks.music.playSong.id).toBe("B");
  }

  it("自然续播中刷新临时失败，确认解码失败后直接跳过", async () => {
    await player.initPlayer();
    mocks.url.mockRejectedValueOnce(new AxiosError("timeout", "ETIMEDOUT"));
    endTrack();
    await flush();
    expect(mocks.music.playSong.id).toBe("B");
    expect(mocks.url).toHaveBeenCalledTimes(3);
    decodeFailure();
    await flush();
    expect(mocks.music.playSong.id).toBe("C");
    expect(mocks.url).toHaveBeenCalledTimes(4);
    expect(window.$message.error).toHaveBeenCalledExactlyOnceWith("当前歌曲播放失败，已跳至下一首");
  });

  it("连续坏歌即使短暂触发 playing 也受总预算限制", async () => {
    await startNextTrack();
    for (let i = 0; i < 15; i++) {
      playing();
      decodeFailure();
      await flush();
    }
    expect(mocks.url).toHaveBeenCalledTimes(16);
    expect(window.$message.error).toHaveBeenCalledTimes(15);
    expect(window.$message.error).toHaveBeenLastCalledWith("播放错误次数过多，已停止播放");
    expectPaused();
  });

  it("暂停优先于正在进行的续播取址和后续音源失败", async () => {
    await player.initPlayer();
    const pending = deferred<string>();
    mocks.url.mockReturnValueOnce(pending.promise);
    endTrack();
    await flush();
    expect(mocks.music.playSong.id).toBe("B");
    await player.pause();
    pending.resolve("https://synthetic.invalid/B");
    await flush();
    decodeFailure();
    await flush();
    expect(mocks.music.playSong.id).toBe("B");
    expect(mocks.url).toHaveBeenCalledTimes(2);
    expectPaused();
  });

  it("实际播放确认后出错可续播，手动重试同一首仍失败时保留曲目", async () => {
    await player.initPlayer();
    playing();
    decodeFailure();
    await flush();
    expect(mocks.music.playSong.id).toBe("B");

    await player.pause();
    decodeFailure();
    await flush();
    await player.play();
    playing();
    decodeFailure();
    await flush();
    expect(mocks.music.playSong.id).toBe("B");
    expectPaused();
    expect(mocks.url).toHaveBeenCalledTimes(3);
  });

  it.each(["repeat-once", "quality-change", "paused"])(
    "%s 失败时保留当前曲目",
    async (scenario) => {
      await startNextTrack();
      if (scenario === "repeat-once") mocks.status.playSongMode = "repeat-once";
      if (scenario === "paused") await player.pause();
      if (scenario === "quality-change") {
        mocks.data.playList[1].links.push({
          name: "flac",
          quality: 1000,
          format: "flac",
          size: "1",
          url: "synthetic",
        });
        if (engine === "mpv") vi.mocked(provider.play).mockResolvedValueOnce(undefined);
        await player.changeQuality("flac");
      }
      decodeFailure();
      await flush();
      expect(mocks.music.playSong.id).toBe("B");
      expectPaused();
      expect(window.$message.success).not.toHaveBeenCalled();
    },
  );

  it.each(["device", "engine", "unknown", "auth", "service"] as const)(
    "%s 错误停止并保留曲目",
    async (kind) => {
      if (kind === "auth" || kind === "service") {
        const error = new AxiosError("request failed", "ERR_BAD_RESPONSE", undefined, undefined, {
          status: kind === "auth" ? 401 : 503,
          statusText: "Error",
          data: null,
          headers: {},
          config: { headers: new AxiosHeaders() },
        });
        await player.initPlayer();
        mocks.url.mockRejectedValue(error);
        endTrack();
      } else {
        await startNextTrack();
        if (engine === "mpv") {
          provider.emit("error", {
            state: "error",
            error: { kind: kind === "unknown" ? "source" : kind, message: "libmpv -16" },
          });
        } else {
          if (kind !== "unknown")
            vi.spyOn(manager, "error", "get").mockReturnValue({ kind, message: "failure" });
          failMedia(kind === "unknown" ? 4 : 3);
        }
      }
      await flush();
      expect(mocks.music.playSong.id).toBe("B");
      expectPaused();
      expect(mocks.url).toHaveBeenCalledTimes(kind === "service" ? 4 : 2);
    },
  );

  it("显式切歌后忽略旧音源错误和 EOF", async () => {
    await startNextTrack();
    const old = engine === "mpv" ? await provider.snapshot(1) : undefined;
    const element = engine === "web-audio" ? currentMedia() : undefined;
    await player.nextOrPrev("next");
    if (old) {
      provider.send({
        type: "error",
        snapshot: {
          ...old,
          state: "error",
          sequence: 999,
          error: { kind: "decode", message: "old" },
        },
      });
      provider.send({ type: "ended", snapshot: { ...old, state: "ended", sequence: 1000 } });
    } else if (element) {
      element.error = { code: 3 };
      element.dispatchEvent(new Event("error"));
      element.dispatchEvent(new Event("ended"));
    }
    await flush();
    expect(mocks.music.playSong.id).toBe("C");
    expect(mocks.url).toHaveBeenCalledTimes(3);
    expect(window.$message.error).not.toHaveBeenCalled();
  });

  it("先保留进度回退在线音源，再对当前歌曲应用续播策略", async () => {
    await player.initPlayer();
    mocks.preferDownloaded = true;
    mocks.downloaded.mockResolvedValueOnce({
      entry: { ref: mocks.ref } as DownloadedPlayback["entry"],
      key: "B:download",
      url: "https://synthetic.invalid/download-B",
      source: { platform: "local", format: "mp3" },
    });
    endTrack();
    await flush();
    expect(mocks.url).toHaveBeenCalledOnce();
    if (engine === "mpv") provider.emit("timeupdate", { position: 45 });
    else currentMedia().currentTime = 45;
    decodeFailure();
    await flush();
    expect(mocks.music.playSong.id).toBe("B");
    expect(mocks.url).toHaveBeenCalledTimes(2);
    if (engine === "mpv") expect(vi.mocked(provider.load).mock.lastCall?.[1].start).toBe(45);
    else expect(currentMedia().currentTime).toBe(45);
    expect(window.$message.error).not.toHaveBeenCalled();
    decodeFailure();
    await flush();
    expect(mocks.music.playSong.id).toBe("C");
  });
});

describe("mpv 自动切歌与失败恢复", () => {
  let provider: ReturnType<typeof mpvProvider>;

  function networkError(status?: number) {
    return new AxiosError(
      "temporary network failure",
      status ? "ERR_BAD_RESPONSE" : "ETIMEDOUT",
      undefined,
      undefined,
      status
        ? {
            status,
            statusText: "Error",
            data: null,
            headers: {},
            config: { headers: new AxiosHeaders() },
          }
        : undefined,
    );
  }

  async function endCurrent() {
    provider.emit("ended", { state: "ended", position: 180 });
    await flush();
  }

  beforeEach(() => {
    mocks.engine = "mpv";
    provider = mpvProvider();
    mocks.mpv = provider;
    mocks.status.autoClose = { enable: false, waitSongEnd: false, remainTime: 0, time: 0 };
  });

  it.each([404, 410])("音源 HTTP %s 用完适用预算后续播", async (status) => {
    mocks.data.playList.push(song("C"));
    await player.initPlayer();
    await endCurrent();
    const attempts = status === 404 ? 3 : 1;
    for (let i = 0; i < attempts; i++) {
      expect(mocks.music.playSong.id).toBe("B");
      provider.emit("error", {
        state: "error",
        error: {
          kind: "network",
          message: `HTTP ${status} (libmpv -13)`,
        },
      });
      await flush();
    }
    expect(mocks.music.playSong.id).toBe("C");
    expect(mocks.url).toHaveBeenCalledTimes(attempts + 2);
  });

  it.each([
    [false, 1],
    [false, 2],
    [true, 1],
    [true, 2],
  ])("本地=%s、列表长度=%s 自然结束两次都重新加载同曲", async (local, length) => {
    mocks.data.playList = mocks.data.playList.slice(0, length);
    mocks.status.playSongMode = length === 1 ? "repeat" : "repeat-once";
    if (local) {
      mocks.data.playList[0] = song("A", "/fixture/A.mp3");
      mocks.ref.fileId = "A";
    } else {
      mocks.data.playList[0].links.push({
        name: "flac",
        quality: 1000,
        format: "flac",
        size: "1",
        url: "synthetic",
      });
    }
    await player.initPlayer(true, 9000, local ? "" : "flac");
    for (const count of [2, 3]) {
      await endCurrent();
      await vi.waitFor(() => expect(provider.play).toHaveBeenCalledTimes(count));
      expect(provider.load).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ start: 0, format: local ? "mp3" : "flac" }),
      );
    }
    expect(mocks.status.playIndex).toBe(0);
    expect(mocks.music.playSong.id).toBe("A");
    expect(mocks.url).toHaveBeenCalledTimes(local ? 0 : 3);
  });

  it("定时播完停止优先于循环", async () => {
    mocks.status.playSongMode = "repeat-once";
    mocks.status.autoClose = { enable: true, waitSongEnd: true, remainTime: 0, time: 10 };
    await player.initPlayer();
    await endCurrent();
    expect(provider.load).toHaveBeenCalledOnce();
    expect(provider.play).toHaveBeenCalledOnce();
    expectPaused();
    expect(mocks.status.autoClose.enable).toBe(false);
  });

  it("暂停之后迟到的 EOF 不循环", async () => {
    mocks.status.playSongMode = "repeat-once";
    await player.initPlayer();
    await player.pause();
    await endCurrent();
    expect(provider.load).toHaveBeenCalledOnce();
    expect(provider.play).toHaveBeenCalledOnce();
    expectPaused();
  });

  it("循环取址期间能暂停，手动切歌后旧 EOF 不复活上一首", async () => {
    mocks.status.playSongMode = "repeat-once";
    await player.initPlayer();
    const snapshot = await provider.snapshot(1);
    const replay = deferred<string>();
    mocks.url.mockReturnValueOnce(replay.promise);
    await endCurrent();
    await vi.waitFor(() => expect(mocks.url).toHaveBeenCalledTimes(2));
    await player.pause();
    replay.resolve("https://synthetic.invalid/replay-A");
    await vi.waitFor(() => expect(provider.load).toHaveBeenCalledTimes(2));
    expect(provider.play).toHaveBeenCalledOnce();
    expectPaused();
    await player.nextOrPrev("next");
    provider.send({ type: "ended", snapshot: { ...snapshot, state: "ended", sequence: 999 } });
    await flush();
    expect(mocks.music.playSong.id).toBe("B");
    expect(provider.load).toHaveBeenCalledTimes(3);
    await player.nextOrPrev("prev");
    expect(mocks.music.playSong.id).toBe("A");
  });

  it("原档失败后重新取址并从 0 加载；只在播放确认后提示", async () => {
    await player.initPlayer();
    provider.emit("timeupdate", { position: 180 });
    provider.emit("error", {
      state: "error",
      position: 180,
      error: { kind: "source", message: "libmpv -13" },
    });
    mocks.url.mockResolvedValueOnce("https://synthetic.invalid/retry-A");
    vi.mocked(provider.play).mockResolvedValueOnce(undefined);
    await player.changeQuality("128mp3");
    expect(mocks.url).toHaveBeenCalledTimes(2);
    expect(provider.load).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({
        url: "https://synthetic.invalid/retry-A",
        format: "mp3",
        start: 0,
      }),
    );
    expect(manager.error).toBeUndefined();
    expect(window.$message.error).toHaveBeenCalledExactlyOnceWith("libmpv -13");
    expect(window.$message.success).not.toHaveBeenCalled();
    provider.emit("playing", { state: "playing" });
    expect(window.$message.success).toHaveBeenCalledExactlyOnceWith("message.change_quality_to");
    await player.changeQuality("128mp3");
    expect(provider.load).toHaveBeenCalledTimes(2);
  });

  it("快速切档保留有效位置和最新 URL/格式，忽略上一档的迟到错误", async () => {
    mocks.data.playList[0].links.push({
      name: "flac",
      quality: 1000,
      format: "flac",
      size: "1",
      url: "synthetic",
    });
    await player.initPlayer();
    provider.emit("timeupdate", { position: 12, state: "paused" });
    mocks.url.mockResolvedValueOnce("https://synthetic.invalid/A.flac");
    vi.mocked(provider.play).mockResolvedValueOnce(undefined);
    await player.changeQuality("flac");
    expect(window.$message.success).not.toHaveBeenCalled();
    expect(provider.load).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({
        url: "https://synthetic.invalid/A.flac",
        format: "flac",
        start: 12,
      }),
    );
    const flac = await provider.snapshot(1);
    mocks.url.mockResolvedValueOnce("https://synthetic.invalid/new-A.mp3");
    await player.changeQuality("128mp3");
    provider.send({
      type: "error",
      snapshot: {
        ...flac,
        sequence: 999,
        state: "error",
        error: { kind: "source", message: "old" },
      },
    });
    expect(provider.load).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({
        url: "https://synthetic.invalid/new-A.mp3",
        format: "mp3",
        start: 12,
      }),
    );
    expect(manager.error).toBeUndefined();
    expect(window.$message.error).not.toHaveBeenCalled();
    expect(window.$message.success).toHaveBeenCalledExactlyOnceWith("message.change_quality_to");
  });

  it("有 HTTP 证据时提示音源读取，失败后能换档并从 0 重开", async () => {
    mocks.data.playList[0].links.push({
      name: "flac",
      quality: 1000,
      format: "flac",
      size: "1",
      url: "synthetic",
    });
    await player.initPlayer();
    provider.emit("error", {
      state: "error",
      position: 120,
      error: { kind: "network", message: "HTTP 403 (libmpv -13)" },
    });
    expect(window.$message.error).toHaveBeenCalledExactlyOnceWith("mygo.audio.source_read_failed");
    mocks.url.mockResolvedValueOnce("https://synthetic.invalid/recovery.flac");
    await player.changeQuality("flac");
    expect(provider.load).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({
        url: "https://synthetic.invalid/recovery.flac",
        format: "flac",
        start: 0,
      }),
    );
    expect(manager.error).toBeUndefined();
    expect(mocks.music.playSong.id).toBe("A");
  });

  it("取址中再次切档时保留起点，旧取址失败不影响当前档", async () => {
    mocks.data.playList[0].links.push({
      name: "flac",
      quality: 1000,
      format: "flac",
      size: "1",
      url: "synthetic",
    });
    await player.initPlayer();
    provider.emit("timeupdate", { position: 12, state: "paused" });
    let reject!: (error: unknown) => void;
    mocks.url.mockReturnValueOnce(new Promise((_resolve, fail) => (reject = fail)));
    const stale = player.changeQuality("flac");
    await vi.waitFor(() => expect(mocks.url).toHaveBeenCalledTimes(2));
    await player.changeQuality("128mp3");
    reject(networkError(502));
    await stale;
    expect(provider.load).toHaveBeenCalledTimes(2);
    expect(provider.load).toHaveBeenLastCalledWith(1, expect.objectContaining({ start: 12 }));
    expect(window.$message.error).not.toHaveBeenCalled();
    expect(window.$message.success).toHaveBeenCalledOnce();
  });

  it.each([undefined, 502, 503])("自动切歌获取地址遇到 %s 时重试当前歌曲", async (status) => {
    await player.initPlayer();
    mocks.url
      .mockRejectedValueOnce(networkError(status))
      .mockResolvedValueOnce("https://synthetic.invalid/B");

    await endCurrent();
    await vi.waitFor(() => expect(provider.play).toHaveBeenCalledTimes(2));

    expect(mocks.status.playIndex).toBe(1);
    expect(mocks.music.playSong.id).toBe("B");
    expect(manager.src).toBe("test:B");
    expect(manager.paused).toBe(false);
    expect(mocks.url).toHaveBeenCalledTimes(3);
  });

  it("连续网络失败只有限重试，点击播放可重新加载当前歌曲", async () => {
    await player.initPlayer();
    mocks.url.mockRejectedValue(networkError(502));
    await endCurrent();
    await vi.waitFor(() => expect(mocks.status.playLoading).toBe(false));
    expect(mocks.url).toHaveBeenCalledTimes(4);
    expect(window.$message.error).toHaveBeenCalledExactlyOnceWith("mygo.audio.address_failed");
    expect(manager.src).toBe("");
    expect(mocks.music.playSong.id).toBe("B");

    mocks.url.mockResolvedValue("https://synthetic.invalid/B");
    await player.play();

    expect(manager.src).toBe("test:B");
    expect(manager.paused).toBe(false);
    expect(window.$message.warning).not.toHaveBeenCalled();
  });

  it("鉴权失败不自动重试，点击播放后可重新获取音源", async () => {
    mocks.url.mockRejectedValueOnce(networkError(401));
    await player.initPlayer();
    expect(mocks.url).toHaveBeenCalledOnce();
    expect(manager.src).toBe("");
    expect(window.$message.error).not.toHaveBeenCalled();

    await player.play();

    expect(manager.src).toBe("test:A");
    expect(manager.paused).toBe(false);
    expect(mocks.url).toHaveBeenCalledTimes(2);
  });

  it("获取地址期间重复点击播放不会重复初始化，暂停仍可撤销自动播放", async () => {
    const url = deferred<string>();
    mocks.url.mockReturnValueOnce(url.promise);
    const loading = player.initPlayer();
    await flush();
    await player.play();
    expect(mocks.url).toHaveBeenCalledOnce();
    await player.pause();
    url.resolve("https://synthetic.invalid/A");
    await loading;
    expect(manager.src).toBe("test:A");
    expect(manager.paused).toBe(true);
    expect(mocks.mpv?.play).not.toHaveBeenCalled();
  });

  it("原生加载拒绝后，点击播放可重新加载当前歌曲", async () => {
    vi.mocked(provider.load).mockRejectedValueOnce(new Error("load failed"));
    await player.initPlayer();
    expect(manager.src).toBe("");

    await player.play();

    expect(manager.src).toBe("test:A");
    expect(manager.paused).toBe(false);
    expect(provider.load).toHaveBeenCalledTimes(2);
  });

  it("重试获取地址期间暂停，成功后仍保留暂停意图", async () => {
    const url = deferred<string>();
    mocks.url.mockRejectedValueOnce(networkError(502)).mockReturnValueOnce(url.promise);
    const loading = player.initPlayer();
    await flush();
    expect(mocks.url).toHaveBeenCalledTimes(2);
    await player.pause();
    url.resolve("https://synthetic.invalid/A");
    await loading;

    expect(manager.src).toBe("test:A");
    expect(manager.paused).toBe(true);
    expect(provider.play).not.toHaveBeenCalled();
  });

  it("旧歌曲地址请求失败不会重试或清空新歌曲", async () => {
    let reject!: (error: unknown) => void;
    mocks.url.mockReturnValueOnce(new Promise((_resolve, fail) => (reject = fail)));
    const oldLoading = player.initPlayer();
    await flush();
    await player.nextOrPrev("next");
    reject(networkError(502));
    await oldLoading;

    expect(mocks.url).toHaveBeenCalledTimes(2);
    expect(manager.src).toBe("test:B");
    expect(manager.paused).toBe(false);
    expect(window.$message.error).not.toHaveBeenCalled();
  });
});

describe("real Player HTTP control autoplay intent", () => {
  it.each(["next", "prev"] as const)(
    "%s → pause before URL resolution keeps B preloaded, then explicit play succeeds",
    async (direction) => {
      if (direction === "prev") {
        mocks.data.playList.reverse();
        mocks.status.playIndex = 1;
      }
      const url = deferred<string>();
      mocks.url.mockReturnValueOnce(url.promise);
      const control = await shell(1);
      control.emit(direction);
      await flush();
      expect(mocks.music.playSong.id).toBe("B");
      expect(mocks.url).toHaveBeenCalledOnce();
      control.emit("pause");
      await flush();
      expect(control.provider.receipt).toHaveBeenCalledWith(1, 2, true);
      expectPaused();
      url.resolve("https://synthetic.invalid/B");
      await flush();
      expect(manager.src).toBe("https://synthetic.invalid/B");
      expectPaused();
      expect(mocks.data.setHistory).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: "B" }),
      );
      expect(mocks.lyrics).toHaveBeenCalledExactlyOnceWith(
        "B",
        "test",
        "",
        undefined,
        expect.any(Function),
        true,
      );
      control.emit("play");
      await flush();
      expect(manager.paused).toBe(false);
      expect(mocks.status.playStatus).toBe(true);
    },
  );

  it("rejects stale A/B/A URL results while retaining the final A preload", async () => {
    const oldA = deferred<string>(),
      b = deferred<string>(),
      newA = deferred<string>();
    mocks.url
      .mockReturnValueOnce(oldA.promise)
      .mockReturnValueOnce(b.promise)
      .mockReturnValueOnce(newA.promise);
    const first = player.initPlayer();
    const second = player.nextOrPrev("next");
    const third = player.nextOrPrev("prev");
    await player.pause();
    oldA.resolve("https://synthetic.invalid/oldA");
    b.resolve("https://synthetic.invalid/B");
    await Promise.all([first, second]);
    expect(mocks.data.setHistory).not.toHaveBeenCalled();
    newA.resolve("https://synthetic.invalid/newA");
    await third;
    expect(manager.src).toBe("https://synthetic.invalid/newA");
    expectPaused();
    expect(mocks.data.setHistory).toHaveBeenCalledTimes(1);
    await player.play();
    expect(manager.paused).toBe(false);
  });

  it("revokes an old shell's pending autoplay without discarding B, and the new owner can play", async () => {
    const url = deferred<string>();
    mocks.url.mockReturnValueOnce(url.promise);
    const old = await shell(1);
    old.emit("next");
    await flush();
    await old.control.dispose();
    const current = await shell(2);
    old.emit("play");
    url.resolve("https://synthetic.invalid/B");
    await flush();
    expect(manager.src).toBe("https://synthetic.invalid/B");
    expectPaused();
    expect(old.provider.receipt).not.toHaveBeenCalled();
    current.emit("play");
    await flush();
    expect(manager.paused).toBe(false);
  });

  it("does not let old-owner initialization overwrite a newer owner's source or metadata", async () => {
    const b = deferred<string>(),
      a = deferred<string>();
    mocks.url.mockReturnValueOnce(b.promise).mockReturnValueOnce(a.promise);
    const old = await shell(1);
    old.emit("next");
    await flush();
    await old.control.dispose();
    const current = await shell(2);
    current.emit("prev");
    await flush();
    b.resolve("https://synthetic.invalid/oldB");
    await flush();
    expect(mocks.data.setHistory).not.toHaveBeenCalled();
    a.resolve("https://synthetic.invalid/newA");
    await flush();
    expect(manager.src).toBe("https://synthetic.invalid/newA");
    expect(manager.paused).toBe(false);
    expect(mocks.data.setHistory).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "A" }),
    );
  });

  it("keeps pause(false) semantics and metadata-blocked source authorization", async () => {
    const url = deferred<string>();
    mocks.url.mockReturnValueOnce(url.promise);
    const loading = player.nextOrPrev("next");
    await player.pause(false);
    url.resolve("https://synthetic.invalid/B");
    await loading;
    expect(manager.paused).toBe(false);
    // Metadata blocking clears the local source and its pending autoplay;
    // release alone must not resurrect the revoked source or pending autoplay.
    mocks.data.playList[0] = song("A", "A.mp3");
    mocks.ref.fileId = "A";
    await player.nextOrPrev("prev");
    const release = (await import("@/platform/localAudioSession")).blockLocalAudio();
    expectPaused();
    expect(manager.src).toBe("");
    release();
    await flush();
    expect(manager.src).toBe("");
    expectPaused();
    await player.initPlayer(false);
    expectPaused();
    await player.play();
    expect(manager.paused).toBe(false);
  });

  it("keeps another local file playing while metadata is blocked", async () => {
    mocks.music.playSong = { ...song("A", "A.mp3"), path: "A.mp3" };
    mocks.data.playList = [song("A", "A.mp3")];
    mocks.ref.fileId = "A";
    mocks.ref.relativePath = "A.mp3";
    await player.initPlayer(true);
    expect(manager.paused).toBe(false);

    const { blockLocalAudio } = await import("@/platform/localAudioSession");
    const release = blockLocalAudio({
      grantToken: "grant",
      relativePath: "B.mp3",
      fileId: "B",
    });
    expect(manager.paused).toBe(false);
    release();
  });

  it("a pause or owner revoke during AudioManager's deferred source probe still blocks autoplay", async () => {
    const probe = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(probe.promise);
    const loading = player.initPlayer();
    await flush();
    await player.pause();
    probe.resolve(new Response(null, { status: 404 }));
    await loading;
    expect(manager.src).toBe("https://synthetic.invalid/current");
    expectPaused();
    const nextProbe = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(nextProbe.promise);
    let currentOwner = true;
    const next = player.nextOrPrev("next", true, false, () => currentOwner);
    await flush();
    currentOwner = false;
    nextProbe.resolve(new Response(null, { status: 404 }));
    await next;
    expectPaused();
  });

  it.each(["pause", "owner"])(
    "preserves %s fence through HTTPS retry after an audio error",
    async (reason) => {
      mocks.url.mockResolvedValueOnce("http://synthetic.invalid/B");
      let owner = true;
      await player.nextOrPrev("next", true, false, () => owner);
      const current = elements.find((element) => element.src === manager.src);
      if (!current) throw new Error("No current media");
      current.error = { code: 4 };
      current.dispatchEvent(new Event("error"));
      expect(mocks.warning).toHaveBeenCalledOnce();
      if (reason === "pause") await player.pause();
      else owner = false;
      retry?.();
      await flush();
      expect(manager.src).toBe("https://synthetic.invalid/B");
      expectPaused();
      await player.play();
      expect(manager.paused).toBe(false);
    },
  );

  it.each([2, 3])("web error %s keeps the current track after an explicit pause", async (code) => {
    mocks.mygo = false;
    await player.initPlayer();
    await player.pause();
    const current = elements.find((element) => element.src === manager.src);
    if (!current) throw new Error("No current media");
    current.error = { code };
    current.dispatchEvent(new Event("error"));
    await flush();
    expect(mocks.url).toHaveBeenCalledOnce();
    expect(mocks.music.playSong.id).toBe("A");
    expectPaused();
    await player.play();
    expect(manager.paused).toBe(false);
  });
  it.each(["pause", "owner", "internal-pause"])(
    "preserves %s while a radio next request is deferred",
    async (reason) => {
      mocks.status.radioMode = true;
      mocks.music.radio.list = [song("A")];
      const radio = deferred<{ list: SongInfo[]; page_index: number }>();
      mocks.radio.mockReturnValueOnce(radio.promise);
      let owner = true;
      const loading = player.nextOrPrev("next", true, false, () => owner);
      await flush();
      if (reason === "pause") await player.pause();
      else if (reason === "owner") owner = false;
      else await player.pause(false);
      radio.resolve({ list: [song("B")], page_index: 2 });
      await loading;
      expect(mocks.music.playSong.id).toBe("B");
      expect(manager.src).toBe("https://synthetic.invalid/current");
      if (reason === "internal-pause") expect(manager.paused).toBe(false);
      else expectPaused();
      await player.play();
      expect(manager.paused).toBe(false);
    },
  );
  it("restores the configured output when spectrum display is enabled", async () => {
    mocks.device.mockReturnValue("saved-speakers");
    vi.stubGlobal("navigator", {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: "audiooutput", deviceId: "saved-speakers", label: "Saved" },
        ],
      },
    });
    await player.nextOrPrev("next");
    expect(mocks.sink).toHaveBeenCalledWith("saved-speakers");
    expect(manager.paused).toBe(false);
  });
  it("cancels an old owner's deferred real prepareOutput without losing the source", async () => {
    const sink = deferred<void>();
    mocks.sink.mockReturnValueOnce(sink.promise);
    const routing = manager.setSinkId("synthetic-output");
    const old = await shell(1);
    old.emit("next");
    await flush();
    expect(manager.src).toBe("https://synthetic.invalid/current");
    expect(mocks.sink).toHaveBeenCalledWith("synthetic-output");
    expect(elements.every((element) => element.play.mock.calls.length === 0)).toBe(true);
    await old.control.dispose();
    await flush();
    expectPaused();
    sink.resolve();
    await routing;
    await flush();
    expect(elements.every((element) => element.play.mock.calls.length === 0)).toBe(true);
    expect(manager.src).toBe("https://synthetic.invalid/current");
    expectPaused();
    const current = await shell(2);
    current.emit("play");
    await flush();
    expect(manager.paused).toBe(false);
  });

  it("does not pause already playing audio when its old shell is disposed", async () => {
    const old = await shell(1);
    old.emit("next");
    await flush();
    expect(manager.paused).toBe(false);
    const pauses = elements.reduce((sum, element) => sum + element.pause.mock.calls.length, 0);
    await old.control.dispose();
    await flush();
    expect(manager.paused).toBe(false);
    expect(elements.reduce((sum, element) => sum + element.pause.mock.calls.length, 0)).toBe(
      pauses,
    );
  });

  it("does not cancel the new owner's current source on late old-shell disposal", async () => {
    const old = await shell(1);
    old.emit("next");
    await flush();
    const current = await shell(2);
    current.emit("prev");
    await flush();
    expect(mocks.music.playSong.id).toBe("A");
    expect(manager.paused).toBe(false);
    await old.control.dispose();
    await flush();
    expect(mocks.music.playSong.id).toBe("A");
    expect(manager.paused).toBe(false);
  });

  it("does not cancel a later explicit user play while output setup is still pending", async () => {
    const sink = deferred<void>();
    mocks.sink.mockReturnValueOnce(sink.promise);
    const routing = manager.setSinkId("synthetic-output");
    const old = await shell(1);
    old.emit("next");
    await flush();
    const explicit = player.play();
    await flush();
    await old.control.dispose();
    sink.resolve();
    await routing;
    await explicit;
    await flush();
    expect(manager.paused).toBe(false);
  });
  it("does not cancel a new owner's pending prepareOutput on late old-shell disposal", async () => {
    const sink = deferred<void>();
    mocks.sink.mockReturnValue(sink.promise);
    mocks.url
      .mockResolvedValueOnce("https://synthetic.invalid/B")
      .mockResolvedValueOnce("https://synthetic.invalid/A");
    const routing = manager.setSinkId("synthetic-output");
    const old = await shell(1);
    old.emit("next");
    await flush();
    const current = await shell(2);
    current.emit("prev");
    await flush();
    expect(manager.src).toBe("https://synthetic.invalid/A");
    expectPaused();
    const pauses = elements.reduce((sum, element) => sum + element.pause.mock.calls.length, 0);
    await old.control.dispose();
    expect(elements.reduce((sum, element) => sum + element.pause.mock.calls.length, 0)).toBe(
      pauses,
    );
    sink.resolve();
    await routing;
    await flush();
    expect(manager.src).toBe("https://synthetic.invalid/A");
    expect(manager.paused).toBe(false);
    expect(
      elements
        .filter((element) => element.play.mock.calls.length > 0)
        .map((element) => element.src),
    ).toEqual(["https://synthetic.invalid/A"]);
  });
  it.each(["old-first", "new-first"])(
    "only commits the new owner's deferred radio result (%s)",
    async (order) => {
      mocks.status.radioMode = true;
      mocks.music.radio.list = [song("A")];
      const oldResult = deferred<{ list: SongInfo[]; page_index: number }>();
      const newResult = deferred<{ list: SongInfo[]; page_index: number }>();
      mocks.radio.mockReturnValueOnce(oldResult.promise).mockReturnValueOnce(newResult.promise);
      const old = await shell(1);
      old.emit("next");
      await flush();
      await old.control.dispose();
      const current = await shell(2);
      current.emit("next");
      await flush();
      expect(mocks.radio).toHaveBeenCalledTimes(2);
      const oldData = { list: [song("old-radio")], page_index: 8 };
      const newData = { list: [song("new-radio")], page_index: 3 };
      if (order === "old-first") {
        oldResult.resolve(oldData);
        await flush();
        expect(mocks.music.radio.list.map((entry) => entry.id)).toEqual(["A"]);
        expect(mocks.music.playSong.id).toBe("A");
        expect(mocks.music.radio.pageIndex).toBe(1);
        expect(mocks.status.$patch).not.toHaveBeenCalled();
        expect(mocks.lyrics).not.toHaveBeenCalled();
        expect(mocks.cover).not.toHaveBeenCalled();
        expect(mocks.url).not.toHaveBeenCalled();
        expect(mocks.data.setHistory).not.toHaveBeenCalled();
        expect(mocks.music.resetMusicData).not.toHaveBeenCalled();
        expect(mocks.status.playLoading).toBe(true);
        newResult.resolve(newData);
        await flush();
      } else {
        newResult.resolve(newData);
        await flush();
        oldResult.resolve(oldData);
        await flush();
      }
      expect(mocks.music.radio.list.map((entry) => entry.id)).toEqual(["new-radio"]);
      expect(mocks.music.radio.pageIndex).toBe(3);
      expect(mocks.music.radio.playIndex).toBe(0);
      expect(mocks.music.playSong.id).toBe("new-radio");
      expect(manager.paused).toBe(false);
      expect(mocks.status.playStatus).toBe(true);
      expect(mocks.music.resetMusicData).toHaveBeenCalledOnce();
      expect(mocks.url).toHaveBeenCalledOnce();
      expect(mocks.lyrics).toHaveBeenCalledExactlyOnceWith(
        "new-radio",
        "test",
        "",
        undefined,
        expect.any(Function),
        true,
      );
      expect(mocks.data.setHistory).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: "new-radio" }),
      );
      expect(old.provider.receipt).not.toHaveBeenCalled();
      expect(current.provider.receipt).toHaveBeenCalledWith(2, 1, true);
    },
  );

  it.each(["init", "next-source", "play-paused", "play-playing"])(
    "a newer %s operation supersedes a deferred radio result",
    async (replacement) => {
      if (replacement.startsWith("play")) {
        await player.initPlayer(replacement === "play-playing");
        mocks.url.mockClear();
        mocks.data.setHistory.mockClear();
        mocks.lyrics.mockClear();
      }
      mocks.status.radioMode = true;
      mocks.music.radio.list = [song("A")];
      const result = deferred<{ list: SongInfo[]; page_index: number }>();
      mocks.radio.mockReturnValueOnce(result.promise);
      const loading = player.nextOrPrev("next");
      await flush();
      if (replacement === "init") {
        mocks.status.radioMode = false;
        await player.initPlayer();
      } else if (replacement === "next-source") {
        mocks.status.radioMode = false;
        await player.nextOrPrev("next");
      } else await player.play();
      const expected = mocks.music.playSong.id;
      const history = mocks.data.setHistory.mock.calls.length;
      const lyrics = mocks.lyrics.mock.calls.length;
      const urls = mocks.url.mock.calls.length;
      const resets = mocks.music.resetMusicData.mock.calls.length;
      result.resolve({ list: [song("stale-radio")], page_index: 9 });
      await loading;
      expect(mocks.music.radio.list.map((entry) => entry.id)).toEqual(["A"]);
      expect(mocks.music.playSong.id).toBe(expected);
      expect(mocks.data.setHistory).toHaveBeenCalledTimes(history);
      expect(mocks.lyrics).toHaveBeenCalledTimes(lyrics);
      expect(mocks.url).toHaveBeenCalledTimes(urls);
      expect(mocks.music.resetMusicData).toHaveBeenCalledTimes(resets);
      expect(manager.paused).toBe(false);
      expect(mocks.status.playStatus).toBe(true);
    },
  );
  it("rechecks the radio token if a synchronous reset subscriber starts its successor", async () => {
    mocks.status.radioMode = true;
    mocks.music.radio.list = [song("A")];
    const first = deferred<{ list: SongInfo[]; page_index: number }>();
    const second = deferred<{ list: SongInfo[]; page_index: number }>();
    mocks.radio.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const oldLoading = player.nextOrPrev("next");
    let successor: Promise<void> = Promise.resolve();
    mocks.status.$patch.mockImplementationOnce((patch) => {
      Object.assign(mocks.status, patch);
      successor = player.nextOrPrev("next");
    });
    first.resolve({ list: [song("first")], page_index: 2 });
    await oldLoading;
    expect(mocks.radio).toHaveBeenCalledTimes(2);
    expect(mocks.music.resetMusicData).not.toHaveBeenCalled();
    expect(mocks.url).not.toHaveBeenCalled();
    second.resolve({ list: [song("successor")], page_index: 3 });
    await successor;
    expect(mocks.music.playSong.id).toBe("successor");
    expect(mocks.url).toHaveBeenCalledOnce();
    expect(mocks.data.setHistory).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "successor" }),
    );
    expect(manager.paused).toBe(false);
  });
  it("an explicit play on already playing audio releases the superseded radio owner's retry intent", async () => {
    let owner = true;
    const canAutoPlay = () => owner;
    await player.initPlayer(true, 0, "", canAutoPlay);
    currentMedia().dispatchEvent(new Event("playing"));
    mocks.status.radioMode = true;
    mocks.music.radio.list = [song("A")];
    const result = deferred<{ list: SongInfo[]; page_index: number }>();
    mocks.radio.mockReturnValueOnce(result.promise);
    const loading = player.nextOrPrev("next", true, false, canAutoPlay);
    await flush();
    await player.play();
    owner = false;
    player.cancelPendingAutoplay(canAutoPlay);
    result.resolve({ list: [song("stale")], page_index: 9 });
    await loading;
    const current = elements.find((element) => element.src === manager.src);
    if (!current) throw new Error("No current media");
    current.error = { code: 2 };
    current.dispatchEvent(new Event("error"));
    await flush();
    expect(mocks.music.playSong.id).toBe("A");
    expect(mocks.music.radio.list.map((entry) => entry.id)).toEqual(["A"]);
    expect(manager.paused).toBe(false);
    expect(mocks.status.playStatus).toBe(true);
  });
  async function pausedOutputSetup() {
    await player.initPlayer(false);
    const src = manager.src;
    const sink = deferred<void>();
    mocks.sink.mockReturnValueOnce(sink.promise);
    const routing = manager.setSinkId("synthetic-resume-output");
    return { src, sink, routing };
  }

  it.each(["play", "toggle"])(
    "HTTP %s cannot resume after its owner is disposed during real prepareOutput",
    async (action) => {
      const { src, sink, routing } = await pausedOutputSetup();
      const old = await shell(1);
      old.emit(action);
      await flush();
      expect(mocks.sink).toHaveBeenCalledWith("synthetic-resume-output");
      expect(old.provider.receipt).not.toHaveBeenCalled();
      expect(elements.every((element) => element.play.mock.calls.length === 0)).toBe(true);
      await old.control.dispose();
      await flush();
      expect(manager.src).toBe(src);
      expectPaused();
      sink.resolve();
      await routing;
      await flush();
      expect(elements.every((element) => element.play.mock.calls.length === 0)).toBe(true);
      expect(manager.src).toBe(src);
      expectPaused();
      expect(old.provider.receipt).not.toHaveBeenCalled();
    },
  );

  it.each(["play", "toggle"])(
    "old HTTP %s disposal does not cancel a later ordinary UI play",
    async (action) => {
      const { src, sink, routing } = await pausedOutputSetup();
      const old = await shell(1);
      old.emit(action);
      await flush();
      const explicit = player.play();
      await old.control.dispose();
      sink.resolve();
      await routing;
      await explicit;
      await flush();
      expect(manager.src).toBe(src);
      expect(manager.paused).toBe(false);
      expect(elements.reduce((count, element) => count + element.play.mock.calls.length, 0)).toBe(
        1,
      );
      expect(old.provider.receipt).not.toHaveBeenCalled();
    },
  );

  it.each(["play", "toggle"])(
    "old HTTP %s disposal does not cancel a new owner's pending direct play",
    async (action) => {
      const { src, sink, routing } = await pausedOutputSetup();
      const old = await shell(1);
      old.emit(action);
      await flush();
      const current = await shell(2);
      current.emit("play");
      await flush();
      await old.control.dispose();
      sink.resolve();
      await routing;
      await flush();
      expect(manager.src).toBe(src);
      expect(manager.paused).toBe(false);
      expect(elements.reduce((count, element) => count + element.play.mock.calls.length, 0)).toBe(
        1,
      );
      expect(current.provider.receipt).toHaveBeenCalledWith(2, 1, true);
    },
  );

  it.each(["play", "toggle"])(
    "disposing HTTP %s owner leaves already playing audio untouched",
    async (action) => {
      await player.initPlayer(false);
      const src = manager.src;
      const old = await shell(1);
      old.emit(action);
      await flush();
      expect(manager.paused).toBe(false);
      const pauses = elements.reduce(
        (count, element) => count + element.pause.mock.calls.length,
        0,
      );
      await old.control.dispose();
      await flush();
      expect(manager.src).toBe(src);
      expect(manager.paused).toBe(false);
      expect(elements.reduce((count, element) => count + element.pause.mock.calls.length, 0)).toBe(
        pauses,
      );
    },
  );
  it("keeps the HTTP owner when single-track next resumes through Player.play", async () => {
    mocks.data.playList = [song("A")];
    const { src, sink, routing } = await pausedOutputSetup();
    const old = await shell(1);
    old.emit("next");
    await flush();
    expect(old.provider.receipt).not.toHaveBeenCalled();
    await old.control.dispose();
    sink.resolve();
    await routing;
    await flush();
    expect(manager.src).toBe(src);
    expectPaused();
    expect(elements.every((element) => element.play.mock.calls.length === 0)).toBe(true);
    expect(old.provider.receipt).not.toHaveBeenCalled();
  });
});
