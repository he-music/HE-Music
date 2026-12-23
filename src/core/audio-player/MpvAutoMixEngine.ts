import type { PlatformMpvPlayback } from "@/platform/mpvPlayback";
import type { AudioSourceInfo } from "@/core/audio-player/audioCapability";
import type { EqualizerCalibration } from "./equalizerCalibration";
import type { IPlaybackEngine, PlaybackEvent, PlayOptions } from "./IPlaybackEngine";
import { MpvPlaybackEngine } from "./MpvPlaybackEngine";
import {
  isAutoMixAligned,
  isPlannedAutoMixStart,
  type AutoMixEntry,
  type AutoMixTransition,
} from "./autoMix";

interface MixCandidate {
  deck: MpvPlaybackEngine;
  controller: AbortController;
  loaded: boolean;
  head: AutoMixEntry;
}

// 预载和淡出的事件不向上层转发。只有交接成功后才切换时钟和事件来源。
export class MpvAutoMixEngine implements IPlaybackEngine {
  private active: MpvPlaybackEngine;
  private prepared?: MixCandidate;
  private fading?: MpvPlaybackEngine;
  private restoreRate?: number;
  private finishTimer?: ReturnType<typeof setTimeout>;
  private retiring?: Promise<void>;
  private sessionOffset = 0;
  private spectrumDemand = false;
  private detach: () => void;
  private readonly listeners = new Set<(event: PlaybackEvent) => void>();

  constructor(private readonly provider: PlatformMpvPlayback) {
    this.active = new MpvPlaybackEngine(provider);
    this.detach = this.attach(this.active);
  }

  get id() {
    return this.active.id;
  }
  get capabilities() {
    return this.active.capabilities;
  }
  get state() {
    return this.active.state;
  }
  get currentTime() {
    return this.active.currentTime;
  }
  get duration() {
    return this.active.duration;
  }
  get paused() {
    return this.active.paused;
  }
  get src() {
    return this.active.src;
  }
  get sessionId() {
    return this.sessionOffset + this.active.sessionId;
  }
  get error() {
    return this.active.error;
  }
  get audioInfo() {
    return this.active.audioInfo;
  }
  get equalizerSampleRate() {
    return this.active.equalizerSampleRate;
  }

  init() {
    return this.active.init();
  }
  async destroy() {
    this.cancelAutoMix();
    this.detach();
    this.listeners.clear();
    await Promise.all([this.retiring, this.active.destroy()]);
  }

