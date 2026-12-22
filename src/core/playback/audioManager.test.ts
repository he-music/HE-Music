import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ isElectron: false, isMygo: false }));
vi.mock("@/utils/env", () => host);

class FakeSource extends EventTarget {
  src = "";
  type = "";
  parent: FakeAudio | undefined;
  remove() {
    this.parent?.children.delete(this);
  }
}

class FakeAudio extends EventTarget {
  readyState = 1;
  ended = false;
  readonly children = new Set<FakeSource>();
  readonly ownerDocument = { createElement: () => new FakeSource() };
  appendChild(source: FakeSource) {
    source.parent = this;
    this.children.add(source);
    return source;
  }
  src = "";
  crossOrigin: string | null = null;
  currentTime = 0;
  duration = 180;
  volume = 1;
  defaultPlaybackRate = 1;
  playbackRate = 1;
  paused = true;
  error: { code: number; message?: string } | null = null;
  removeAttribute = vi.fn((name: string) => {
    if (name === "src") this.src = "";
  });
  load = vi.fn(() => {
    this.currentTime = 0;
    this.dispatchEvent(new Event("loadstart"));
  });
  play = vi.fn(async () => {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  });
}

let audio: FakeAudio;
let manager: typeof import("./audioManager").default;
let audioContext: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("synthetic source has no CORS access")),
  );
  vi.stubGlobal("Audio", function () {
    audio = new FakeAudio();
    return audio;
  });
  audioContext = vi.fn(() => {
    throw new Error("Web/mygo must not create an audio graph");
  });
  vi.stubGlobal("AudioContext", audioContext);
  vi.stubGlobal("MediaError", {
    MEDIA_ERR_ABORTED: 1,
    MEDIA_ERR_NETWORK: 2,
    MEDIA_ERR_DECODE: 3,
    MEDIA_ERR_SRC_NOT_SUPPORTED: 4,
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(["web", "mygo"])("AudioManager %s HTMLAudio path", (kind) => {
  beforeEach(async () => {
    host.isMygo = kind === "mygo";
    manager = (await import("./audioManager")).default;
  });

  it("音源解密标识在续播时保留，在切换普通音源或清空时重置", async () => {
    const { playbackDecryption, activePlaybackEngine } =
      await import("@/core/audio-player/playbackCapabilities");
    await manager.play("https://decrypt.example/?audio_params=params", { autoPlay: false });
    expect(playbackDecryption.value).toBe("server");
    expect(activePlaybackEngine.value).toBe("web-audio");
    await manager.play();
    expect(playbackDecryption.value).toBe("server");
    await manager.play("https://audio.example/direct.mp3", { autoPlay: false });
    expect(playbackDecryption.value).toBeNull();
    await manager.play("https://decrypt.example/?audio_params=params", { autoPlay: false });
    await manager.clearSource();
    expect(playbackDecryption.value).toBeNull();
  });

  it("只在本地音源加载后展示元数据，切换浏览器在线音源时清空", async () => {
    const { playbackAudioInfo } = await import("@/core/audio-player/playbackCapabilities");
    const local = { codec: "flac", bitrateKbps: 1420, bitsPerSample: 24, sampleRateHz: 96000 };
    await manager.play("blob:local.flac", {
      autoPlay: false,
      source: { platform: "local", format: "flac", audioInfo: local },
    });
    expect(playbackAudioInfo.value).toBeUndefined();
    audio.dispatchEvent(new Event("loadedmetadata"));
    expect(playbackAudioInfo.value).toEqual(local);
    audio.dispatchEvent(new Event("timeupdate"));
    expect(playbackAudioInfo.value).toBe(local);

    await manager.play("https://audio.example/online.aac", {
      autoPlay: false,
      source: { platform: "kuwo", format: "aac" },
    });
    expect(playbackAudioInfo.value).toBeUndefined();
    audio.dispatchEvent(new Event("loadedmetadata"));
    expect(playbackAudioInfo.value).toBeUndefined();
  });

  it("preserves typed source admission and its element-less media error through the engine facade", async () => {
    const url = "https://audio.example/container-without-extension";
    const error = vi.fn();
    manager.on("error", error);
    await manager.play(url, {
      autoPlay: false,
      source: { platform: "migu", format: "m4a" },
    });
    const source = [...audio.children][0];
    expect(source).toMatchObject({ src: url, type: "audio/mp4" });
    expect(audio.src).toBe("");
    expect(manager.src).toBe(url);
    const failure = new Event("error");
    source.dispatchEvent(failure);
    expect(manager.getErrorCode()).toBe(4);
    expect(error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        detail: { originalEvent: failure, errorCode: 4, errorMessage: "" },
      }),
    );
    manager.clearSource();
    expect(audio.children.size).toBe(0);
    source.dispatchEvent(new Event("error"));
    expect(error).toHaveBeenCalledOnce();
  });
  it("forwards every legacy media event and independently removes engine subscriptions", async () => {
    const { audioEventTypes } = await import("@/core/audio-player/IPlaybackEngine");
    await manager.play("https://audio.example/events.mp3", { autoPlay: false });
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribe = manager.onEngineEvent(first);
    const unsubscribeSecond = manager.onEngineEvent(second);
    for (const type of audioEventTypes) {
      if (type === "processingchange") continue;
      const listener = vi.fn();
      manager.on(type, listener);
      const event = new Event(type);
      audio.dispatchEvent(event);
      expect(listener).toHaveBeenCalledOnce();
      if (type === "error") {
        expect(listener).toHaveBeenCalledWith(
          expect.objectContaining({
            detail: expect.objectContaining({ originalEvent: event }),
          }),
        );
      } else {
        expect(listener).toHaveBeenCalledWith(event);
      }
      manager.off(type, listener);
    }
    first.mockClear();
    second.mockClear();
    unsubscribe();
    audio.dispatchEvent(new Event("timeupdate"));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    unsubscribeSecond();
  });
  it("drops stale owners and stops an in-progress event dispatch when a listener revokes its source", async () => {
    await manager.play("https://audio.example/retired.mp3");
    const retired = audio;
    await manager.play("https://audio.example/current.mp3");
    const later = vi.fn();
    manager.on("timeupdate", () => {
      void manager.clearSource();
    });
    manager.on("timeupdate", later);
    retired.dispatchEvent(new Event("timeupdate"));
    expect(later).not.toHaveBeenCalled();
    audio.dispatchEvent(new Event("timeupdate"));
    expect(manager.src).toBe("");
    expect(later).not.toHaveBeenCalled();
  });
  it("maps paused, buffering, playable stalls and natural EOF without changing the browser readiness snapshot", async () => {
    expect(manager.state).toBe("idle");
    await manager.play("https://audio.example/state.mp3", { autoPlay: false });
    expect(manager.state).toBe("paused");
    expect(manager.readyState).toBe(1);
    await manager.play();
    audio.dispatchEvent(new Event("waiting"));
    expect(manager.state).toBe("buffering");
    audio.readyState = 3;
    audio.dispatchEvent(new Event("stalled"));
    expect(manager.state).toBe("playing");
    expect(manager.readyState).toBe(3);
    manager.pause();
    audio.dispatchEvent(new Event("waiting"));
    expect(manager.state).toBe("paused");
    audio.ended = true;
    audio.dispatchEvent(new Event("ended"));
    expect(manager.state).toBe("ended");
    audio.error = { code: 2 };
    expect(manager.state).toBe("error");
  });
  it("clears buffered source when its local authorization is revoked", async () => {
    await manager.play("http://127.0.0.1:12345/ticket", { autoPlay: false });
    const revoked = audio;
    revoked.load.mockClear();
    revoked.removeAttribute.mockClear();
    manager.clearSource();
    expect(revoked.removeAttribute).toHaveBeenCalledExactlyOnceWith("src");
    expect(revoked.src).toBe("");
    expect(revoked.load).toHaveBeenCalledOnce();
    expect(audio.paused).toBe(true);
  });
  it("preloads without play, then resumes and pauses without a WebAudio graph", async () => {
    await manager.play("https://audio.example/first.mp3", { autoPlay: false });
    expect(audio.load).toHaveBeenCalled();
    expect(audio.play).not.toHaveBeenCalled();
    expect(audio.crossOrigin).toBeNull();
    audio.pause.mockClear();
    await manager.play(undefined, { fadeIn: true, fadeDuration: 0.3 });
    expect(manager.paused).toBe(false);
    manager.pause({ fadeOut: true, fadeDuration: 0.3 });
    expect(manager.paused).toBe(true);
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(audioContext).not.toHaveBeenCalled();
    expect(manager.getFrequencyData()).toHaveLength(0);
  });

  it("switches sources, seeks and forwards the media clock without extra timers", async () => {
    const tick = vi.fn();
    manager.on("timeupdate", tick);
    manager.setVolume(0.7);
    manager.setRate(1.25);
    await manager.play("https://audio.example/first.mp3");
    manager.seek(12.5);
    audio.dispatchEvent(new Event("timeupdate"));
    expect(manager.currentTime).toBe(12.5);
    expect(manager.duration).toBe(180);
    expect(tick).toHaveBeenCalledOnce();
    await manager.play("https://audio.example/second.mp3");
    expect(manager.src).toBe("https://audio.example/second.mp3");
    expect(manager.currentTime).toBe(0);
    expect(audio.volume).toBe(0.7);
    expect(audio.playbackRate).toBe(1.25);
    manager.off("timeupdate", tick);
    audio.dispatchEvent(new Event("timeupdate"));
    expect(tick).toHaveBeenCalledOnce();
  });

  it("propagates a policy rejection without a media error and allows a later gesture", async () => {
    const mediaError = vi.fn();
    manager.on("error", mediaError);
    const rejection = new DOMException("blocked", "NotAllowedError");
    audio.play.mockRejectedValueOnce(rejection);
    await expect(manager.play("https://audio.example/first.mp3")).rejects.toBe(rejection);
    expect(mediaError).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith("AudioManager: 播放失败", rejection);
    await manager.play();
    expect(manager.paused).toBe(false);
    expect(audio.load).toHaveBeenCalled();
  });

  it.each([2, 3, 4])("preserves media error code %s for existing recovery", async (code) => {
    const listener = vi.fn<(event: Event) => void>();
    manager.on("error", listener);
    audio.error = { code, message: "Media load failed" };
    audio.dispatchEvent(new Event("error"));
    expect(manager.getErrorCode()).toBe(code);
    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({ errorCode: code, errorMessage: "Media load failed" }),
      }),
    );
  });

  it("does not require setSinkId support or create an audio context", async () => {
    await manager.play("https://audio.example/first.mp3", { autoPlay: false });
    await expect(manager.setSinkId("default")).resolves.toBeUndefined();
    await expect(manager.setSinkId("persisted-device")).rejects.toMatchObject({
      name: "NotSupportedError",
    });
    expect(audioContext).not.toHaveBeenCalled();
  });
});
