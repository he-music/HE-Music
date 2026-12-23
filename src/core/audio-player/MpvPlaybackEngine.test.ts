import { describe, expect, it, vi } from "vitest";
import type { MpvEvent, MpvSnapshot, PlatformMpvPlayback } from "@/platform/mpvPlayback";
import { MpvAutoMixEngine } from "./MpvAutoMixEngine";
import { MpvPlaybackEngine } from "./MpvPlaybackEngine";

function setup(lifecycle = 1, duration = 90) {
  let snapshot: MpvSnapshot = {
    lifecycle,
    session: 0,
    sequence: 1,
    state: "idle",
    position: 0,
    duration,
    sampleRate: 0,
    rate: 1,
    volume: 1,
    source: "",
    device: "auto",
    error: null,
    supportsEqualizer: true,
  };
  let listener: ((event: MpvEvent) => void) | undefined;
  const next = (patch: Partial<MpvSnapshot> = {}) =>
    (snapshot = { ...snapshot, sequence: snapshot.sequence + 1, ...patch });
  const emit = (type: MpvEvent["type"], patch: Partial<MpvSnapshot> = {}) =>
    listener?.({ type, snapshot: next(patch) });
  const provider: PlatformMpvPlayback = {
    capabilities: {
      supportsRate: true,
      supportsSinkId: true,
      supportsSpectrum: true,
      supportsFade: false,
    },
    initialize: vi.fn(async () => snapshot),
    load: vi.fn(async (_lifecycle, request) =>
      next({
        session: snapshot.session + 1,
        source: request.url,
        sampleRate: 0,
        audioInfo: undefined,
        position: request.start,
        state: "paused",
      }),
    ),
    play: vi.fn(async () => {
      emit("playing", { state: "playing" });
    }),
    pause: vi.fn(async () => {
      emit("pause", { state: "paused" });
    }),
    stop: vi.fn(async () => next({ session: snapshot.session + 1, state: "idle" })),
    clearSource: vi.fn(async () =>
      next({
        session: snapshot.session + 1,
        state: "idle",
        source: "",
        position: 0,
        sampleRate: 0,
        audioInfo: undefined,
      }),
    ),
    seek: vi.fn(async (_lifecycle, _session, seconds) => {
      next({ position: seconds });
    }),
    setVolume: vi.fn(async () => {}),
    setReplayGainDb: vi.fn(async () => {}),
    setEqualizer: vi.fn(async () => {}),
    setSpectrumDemand: vi.fn(async () => {}),
    setRate: vi.fn(async () => {}),
    getOutputDevices: vi.fn(async () => [{ id: "auto", label: "Default", available: true }]),
    setOutputDevice: vi.fn(async () => {}),
    snapshot: vi.fn(async () => next()),
    destroy: vi.fn(async () => {}),
    onEvent: vi.fn((callback) => {
      listener = callback;
      return () => {
        listener = undefined;
      };
    }),
    teardown: vi.fn(),
  };
  return {
    provider,
    engine: new MpvPlaybackEngine(provider),
    emit,
    next,
    send: (event: MpvEvent) => listener?.(event),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

describe("mpv AutoMix", () => {
  const head = { duration: 90, trim: 0, cue: 0 };
  function setupMix(incomingDuration = 90) {
    const first = setup(2);
    const next = setup(3, incomingDuration);
    const route = (lifecycle: number) => (lifecycle === 2 ? first.provider : next.provider);
    const provider: PlatformMpvPlayback = {
      ...first.provider,
      initializeAlternate: next.provider.initialize,
      onDeckEvent: (alternate, listener) => route(alternate ? 3 : 2).onEvent(listener),
      snapshot: (lifecycle) => route(lifecycle).snapshot(lifecycle),
      load: (lifecycle, request) => route(lifecycle).load(lifecycle, request),
      play: (lifecycle, session) => route(lifecycle).play(lifecycle, session),
      setSpectrumDemand: async (lifecycle, enabled) => {
        await route(lifecycle).setSpectrumDemand?.(lifecycle, enabled);
      },
      destroy: (lifecycle) => route(lifecycle).destroy(lifecycle),
      startMixFade: vi.fn(async () => {}),
      setMixMuted: vi.fn(async () => {}),
    };
    return { engine: new MpvAutoMixEngine(provider), provider, first, next };
  }

  it.each([
    { rate: 1.1, phase: 0, expected: false },
    { rate: 0.9, phase: 0, expected: true },
    { rate: 0.9, phase: 0.25, expected: false },
  ])("以实际入场速度检查可用时长，速率 $rate 相位 $phase", async ({ rate, phase, expected }) => {
    const { engine, provider, first, next } = setupMix(rate > 1 ? 4.2 : 3.9);
    await engine.play("current.wav");
    engine.setSpectrumDemand(true);
    await vi.waitFor(() => expect(first.provider.setSpectrumDemand).toHaveBeenCalledWith(2, true));
    expect(engine.prepareAutoMix("next.wav", head)).toBe(true);
    await vi.waitFor(() => expect(next.provider.load).toHaveBeenCalledOnce());
    const commit = vi.fn();
    first.emit("timeupdate", { position: 86 });
    const sync = {
      rate,
      outgoing: { period: 0.5, phase },
      incoming: { period: 0.5 * rate, phase: 0 },
    };
    expect(await engine.tryAutoMix(() => true, commit, { tail: 0, seconds: 4, sync })).toBe(
      expected,
    );
    expect(provider.startMixFade).toHaveBeenCalledTimes(Number(expected));
    expect(commit).toHaveBeenCalledTimes(Number(expected));
    if (expected) {
      await vi.waitFor(() =>
        expect(first.provider.setSpectrumDemand).toHaveBeenLastCalledWith(2, false),
      );
      await vi.waitFor(() => expect(next.provider.setSpectrumDemand).toHaveBeenCalledWith(3, true));
      next.send({
        type: "timeupdate",
        snapshot: { ...(await next.provider.snapshot(3)), state: "playing" },
        spectrum: [0.0168],
      });
      expect(Array.from(engine.getFrequencyData())).toEqual([210]);
    } else {
      expect(next.provider.setSpectrumDemand).not.toHaveBeenCalled();
    }
    await engine.destroy();
  });

  it("以用户倍速计算媒体起点，取消同步过渡时恢复用户速度", async () => {
    const { engine, first, next } = setupMix();
    await engine.play("current.wav");
    await engine.setRate(1.5);
    engine.prepareAutoMix("next.wav", head);
    await vi.waitFor(() => expect(next.provider.load).toHaveBeenCalledOnce());
    first.emit("timeupdate", { position: 84 });
    const sync = {
      rate: 0.96,
      outgoing: { period: 0.5, phase: 0 },
      incoming: { period: 0.48, phase: 0 },
    };
    const plan = { tail: 0, start: 6, seconds: 4, sync };
    expect(await engine.tryAutoMix(() => true, vi.fn(), plan)).toBe(true);
    expect(engine.getRate()).toBeCloseTo(1.44);
    engine.cancelAutoMix();
    expect(engine.getRate()).toBe(1.5);
    await engine.destroy();
  });

  it.each([0.2, 0])("按实际入点预载，同速相位 %s 决定是否交换低频", async (phase) => {
    const { engine, provider, first, next } = setupMix();
    await engine.play("current.wav");
    expect(engine.prepareAutoMix("next.wav", { ...head, trim: 1, cue: 1.2 })).toBe(true);
    await vi.waitFor(() =>
      expect(next.provider.load).toHaveBeenCalledWith(3, expect.objectContaining({ start: 1.2 })),
    );
    first.emit("timeupdate", { position: 86 });
    const sync = { rate: 1, outgoing: { period: 0.5, phase: 0 }, incoming: { period: 0.5, phase } };
    const plan = { tail: 0, seconds: 4, style: "bassSwap", cue: 1.2, sync } as const;
    expect(await engine.tryAutoMix(() => true, vi.fn(), plan)).toBe(true);
    expect(provider.startMixFade).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.closeTo(4, 0),
      phase === 0.2,
    );
    await engine.destroy();
  });

  it("不调度快切，等待开播时错过计划窗口也不启动淡化", async () => {
    const { engine, provider, first, next } = setupMix();
    await engine.play("current.wav");
    engine.prepareAutoMix("next.wav", head);
    await vi.waitFor(() => expect(next.provider.load).toHaveBeenCalledOnce());
    const commit = vi.fn();
    first.emit("timeupdate", { position: 89.5 });
    expect(
      await engine.tryAutoMix(() => true, commit, {
        tail: 0,
        seconds: 0.04,
        start: 0.5,
        style: "beatCut",
      }),
    ).toBe(false);
    expect(next.provider.play).not.toHaveBeenCalled();
    first.emit("timeupdate", { position: 86 });
    vi.mocked(next.provider.play).mockImplementationOnce(async () => {
      first.emit("timeupdate", { position: 87 });
      next.emit("playing", { state: "playing" });
    });
    expect(await engine.tryAutoMix(() => true, commit, { tail: 0, seconds: 4 })).toBe(false);
    expect(next.provider.play).toHaveBeenCalledOnce();
    expect(provider.startMixFade).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    await engine.destroy();
  });

  it("忽略预读和淡出的事件，拖进度时释放旧音轨", async () => {
    const { engine, provider, first, next } = setupMix();
    const events = vi.fn();
    const commit = vi.fn(() => expect(engine.src).toBe("next.wav"));
    engine.onEvent(events);
    await engine.play("current.wav");
    const oldSession = engine.sessionId;
    first.emit("timeupdate", { position: 74 });
    events.mockClear();
    expect(engine.prepareAutoMix("next.wav", head)).toBe(true);
    await vi.waitFor(() => expect(next.provider.load).toHaveBeenCalledOnce());
    expect(engine.src).toBe("current.wav");
    expect(events).not.toHaveBeenCalled();
    await vi.waitFor(async () =>
      expect(
        await engine.tryAutoMix(() => true, commit, { tail: 0, seconds: 16, style: "bassSwap" }),
      ).toBe(true),
    );
    expect(provider.setMixMuted).toHaveBeenCalledWith({ lifecycle: 3, session: 0 }, true);
    expect(provider.startMixFade).toHaveBeenCalledWith(
      { lifecycle: 2, session: 1 },
      { lifecycle: 3, session: 1 },
      expect.closeTo(16, 0),
      true,
    );
    expect(engine.sessionId).toBeGreaterThan(oldSession);
    first.emit("ended", { state: "ended" });
    expect(events).not.toHaveBeenCalled();
    await engine.seek(20);
    expect(first.provider.destroy).toHaveBeenCalledWith(2);
    expect(next.provider.destroy).not.toHaveBeenCalled();
    await engine.destroy();
  });

  it("暂停时取消正在交接的音轨并保留原曲", async () => {
    const { engine, provider, first, next } = setupMix();
    const start = deferred<void>();
    vi.mocked(provider.startMixFade!).mockReturnValue(start.promise);
    await engine.play("current.wav");
    first.emit("timeupdate", { position: 85 });
    expect(engine.prepareAutoMix("next.wav", head)).toBe(true);
    await vi.waitFor(() => expect(next.provider.load).toHaveBeenCalledOnce());
    const commit = vi.fn();
    const mix = engine.tryAutoMix(() => true, commit, { tail: 0, seconds: 5 });
    await vi.waitFor(() => expect(provider.startMixFade).toHaveBeenCalledOnce());
    await engine.pause();
    start.resolve();
    expect(await mix).toBe(false);
    expect(commit).not.toHaveBeenCalled();
    expect(engine.src).toBe("current.wav");
    expect(first.provider.pause).toHaveBeenCalledWith(2, 1);
    expect(next.provider.destroy).toHaveBeenCalledWith(3);
    expect(provider.setMixMuted).toHaveBeenCalledWith({ lifecycle: 2, session: 1 }, false);
    await engine.destroy();
  });
});

describe("MpvPlaybackEngine", () => {
  it("仅在滤镜采样率变化时通知预览，切歌和清空音源时丢弃旧值", async () => {
    const { engine, emit, send, next } = setup();
    const rates: (number | undefined)[] = [];
    engine.onEvent(({ type }) => {
      if (type === "audioformatchange") rates.push(engine.equalizerSampleRate);
    });
    await engine.play("first");
    emit("loadedmetadata", { sampleRate: 44100 });
    const stale = next();
    emit("timeupdate", { position: 1 });
    emit("timeupdate", { position: 2 });
    await engine.play("second");
    emit("timeupdate", { sampleRate: 96000 });
    send({ type: "loadeddata", snapshot: stale });
    expect(engine.equalizerSampleRate).toBe(96000);
    emit("statechange", { sampleRate: 48000 });
    await engine.clearSource();
    expect(rates).toEqual([44100, undefined, 96000, 48000, undefined]);
  });

  it("仅在音轨观测数据变化时通知，拒绝上一音源的码率", async () => {
    const { engine, emit, next, send } = setup();
    const changes = vi.fn();
    engine.onEvent(({ type }) => {
      if (type === "audioinfochange") changes(engine.audioInfo);
    });
    await engine.play("https://audio.example/first", { autoPlay: false });
    const first = { codec: "aac", sampleRateHz: 44100, bitrateKbps: 0, approximate: false };
    emit("loadedmetadata", { audioInfo: first });
    emit("timeupdate", { position: 1, audioInfo: { ...first } });
    emit("timeupdate", { position: 2, audioInfo: { ...first } });
    const estimated = { ...first, bitrateKbps: 256, approximate: true };
    emit("audioinfochange", { audioInfo: estimated });
    const old = next();
    expect(changes.mock.calls).toEqual([[first], [estimated]]);

    await engine.play("https://audio.example/second", { autoPlay: false });
    expect(engine.audioInfo).toBeUndefined();
    send({ type: "audioinfochange", snapshot: { ...old, sequence: old.sequence + 100 } });
    expect(engine.audioInfo).toBeUndefined();
    expect(changes.mock.calls).toEqual([[first], [estimated], [undefined]]);
  });

  it("平均码率和采样率不变时，也会转发补到的原始位深", async () => {
    const { engine, emit } = setup();
    const depths: (number | undefined)[] = [];
    engine.onEvent(({ type }) => {
      if (type === "audioinfochange") depths.push(engine.audioInfo?.bitsPerSample);
    });
    await engine.play("https://audio.example/hi-res", { autoPlay: false });
    const initial = { codec: "flac", sampleRateHz: 44100, bitrateKbps: 1902, approximate: false };
    emit("loadedmetadata", { audioInfo: initial });
    emit("audioinfochange", { audioInfo: { ...initial, bitsPerSample: 24 } });
    emit("timeupdate", { audioInfo: { ...initial, bitsPerSample: 24 }, position: 1 });
    expect(depths).toEqual([undefined, 24]);
  });

  it("在同一生命周期内保留均衡器，关闭时清空滤镜", async () => {
    const { engine, provider } = setup();
    expect(engine.capabilities.supportsEqualizer).toBe(false);
    await engine.init();
    expect(engine.capabilities.supportsEqualizer).toBe(true);
    expect(engine.capabilities.supportsSpectrum).toBe(true);

    const gains = Array.from({ length: 10 }, (_, index) => (index === 5 ? 6 : 0));
    engine.setEqualizerGains(gains, -3);
    await engine.play("first", { autoPlay: false });
    const bands = gains.map((gain, i) => ({
      type: "PK",
      frequency: 31.25 * 2 ** i,
      gain,
      q: Math.SQRT2,
    }));
    expect(provider.setEqualizer).toHaveBeenLastCalledWith(1, bands, -3);
    engine.setEqualizerGains(gains, -3);
    await engine.play("second", { autoPlay: false });
    expect(provider.setEqualizer).toHaveBeenCalledTimes(1);
    engine.setEqualizerGains(Array<number>(10).fill(0));
    await engine.seek(4);
    expect(provider.setEqualizer).toHaveBeenLastCalledWith(
      1,
      bands.map((band) => ({ ...band, gain: 0 })),
      0,
    );
    engine.setEqualizerGains([]);
    await vi.waitFor(() => expect(provider.setEqualizer).toHaveBeenLastCalledWith(1, [], 0));
  });
  it("先暂停加载、恢复音量倍速，再播放；高频 getter 不调用 Go", async () => {
    const { engine, provider } = setup();
    await engine.setVolume(0.4);
    await engine.setRate(1.5);
    await engine.play("gateway", {
      seek: 12,
      source: { platform: "local", format: "dsf", fileEpoch: 3, identity: "song-id" },
    });
    expect(provider.load).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ autoPlay: false, start: 12, format: "dsf", fileEpoch: 3 }),
    );
    expect(provider.setVolume).toHaveBeenLastCalledWith(1, 1, 0.4);
    expect(provider.setRate).toHaveBeenLastCalledWith(1, 1, 1.5);
    expect(provider.play).toHaveBeenCalledOnce();
    for (let i = 0; i < 500; i++) void engine.currentTime;
    expect(provider.snapshot).not.toHaveBeenCalled();
    expect(engine.src).toBe("song-id");
  });
  it("起播前应用单曲增益，切换设置或音源时恢复增益，不改用户音量", async () => {
    const { engine, provider } = setup();
    await engine.setReplayGainEnabled(true);
    await engine.setVolume(0.4);
    await engine.play("A", {
      source: { platform: "test", format: "flac", replayGain: { track_gain_db: -6 } },
    });
    expect(provider.setReplayGainDb).toHaveBeenLastCalledWith(1, 1, -6);
    expect(vi.mocked(provider.setReplayGainDb).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(provider.play).mock.invocationCallOrder[0],
    );
    await engine.setReplayGainEnabled(false);
    expect(provider.setReplayGainDb).toHaveBeenLastCalledWith(1, 1, 0);
    await engine.setReplayGainEnabled(true);
    expect(provider.setReplayGainDb).toHaveBeenLastCalledWith(1, 1, -6);
    await engine.play("B");
    expect(provider.setReplayGainDb).toHaveBeenLastCalledWith(1, 2, 0);
    expect(provider.setVolume).toHaveBeenLastCalledWith(1, 2, 0.4);
    expect(engine.getVolume()).toBe(0.4);
  });

  it.each(["pause", "clear"])("加载期间 %s 不复活播放", async (operation) => {
    const { engine, provider, next } = setup();
    const loading = deferred<MpvSnapshot>();
    vi.mocked(provider.load).mockReturnValueOnce(loading.promise);
    const play = engine.play("A");
    await vi.waitFor(() => expect(provider.load).toHaveBeenCalled());
    const cancel = operation === "pause" ? engine.pause() : engine.clearSource();
    loading.resolve(next({ session: 1, state: "paused" }));
    await Promise.all([play, cancel]);
    expect(provider.play).not.toHaveBeenCalled();
    if (operation === "clear") expect(provider.clearSource).toHaveBeenCalledWith(1, 1);
  });
  it("暂停预加载期间显式播放读取最新意图", async () => {
    const { engine, provider, next } = setup();
    const loading = deferred<MpvSnapshot>();
    vi.mocked(provider.load).mockReturnValueOnce(loading.promise);
    const play = engine.play("A", { autoPlay: false });
    await vi.waitFor(() => expect(provider.load).toHaveBeenCalled());
    await engine.play();
    loading.resolve(next({ session: 1, state: "paused" }));
    await play;
    expect(provider.play).toHaveBeenCalledOnce();
  });
  it("缓冲快照转换等待和恢复事件", async () => {
    const { engine, emit } = setup();
    await engine.play("A");
    const events: string[] = [];
    engine.onEvent((event) => events.push(event.type));
    emit("timeupdate", { state: "buffering", position: 5 });
    expect(events).toEqual(["waiting", "timeupdate"]);
    expect(engine.currentTime).toBe(5);
    emit("timeupdate", { state: "playing", position: 6 });
    expect(events).toEqual(["waiting", "timeupdate", "playing", "timeupdate"]);
  });
  it("快速换源时忽略尚未发出新加载前的旧错误", async () => {
    const { engine, provider, next, send } = setup();
    const loading = deferred<MpvSnapshot>();
    vi.mocked(provider.load).mockReturnValueOnce(loading.promise);
    const first = engine.play("A");
    await vi.waitFor(() => expect(provider.load).toHaveBeenCalled());
    const second = engine.play("B");
    const events = vi.fn();
    engine.onEvent(events);
    send({
      type: "error",
      snapshot: next({ session: 1, error: { kind: "decode", message: "old" }, state: "error" }),
    });
    expect(events).not.toHaveBeenCalled();
    loading.resolve(next({ session: 1, error: null, state: "paused" }));
    await Promise.all([first, second]);
    expect(provider.play).toHaveBeenCalledTimes(1);
    expect(engine.src).toBe("B");
    expect(engine.error).toBeUndefined();
  });
  it("旧会话与逆序快照不触发下一首或回退位置", async () => {
    const { engine, provider, next, send } = setup();
    const events = vi.fn();
    engine.onEvent(events);
    await engine.play("A");
    await engine.play("B");
    events.mockClear();
    send({ type: "ended", snapshot: { ...next(), session: 1, state: "ended", position: 89 } });
    expect(events).not.toHaveBeenCalled();
    send({ type: "ended", snapshot: { ...next(), lifecycle: 0, session: 2, state: "ended" } });
    send({ type: "ended", snapshot: { ...next(), sequence: 1, session: 3, state: "ended" } });
    expect(events).not.toHaveBeenCalled();
    await engine.seek(30);
    send({ type: "timeupdate", snapshot: { ...next(), sequence: 1, session: 2, position: 1 } });
    expect(engine.currentTime).toBeGreaterThanOrEqual(30);
    expect(provider.snapshot).toHaveBeenCalledOnce();
  });
  it.each(["seek", "setRate"] as const)(
    "%s 命令快照先到也不会吞掉当前会话的结束或错误通知",
    async (command) => {
      for (const type of ["ended", "error"] as const) {
        for (const newer of [false, true]) {
          const { engine, provider, next, send } = setup();
          await engine.play("A");
          const events = vi.fn();
          engine.onEvent(events);
          const terminal = next({
            state: type,
            position: 45,
            error: type === "error" ? { kind: "decode", message: "late error" } : null,
          });
          const correction = newer
            ? next({ position: 46, state: "paused", error: null })
            : terminal;
          vi.mocked(provider.snapshot).mockResolvedValueOnce(correction);
          if (command === "seek") await engine.seek(45);
          else await engine.setRate(1.5);
          send({ type, snapshot: terminal });
          send({ type, snapshot: terminal });
          expect(events).toHaveBeenCalledExactlyOnceWith({
            type,
            sessionId: terminal.session,
            error: type === "error" ? { kind: "decode", message: "late error" } : undefined,
          });
          expect(engine.currentTime).toBe(correction.position);
          await engine.play("B");
          events.mockClear();
          send({ type, snapshot: terminal });
          expect(events).not.toHaveBeenCalled();
          await engine.destroy();
        }
      }
    },
  );
  it("默认设备映射 auto，失效设备暂停并抛错", async () => {
    const { engine, provider } = setup();
    await engine.setSinkId("default");
    expect(provider.setOutputDevice).toHaveBeenCalledWith(1, "auto");
    await expect(engine.setSinkId("missing")).rejects.toThrow("unavailable");
    expect(provider.pause).toHaveBeenCalled();
    expect(provider.setOutputDevice).toHaveBeenCalledTimes(1);
  });
  it("接收原生频谱和 PCM 采样率，并在需求关闭时清空缓存", async () => {
    const { engine, provider, send } = setup();
    await engine.init();
    await engine.play("track");
    engine.setSpectrumDemand(true);
    await vi.waitFor(() => expect(provider.setSpectrumDemand).toHaveBeenCalledWith(1, true));
    send({
      type: "timeupdate",
      snapshot: { ...(await provider.snapshot(1)), state: "playing", sampleRate: 96_000 },
      spectrum: [0, 0.00168, 0.0168, 1],
      spectrumSampleRate: 48_000,
    });
    expect(Array.from(engine.getFrequencyData())).toEqual([0, 133, 210, 255]);
    expect(engine.frequencySampleRate).toBe(48_000);
    send({
      type: "seeking",
      snapshot: { ...(await provider.snapshot(1)), state: "playing" },
    });
    expect(Array.from(engine.getFrequencyData())).toEqual([]);
    expect(engine.frequencySampleRate).toBeUndefined();
    engine.setSpectrumDemand(false);
    await vi.waitFor(() => expect(provider.setSpectrumDemand).toHaveBeenLastCalledWith(1, false));
    send({
      type: "timeupdate",
      snapshot: { ...(await provider.snapshot(1)), state: "playing" },
      spectrum: [1],
    });
    expect(Array.from(engine.getFrequencyData?.() ?? [])).toEqual([]);
  });

  it("枚举错误原样报告，销毁等候真实释放", async () => {
    const { engine, provider } = setup();
    await engine.init();
    vi.mocked(provider.getOutputDevices).mockRejectedValueOnce(new Error("enumeration"));
    await expect(engine.getOutputDevices()).rejects.toThrow("enumeration");
    const released = deferred<void>();
    vi.mocked(provider.destroy).mockReturnValueOnce(released.promise);
    let done = false;
    const destroying = engine.destroy().then(() => {
      done = true;
    });
    await vi.waitFor(() => expect(provider.destroy).toHaveBeenCalled());
    expect(done).toBe(false);
    released.resolve();
    await destroying;
    expect(done).toBe(true);
  });
});
