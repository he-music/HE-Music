import type { PlatformMpvPlayback, MpvSnapshot, MpvEvent } from "@/platform/mpvPlayback";
import type { AutoEqFilter } from "./autoEq";
import type { EqualizerCalibration } from "./equalizerCalibration";
import { clampEqualizerPreamp, graphicEqualizerFilters } from "./equalizer";
import { trackReplayGainDb } from "@/core/audio-player/replayGain";
import { MpvPlaybackClock } from "./MpvPlaybackClock";
import {
  PLAYBACK_ENGINE_ID,
  audioEventTypes,
  type IPlaybackEngine,
  type PlaybackEvent,
  type PlaybackError,
  type PlayOptions,
} from "./IPlaybackEngine";
import { spectrumMagnitudeToByte } from "./spectrumLevel";

/** 单一原生实例；源命令串行发送，播放意图独立于异步源所有权。 */
export class MpvPlaybackEngine implements IPlaybackEngine {
  readonly id = PLAYBACK_ENGINE_ID.MPV;
  get capabilities() {
    return {
      ...this.provider.capabilities,
      supportsEqualizer: this.snapshot?.supportsEqualizer === true,
    };
  }
  private snapshot?: MpvSnapshot;
  // 命令快照可先于原生事件返回；业务通知单独去重，不能被状态校正吞掉。
  private readonly eventSequences = new Map<MpvEvent["type"], number>();
  private readonly clock = new MpvPlaybackClock();
  private readonly listeners = new Set<(event: PlaybackEvent) => void>();
  private unsubscribe?: () => void;
  private initializing?: Promise<void>;
  private tail: Promise<unknown> = Promise.resolve();
  private revision = 0;
  private intent = false;
  private loading = false;
  private intentRevision = 0;
  private loadingSession = 0;
  private activeLoadRevision = 0;
  private source = "";
  private volume = 1;
  private replayGainEnabled = false;
  private sourceReplayGainDb = 0;
  private appliedReplayGainDb = 0;
  private pendingEqualizer?: { bands: AutoEqFilter[]; preampDb: number };
  private appliedEqualizer = "";
  private rate = 1;
  private failure?: PlaybackError;
  private destroyed = false;
  private spectrum = new Uint8Array(0);
  private spectrumSampleRate?: number;
  private spectrumDemand = false;

  constructor(
    private readonly provider: PlatformMpvPlayback,
    readonly alternate = false,
  ) {}
  get mixRef() {
    return this.snapshot && { lifecycle: this.snapshot.lifecycle, session: this.sessionId };
  }
  async prepareMixDeck(next: MpvPlaybackEngine): Promise<void> {
    await next.init();
    const ref = next.mixRef;
    if (!ref || !this.provider.setMixMuted) throw new Error("mpv mix unavailable");
    await this.provider.setMixMuted(ref, true);
    await next.setVolume(this.volume);
    await next.setReplayGainEnabled(this.replayGainEnabled);
    if (this.snapshot?.device && this.snapshot.device !== "auto")
      await next.setSinkId(this.snapshot.device);
    if (this.pendingEqualizer)
      next.setEqualizer(this.pendingEqualizer.bands, this.pendingEqualizer.preampDb);
  }
  get sessionId() {
    return this.snapshot?.session ?? 0;
  }
  get state() {
    return this.failure ? ("error" as const) : (this.snapshot?.state ?? "idle");
  }
  get currentTime() {
    return this.clock.currentTime;
  }
  get duration() {
    return this.snapshot?.duration ?? 0;
  }
  get equalizerSampleRate() {
    return this.snapshot?.sampleRate || undefined;
  }
  get frequencySampleRate(): number | undefined {
    return this.spectrum.length ? this.spectrumSampleRate : undefined;
  }
  getFrequencyData(buffer?: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
    if (!this.spectrum.length) return this.spectrum;
    if (buffer?.length !== this.spectrum.length) return this.spectrum;
    buffer.set(this.spectrum);
    return buffer;
  }
  setSpectrumDemand(enabled: boolean): void {
    if (this.spectrumDemand === enabled) return;
    this.spectrumDemand = enabled;
    if (!enabled) this.spectrum = new Uint8Array(0);
    this.syncSpectrumDemand();
  }

