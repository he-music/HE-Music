import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  IPlaybackEngine,
  PlaybackEngineId,
  PlaybackEvent,
} from "@/core/audio-player/IPlaybackEngine";

const doubles = vi.hoisted(() => ({
  engines: new Map<PlaybackEngineId, IPlaybackEngine>(),
  browserOptions: vi.fn(),
  platform: { kind: "web", os: "darwin", mpvPlayback: {} },
}));
vi.mock("@/core/audio-player/BrowserPlaybackEngine", () => ({
  BrowserPlaybackEngine: class {
    constructor(options: { reloadOnSeek?: boolean }) {
      doubles.browserOptions(options);
      const engine = doubles.engines.get("web-audio");
      if (!engine) throw new Error("browser");
      return engine;
    }
  },
}));
vi.mock("@/core/audio-player/MpvPlaybackEngine", () => ({
  MpvPlaybackEngine: class {
    constructor() {
      const engine = doubles.engines.get("mpv");
      if (!engine) throw new Error("mpv");
      return engine;
    }
  },
}));
vi.mock("@/platform", () => ({ platform: doubles.platform }));
function engine(id: PlaybackEngineId) {
  const listeners = new Set<(event: PlaybackEvent) => void>();
  const value: IPlaybackEngine = {
    id,
    capabilities: {
      supportsRate: true,
      supportsSinkId: true,
      supportsEqualizer: false,
      supportsSpectrum: false,
      supportsFade: false,
    },
    state: "paused",
    currentTime: 12,
    duration: 90,
    paused: true,
    src: "source",
    sessionId: 1,
    error: undefined,
    init: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
    play: vi.fn(async () => {}),
    pause: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    clearSource: vi.fn(async () => {}),
    seek: vi.fn(async () => {}),
    setVolume: vi.fn(async () => {}),
    setReplayGainEnabled: vi.fn(async () => {}),
    setSpectrumDemand: vi.fn(),
    getVolume: () => 0.5,
    setRate: vi.fn(async () => {}),
    getRate: () => 1.5,
    getOutputDevices: vi.fn(async () => []),
    setSinkId: vi.fn(async () => {}),
    onEvent: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return { value, listeners };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { resolve, promise };
}
beforeEach(() => {
  vi.resetModules();
  doubles.engines.clear();
  doubles.browserOptions.mockClear();
  Object.assign(doubles.platform, { kind: "web", os: "darwin" });
});

describe("AudioManager 引擎切换", () => {
  it("mpv 仅支持均衡器时也可用，切换引擎时重新应用当前设置", async () => {
    const browser = engine("web-audio").value;
    const native = engine("mpv").value;
    const setEqualizerGains = vi.fn();
    doubles.engines.set("web-audio", browser);
    doubles.engines.set("mpv", {
      ...native,
      capabilities: { ...native.capabilities, supportsEqualizer: true },
      setEqualizerGains,
    });
    const {
      default: manager,
      audioProcessingAvailable,
      playbackCapabilities,
    } = await import("./audioManager");
    const gains = Array<number>(10).fill(3);
    manager.setEqualizerGains(gains, -4);
    await manager.setEngine("mpv");
    expect(audioProcessingAvailable.value).toBe(true);
    expect(playbackCapabilities.value.supportsSpectrum).toBe(false);
    expect(setEqualizerGains).toHaveBeenCalledWith(gains, -4);
  });

  it.each([
    ["mygo", "darwin", true],
    ["mygo", "win32", false],
    ["web", "darwin", false],
  ])("仅在 macOS mygo 上启用跳播重载：%s %s", async (kind, os, reloadOnSeek) => {
    Object.assign(doubles.platform, { kind, os });
    doubles.engines.set("web-audio", engine("web-audio").value);
    doubles.engines.set("mpv", engine("mpv").value);
    const { default: manager } = await import("./audioManager");
    await manager.setEngine("mpv");
    await manager.setEngine("web-audio");
    expect(doubles.browserOptions.mock.calls).toEqual([[{ reloadOnSeek }], [{ reloadOnSeek }]]);
  });

  it("等待旧源和旧实例释放后才初始化新引擎，忽略旧事件", async () => {
    const old = engine("web-audio"),
      native = engine("mpv");
    doubles.engines.set("web-audio", old.value);
    doubles.engines.set("mpv", native.value);
    const { AudioManager } = await import("./audioManager");
    const manager = new AudioManager(old.value);
    await manager.setReplayGainEnabled(true);
    const { activePlaybackEngine, playbackDecryption } =
      await import("@/core/audio-player/playbackCapabilities");
    await manager.play("https://decrypt.example/?audio_params=params");
    expect(activePlaybackEngine.value).toBe("web-audio");
    expect(playbackDecryption.value).toBe("server");
    const end = vi.fn();
    manager.on("ended", end);
    const delayedEvent = [...old.listeners];
    const release = deferred();
    vi.mocked(old.value.clearSource).mockReturnValue(release.promise);
    const switching = manager.setEngine("mpv");
    await vi.waitFor(() => expect(old.value.clearSource).toHaveBeenCalled());
    expect(native.value.init).not.toHaveBeenCalled();
    release.resolve();
    await switching;
    expect(old.value.destroy).toHaveBeenCalledOnce();
    expect(native.value.init).toHaveBeenCalledOnce();
    expect(native.value.setReplayGainEnabled).toHaveBeenCalledWith(true);
    for (const listener of delayedEvent) listener({ type: "ended", sessionId: 1 });
    expect(end).not.toHaveBeenCalled();
    expect(manager.engineId).toBe("mpv");
    expect(activePlaybackEngine.value).toBe("mpv");
    expect(playbackDecryption.value).toBeNull();
  });
  it("切换失败仍停留新引擎，不自动回退", async () => {
    const old = engine("web-audio"),
      native = engine("mpv");
    doubles.engines.set("web-audio", old.value);
    doubles.engines.set("mpv", native.value);
    vi.mocked(native.value.init).mockRejectedValueOnce(new Error("library"));
    const { AudioManager } = await import("./audioManager");
    const manager = new AudioManager(old.value);
    await expect(manager.setEngine("mpv")).rejects.toThrow("library");
    expect(manager.engineId).toBe("mpv");
    expect(old.value.play).not.toHaveBeenCalled();
  });
  it("切换中的新 clearSource 等待引擎替换，不调用正在销毁的旧实例", async () => {
    const old = engine("web-audio"),
      native = engine("mpv");
    doubles.engines.set("web-audio", old.value);
    doubles.engines.set("mpv", native.value);
    const release = deferred();
    vi.mocked(old.value.destroy).mockReturnValue(release.promise);
    const { AudioManager } = await import("./audioManager");
    const manager = new AudioManager(old.value);
    const switching = manager.setEngine("mpv");
    await vi.waitFor(() => expect(old.value.destroy).toHaveBeenCalled());
    const clear = manager.clearSource();
    expect(old.value.clearSource).toHaveBeenCalledOnce();
    release.resolve();
    await Promise.all([switching, clear]);
    expect(native.value.clearSource).toHaveBeenCalledOnce();
  });
});