  play(url?: string, options?: PlayOptions) {
    if (url !== undefined) this.cancelAutoMix();
    return this.active.play(url, options);
  }
  pause() {
    this.cancelAutoMix();
    return this.active.pause();
  }
  stop() {
    return this.clearSource();
  }
  clearSource() {
    this.cancelAutoMix();
    return this.active.clearSource();
  }
  seek(seconds: number) {
    this.cancelAutoMix();
    return this.active.seek(seconds);
  }
  setVolume(value: number) {
    void this.prepared?.deck.setVolume(value).catch(() => undefined);
    void this.fading?.setVolume(value).catch(() => undefined);
    return this.active.setVolume(value);
  }
  getVolume() {
    return this.active.getVolume();
  }
  setReplayGainEnabled(enabled: boolean) {
    this.cancelAutoMix();
    return this.active.setReplayGainEnabled(enabled);
  }
  setRate(rate: number) {
    this.cancelAutoMix();
    return this.active.setRate(rate);
  }
  getRate() {
    return this.active.getRate();
  }
  getOutputDevices() {
    return this.active.getOutputDevices();
  }
  setSinkId(device: string) {
    this.cancelAutoMix();
    return this.active.setSinkId(device);
  }
  setEqualizerGains(gains: readonly number[], preampDb?: number) {
    this.active.setEqualizerGains(gains, preampDb);
    this.prepared?.deck.setEqualizerGains(gains, preampDb);
    this.fading?.setEqualizerGains(gains, preampDb);
  }
  setEqualizerCalibration(calibration: EqualizerCalibration) {
    this.active.setEqualizerCalibration(calibration);
    this.prepared?.deck.setEqualizerCalibration(calibration);
    this.fading?.setEqualizerCalibration(calibration);
  }
  get frequencySampleRate(): number | undefined {
    return this.active.frequencySampleRate;
  }
  getFrequencyData(buffer?: Uint8Array<ArrayBuffer>) {
    return this.active.getFrequencyData(buffer);
  }
  setSpectrumDemand(enabled: boolean): void {
    this.spectrumDemand = enabled;
    this.active.setSpectrumDemand(enabled);
  }
  onEvent(listener: (event: PlaybackEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  prepareAutoMix(url: string, head: AutoMixEntry, source?: AudioSourceInfo): boolean {
    if (
      !this.provider.initializeAlternate ||
      !this.provider.setMixMuted ||
      !this.provider.startMixFade ||
      this.fading
    )
      return false;
    this.cancelAutoMix();
    const from = this.active;
    const candidate: MixCandidate = {
      deck: new MpvPlaybackEngine(this.provider, !from.alternate),
      controller: new AbortController(),
      loaded: false,
      head,
    };
    this.prepared = candidate;
    void (async () => {
      await this.retiring;
      if (this.prepared !== candidate) return;
      try {
        await from.prepareMixDeck(candidate.deck);
        if (this.prepared !== candidate) return;
        await candidate.deck.play(url, { autoPlay: false, source, seek: head.cue });
        candidate.loaded = true;
      } catch {
        if (this.prepared === candidate) this.cancelAutoMix();
      }
    })();
    return true;
  }

  async tryAutoMix(
    owns: () => boolean,
    commit: () => void,
    plan: AutoMixTransition,
  ): Promise<boolean> {
    const { seconds, sync } = plan;
    const candidate = this.prepared;
    if (!candidate?.loaded || plan.style === "beatCut") return false;
    const from = this.active;
    const to = candidate.deck;
    const isPlaying = () => to.state === "playing";
    const remaining = () => from.duration - from.currentTime - plan.tail;
    const canStart = () =>
      this.prepared === candidate && owns() && isPlannedAutoMixStart(remaining(), plan);
    const { trim, cue } = candidate.head;
    const rate = from.getRate();
    const incomingRate = rate * (sync?.rate ?? 1);
    if (
      to.state !== "paused" ||
      !canStart() ||
      Math.abs(to.currentTime - cue) > 0.15 ||
      to.duration - to.currentTime < seconds * incomingRate
    )
      return false;
    const outgoing = from.mixRef;
    const incoming = to.mixRef;
    if (!outgoing || !incoming || !this.provider.startMixFade) return false;
    try {
      if (incomingRate !== to.getRate()) {
        await to.setRate(incomingRate);
        if (!canStart()) return false;
      }
      const playing = this.waitForPlaying(to, candidate.controller.signal);
      await to.play();
      if (!(await playing) || !canStart()) return false;
      const aligned = !sync || isAutoMixAligned(remaining(), to.currentTime - trim, sync);
      if (!aligned && to.getRate() !== rate) {
        await to.setRate(rate);
        if (!canStart()) return false;
      }
      const fadeSeconds = Math.min(seconds, remaining() / rate);
      if (to.duration - to.currentTime < fadeSeconds * to.getRate()) return false;
      await this.provider.startMixFade(
        outgoing,
        incoming,
        fadeSeconds,
        aligned && plan.style === "bassSwap",
      );
      if (this.prepared !== candidate || !isPlaying() || !owns()) {
        await this.provider.setMixMuted?.(outgoing, false);
        return false;
      }
      const nextSession = this.sessionId + 1;
      this.prepared = undefined;
      this.fading = from;
      if (to.getRate() !== rate) this.restoreRate = rate;
      this.detach();
      from.setSpectrumDemand(false);
      this.active = to;
      to.setSpectrumDemand(this.spectrumDemand);
      this.sessionOffset = nextSession - to.sessionId;
      this.detach = this.attach(to);
      this.finishTimer = setTimeout(() => this.finishFade(), fadeSeconds * 1000 + 100);
      commit();
      return true;
    } catch {
      return false;
    } finally {
      if (this.prepared === candidate) this.cancelAutoMix();
    }
  }

  cancelAutoMix(): void {
    const candidate = this.prepared;
    this.prepared = undefined;
    if (candidate) {
      candidate.controller.abort();
      this.retire(candidate.deck);
    }
    this.finishFade();
  }

  private attach(deck: MpvPlaybackEngine): () => void {
    return deck.onEvent((event) => {
      if (this.active !== deck) return;
      if (event.type === "ended" || event.type === "error" || event.type === "emptied")
        this.cancelAutoMix();
      const sessionId = this.sessionId;
      for (const listener of this.listeners) {
        if (this.sessionId !== sessionId || this.active !== deck) break;
        listener({ ...event, sessionId });
      }
    });
  }

  private finishFade(): void {
    clearTimeout(this.finishTimer);
    if (this.restoreRate !== undefined) {
      void this.active.setRate(this.restoreRate).catch(() => undefined);
      this.restoreRate = undefined;
    }
    const fading = this.fading;
    this.fading = undefined;
    if (fading) this.retire(fading);
  }

  private retire(deck: MpvPlaybackEngine): void {
    // 串行回收同一个实例槽，避免过期的销毁与下一次预载争用。
    this.retiring = Promise.all([this.retiring, deck.destroy().catch(() => undefined)]).then(
      () => {},
    );
  }

  private waitForPlaying(deck: MpvPlaybackEngine, signal: AbortSignal): Promise<boolean> {
    return new Promise((resolve) => {
      const settle = (playing: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        off();
        resolve(playing);
      };
      const abort = () => settle(false);
      const off = deck.onEvent(({ type }) => {
        if (type === "playing") settle(true);
        else if (type === "error" || type === "ended" || type === "emptied") settle(false);
      });
      const timer = setTimeout(abort, 500);
      signal.addEventListener("abort", abort, { once: true });
    });
  }
}