  private syncSpectrumDemand(): void {
    const lifecycle = this.snapshot?.lifecycle;
    const enabled = this.spectrumDemand;
    if (lifecycle === undefined || !this.provider.setSpectrumDemand) return;
    void this.enqueue(async () => {
      if (this.snapshot?.lifecycle !== lifecycle || this.spectrumDemand !== enabled) return;
      await this.provider.setSpectrumDemand?.(lifecycle, enabled);
    }).catch(() => undefined);
  }

  get audioInfo() {
    return this.snapshot?.audioInfo;
  }
  get paused() {
    return !this.intent || !["playing", "buffering"].includes(this.state);
  }
  get src() {
    return this.source;
  }
  get error() {
    return this.failure;
  }

  init(): Promise<void> {
    if (this.destroyed) return Promise.reject(new Error("mpv engine destroyed"));
    if (this.snapshot) return Promise.resolve();
    return (this.initializing ??= (async () => {
      const receive = (event: MpvEvent) => this.receive(event);
      this.unsubscribe =
        this.provider.onDeckEvent?.(this.alternate, receive) ?? this.provider.onEvent(receive);
      try {
        const snapshot = this.alternate
          ? await this.provider.initializeAlternate?.()
          : await this.provider.initialize();
        if (!snapshot) throw new Error("mpv mix deck unavailable");
        this.accept(snapshot);
        if (this.spectrumDemand) this.syncSpectrumDemand();
      } catch (error) {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        throw error;
      } finally {
        this.initializing = undefined;
      }
    })());
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.tail.then(operation);
    this.tail = result.catch(() => undefined);
    return result;
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.spectrumDemand = false;
    this.spectrum = new Uint8Array(0);
    ++this.revision;
    this.intent = false;
    this.unsubscribe?.();
    await this.enqueue(async () => {
      if (this.initializing) await this.initializing;
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      if (this.snapshot) await this.provider.destroy(this.snapshot.lifecycle);
      this.snapshot = undefined;
      this.source = "";
      this.clock.update({ position: 0, duration: 0, rate: this.rate, state: "idle" });
    });
    this.listeners.clear();
  }

  async play(url?: string, options: PlayOptions = {}): Promise<void> {
    const intentRevision = ++this.intentRevision;
    this.intent = options.autoPlay !== false;
    if (!url) {
      if (this.loading) return;
      return this.enqueue(async () => {
        if (this.snapshot && this.intent && this.source)
          await this.provider.play(this.snapshot.lifecycle, this.sessionId);
      });
    }
    const revision = ++this.revision;
    this.loading = true;
    this.loadingSession = this.sessionId;
    this.source = options.source?.identity ?? url;
    this.failure = undefined;
    await this.enqueue(async () => {
      await this.init();
      if (revision !== this.revision || !this.snapshot) return;
      this.activeLoadRevision = revision;
      this.loadingSession = this.sessionId;
      const loaded = await this.provider.load(this.snapshot.lifecycle, {
        url,
        format: options.source?.format ?? "",
        fileEpoch: options.source?.fileEpoch ?? 0,
        localRef: options.source?.localRef ?? null,
        autoPlay: false,
        start: options.seek ?? 0,
      });
      this.accept(loaded);
      if (revision !== this.revision) return;
      await this.provider.setVolume(loaded.lifecycle, loaded.session, this.volume);
      await this.provider.setRate(loaded.lifecycle, loaded.session, this.rate);
      if (revision !== this.revision) return;
      this.sourceReplayGainDb = trackReplayGainDb(options.source?.replayGain);
      await this.applyReplayGain(loaded);
      if (revision !== this.revision) return;
      this.loading = false;
      if (this.intent && (this.intentRevision !== intentRevision || options.autoPlay !== false))
        await this.provider.play(loaded.lifecycle, loaded.session);
    }).finally(() => {
      if (revision === this.revision) this.loading = false;
    });
  }

  async pause(): Promise<void> {
    ++this.intentRevision;
    this.intent = false;
    this.spectrum = new Uint8Array(0);
    this.freeze();
    await this.enqueue(async () => {
      if (this.snapshot) await this.provider.pause(this.snapshot.lifecycle, this.sessionId);
    });
  }

  stop(): Promise<void> {
    return this.clearSource();
  }
  async clearSource(): Promise<void> {
    ++this.revision;
    this.intent = false;
    this.loading = false;
    this.source = "";
    this.freeze();
    await this.enqueue(async () => {
      if (this.snapshot)
        this.accept(await this.provider.clearSource(this.snapshot.lifecycle, this.sessionId));
    });
  }
  async seek(seconds: number): Promise<void> {
    this.spectrum = new Uint8Array(0);
    await this.enqueue(async () => {
      if (!this.snapshot) return;
      await this.provider.seek(this.snapshot.lifecycle, this.sessionId, seconds);
      this.accept(await this.provider.snapshot(this.snapshot.lifecycle));
    });
  }
  async setVolume(value: number): Promise<void> {
    this.volume = Math.max(0, Math.min(1, value));
    await this.enqueue(async () => {
      if (this.snapshot)
        await this.provider.setVolume(this.snapshot.lifecycle, this.sessionId, this.volume);
    });
  }
  getVolume() {
    return this.volume;
  }
  setEqualizerGains(gains: readonly number[], preampDb = 0): void {
    this.setEqualizer(
      graphicEqualizerFilters(gains, { keepZeroBands: true }),
      gains.length ? clampEqualizerPreamp(preampDb) : 0,
    );
  }

  setEqualizerCalibration({ profile, enabled }: EqualizerCalibration): void {
    this.setEqualizer(enabled ? [...profile.filters] : [], enabled ? profile.preampDb : 0);
  }

  private setEqualizer(bands: AutoEqFilter[], preampDb: number): void {
    const settings = { bands, preampDb };
    this.pendingEqualizer = settings;
    void this.enqueue(async () => {
      if (this.destroyed || this.pendingEqualizer !== settings) return;
      await this.init();
      if (!this.snapshot?.supportsEqualizer || this.pendingEqualizer !== settings) return;
      const key = JSON.stringify(settings);
      if (key === this.appliedEqualizer) return;
      await this.provider.setEqualizer(this.snapshot.lifecycle, bands, preampDb);
      this.appliedEqualizer = key;
    }).catch((error: unknown) => {
      if (!this.destroyed) console.error("设置 mpv 均衡器失败", error);
    });
  }

  async setReplayGainEnabled(enabled: boolean): Promise<void> {
    if (enabled === this.replayGainEnabled) return;
    this.replayGainEnabled = enabled;
    await this.enqueue(async () => {
      if (this.snapshot && this.source && !this.loading) await this.applyReplayGain(this.snapshot);
    });
  }
  private async applyReplayGain(snapshot: MpvSnapshot): Promise<void> {
    const db = this.replayGainEnabled ? this.sourceReplayGainDb : 0;
    if (db === this.appliedReplayGainDb) return;
    await this.provider.setReplayGainDb(snapshot.lifecycle, snapshot.session, db);
    this.appliedReplayGainDb = db;
  }
  async setRate(value: number): Promise<void> {
    this.rate = value;
    await this.enqueue(async () => {
      if (!this.snapshot) return;
      await this.provider.setRate(this.snapshot.lifecycle, this.sessionId, value);
      this.accept(await this.provider.snapshot(this.snapshot.lifecycle));
    });
  }
  getRate() {
    return this.rate;
  }
  async getOutputDevices() {
    await this.init();
    const snapshot = this.snapshot;
    if (!snapshot) throw new Error("mpv unavailable");
    return this.provider.getOutputDevices(snapshot.lifecycle);
  }
  async setSinkId(device: string): Promise<void> {
    const selected = device && device !== "default" ? device : "auto";
    await this.enqueue(async () => {
      await this.init();
      const snapshot = this.snapshot;
      if (!snapshot) throw new Error("mpv unavailable");
      if (selected !== "auto") {
        const devices = await this.provider.getOutputDevices(snapshot.lifecycle);
        if (!devices.some((item) => item.id === selected && item.available)) {
          this.intent = false;
          this.freeze();
          await this.provider.pause(snapshot.lifecycle, snapshot.session);
          throw new Error("Selected audio output is unavailable");
        }
      }
      await this.provider.setOutputDevice(snapshot.lifecycle, selected);
    });
  }
  onEvent(listener: (event: PlaybackEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private freeze(): void {
    this.clock.update({
      position: this.currentTime,
      duration: this.duration,
      rate: this.rate,
      state: "paused",
    });
  }
  private accept(next: MpvSnapshot): boolean {
    const previous = this.snapshot;
    if (
      previous &&
      (next.lifecycle !== previous.lifecycle ||
        next.session < previous.session ||
        next.sequence <= previous.sequence)
    )
      return false;
    if (next.session !== previous?.session) {
      this.eventSequences.clear();
      this.spectrum = new Uint8Array(0);
    }
    this.snapshot = next;
    this.failure = this.playbackError(next);
    this.clock.update({ ...next, state: this.intent ? next.state : "paused" });
    if (next.sampleRate !== (previous?.sampleRate ?? 0)) this.emitEvent("audioformatchange");
    const info = next.audioInfo;
    const before = previous?.audioInfo;
    if (
      this.source &&
      (!this.loading || this.activeLoadRevision === this.revision) &&
      ((info && next.session !== previous?.session) ||
        info?.codec !== before?.codec ||
        info?.bitrateKbps !== before?.bitrateKbps ||
        info?.approximate !== before?.approximate ||
        info?.bitsPerSample !== before?.bitsPerSample ||
        info?.sampleRateHz !== before?.sampleRateHz)
    ) {
      this.emitEvent("audioinfochange");
    }
    return true;
  }
  private playbackError(snapshot: MpvSnapshot): PlaybackError | undefined {
    const error = snapshot.error;
    if (!error) return undefined;
    const kind =
      error.kind === "library" || error.kind === "abi" || error.kind === "symbol"
        ? "engine"
        : error.kind;
    return { kind, message: error.message };
  }
  private receive(event: MpvEvent): void {
    if (
      !this.snapshot ||
      event.snapshot.lifecycle !== this.snapshot.lifecycle ||
      event.snapshot.session < this.snapshot.session ||
      (this.loading &&
        (this.activeLoadRevision !== this.revision ||
          event.snapshot.session <= this.loadingSession) &&
        event.type !== "deviceschange")
    )
      return;
    const previousState = this.state;
    const updated = this.accept(event.snapshot);
    if (updated && this.spectrumDemand) {
      if (this.state !== "playing" || event.type === "seeking" || event.type === "seeked") {
        this.spectrum = new Uint8Array(0);
      } else if (event.type === "timeupdate") {
        this.spectrumSampleRate = event.spectrumSampleRate;
        this.spectrum = Uint8Array.from(event.spectrum ?? [], spectrumMagnitudeToByte);
      }
    }

    if (event.snapshot.session !== this.sessionId) return;
    const terminal = event.type === "ended" || event.type === "error";
    if (!updated && !terminal) return;
    if (event.snapshot.sequence <= (this.eventSequences.get(event.type) ?? 0)) return;
    this.eventSequences.set(event.type, event.snapshot.sequence);
    if (!this.source && event.type !== "deviceschange") return;
    if (event.type === "ended" && this.loading) return;
    if (event.type === "error" && event.snapshot.error?.kind === "device") this.intent = false;
    if (this.state === "buffering" && previousState !== "buffering" && event.type !== "waiting")
      this.emitEvent("waiting");
    if (this.state === "playing" && previousState === "buffering" && event.type !== "playing")
      this.emitEvent("playing");
    const type =
      audioEventTypes.find((type) => type === event.type) ??
      (event.type === "deviceschange" || event.type === "statechange" || event.type === "emptied"
        ? event.type
        : undefined);
    if (type)
      this.emitEvent(
        type,
        event.type === "error" ? this.playbackError(event.snapshot) : this.failure,
      );
  }
  private emitEvent(type: PlaybackEvent["type"], error = this.failure): void {
    if (!this.source && type !== "deviceschange" && type !== "audioformatchange") return;
    const revision = this.revision;
    const sessionId = this.sessionId;
    for (const listener of [...this.listeners]) {
      if (revision !== this.revision || sessionId !== this.sessionId) break;
      listener({ type, sessionId, error });
    }
  }
}
