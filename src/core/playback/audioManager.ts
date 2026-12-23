/**
 * @file AudioManager.ts
 * @description 对业务提供稳定的播放、事件和音频处理兼容入口
 * @author imsyy
 */

import {
  activePlaybackEngine,
  playbackDecryption,
  playbackAudioInfo,
  audioProcessingAvailable,
  playbackCapabilities,
} from "@/core/audio-player/playbackCapabilities";
export {
  audioProcessingAvailable,
  playbackCapabilities,
} from "@/core/audio-player/playbackCapabilities";
import { BrowserPlaybackEngine } from "@/core/audio-player/BrowserPlaybackEngine";
import { MpvAutoMixEngine } from "@/core/audio-player/MpvAutoMixEngine";
import { PLAYBACK_ENGINE_ID, type PlaybackEngineId } from "@/core/audio-player/IPlaybackEngine";
import {
  audioEventTypes,
  type AudioEventType,
  type EngineCapabilities,
  type IPlaybackEngine,
  type PauseOptions,
  type PlayOptions,
  type PlaybackEvent,
} from "@/core/audio-player/IPlaybackEngine";
import { getAudioDecryption } from "@/platform/audioSource";
import { platform } from "@/platform";
import { shallowRef } from "vue";
import type { EqualizerResponse } from "@/core/audio-player/equalizer";
import type { EqualizerCalibration } from "@/core/audio-player/equalizerCalibration";
import type { PlaybackAudioInfo } from "@/core/audio-player/playbackAudioInfo";
import type { AutoMixEntry, AutoMixTransition } from "@/core/audio-player/autoMix";
import type { AudioSourceInfo } from "@/core/audio-player/audioCapability";

export type { AudioEventType } from "@/core/audio-player/IPlaybackEngine";

function createBrowserPlaybackEngine(): BrowserPlaybackEngine {
  return new BrowserPlaybackEngine({
    reloadOnSeek: platform.kind === "mygo" && platform.os === "darwin",
  });
}

function isAudioEvent(type: PlaybackEvent["type"]): type is AudioEventType {
  return audioEventTypes.some((event) => event === type);
}

/** 兼容门面不持有 HTMLAudioElement、AudioContext 或输出路由。 */
export class AudioManager {
  public readonly equalizerResponse = shallowRef<EqualizerResponse>();
  public readonly equalizerSampleRate = shallowRef<number>();
  private readonly eventListeners = new Map<AudioEventType, Set<(event: Event) => void>>();
  private unsubscribe: () => void;
  private readonly engineListeners = new Set<(event: PlaybackEvent) => void>();
  private switchTail: Promise<void> = Promise.resolve();
  private pendingSwitches = 0;
  private eventRevision = 0;
  private audioInfoSource?: { local?: PlaybackAudioInfo };
  private replayGainEnabled = false;
  private spectrumDemand = false;
  private equalizerSettings?:
    { gains: readonly number[]; preampDb?: number } | EqualizerCalibration;

  constructor(private engine: IPlaybackEngine = createBrowserPlaybackEngine()) {
    this.unsubscribe = engine.onEvent((event) => {
      if (this.engine === engine) this.forward(event);
    });
    this.syncCapabilities();
  }

  public setEngine(id: PlaybackEngineId): Promise<void> {
    ++this.pendingSwitches;
    const switchEngine = async () => {
      if (this.engine.id === id) {
        await this.engine.init();
        this.syncCapabilities();
        return;
      }
      ++this.eventRevision;
      this.unsubscribe();
      playbackDecryption.value = null;
      this.clearAudioInfo();
      await this.engine.clearSource();
      await this.engine.destroy();
      if (id === PLAYBACK_ENGINE_ID.MPV) {
        if (!platform.mpvPlayback) throw new Error("mpv unavailable");
        this.engine = new MpvAutoMixEngine(platform.mpvPlayback);
      } else {
        this.engine = createBrowserPlaybackEngine();
      }
      const engine = this.engine;
      this.unsubscribe = engine.onEvent((event) => {
        if (this.engine === engine) this.forward(event);
      });
      this.syncCapabilities();
      await engine.init();
      engine.setSpectrumDemand?.(this.spectrumDemand);
      this.applyEqualizer();
      this.syncCapabilities();
      await engine.setReplayGainEnabled(this.replayGainEnabled);
    };
    const result = this.switchTail.then(switchEngine).finally(() => {
      --this.pendingSwitches;
    });
    this.switchTail = result.catch(() => undefined);
    return result;
  }
  public async init(): Promise<void> {
    await this.engine.init();
    this.syncCapabilities();
  }

  public async destroy(): Promise<void> {
    this.unsubscribe();
    playbackDecryption.value = null;
    this.clearAudioInfo();
    this.offAll();
    this.engineListeners.clear();
    await this.engine.destroy();
    this.syncCapabilities();
  }

  public async play(url?: string, options: PlayOptions = {}): Promise<void> {
    if (url !== undefined) {
      playbackDecryption.value = getAudioDecryption(url);
      playbackAudioInfo.value = undefined;
      this.audioInfoSource = { local: options.source?.audioInfo };
    }
    const source = this.audioInfoSource;
    try {
      await this.engine.play(url, options);
    } catch (error) {
      if (url !== undefined && this.audioInfoSource === source) this.clearAudioInfo();
      console.error("AudioManager: 播放失败", error);
      throw error;
    }
  }

  public pause(options: PauseOptions = {}): Promise<void> {
    return this.engine.pause(options);
  }

  public prepareAutoMix(url: string, head: AutoMixEntry, source?: AudioSourceInfo): boolean {
    if (this.pendingSwitches) return false;
    if (this.engine instanceof MpvAutoMixEngine)
      return this.engine.prepareAutoMix(url, head, source);
    return (
      this.engine instanceof BrowserPlaybackEngine && this.engine.prepareAutoMix(url, head, source)
    );
  }

  public tryAutoMix(
    plan: AutoMixTransition,
    source: AudioSourceInfo | undefined,
    canCommit: () => boolean,
    commit: () => void,
  ): Promise<boolean> {
    const engine = this.engine;
    if (this.pendingSwitches) return Promise.resolve(false);
    const owns = () => this.engine === engine && !this.pendingSwitches && canCommit();
    const onCommit = () => {
      this.audioInfoSource = { local: source?.audioInfo };
      if (engine instanceof MpvAutoMixEngine) {
        playbackAudioInfo.value = source?.audioInfo ?? engine.audioInfo;
        this.equalizerSampleRate.value = engine.equalizerSampleRate;
      }
      commit();
    };
    if (engine instanceof MpvAutoMixEngine) return engine.tryAutoMix(owns, onCommit, plan);
    if (engine instanceof BrowserPlaybackEngine) return engine.tryAutoMix(plan, owns, onCommit);
    return Promise.resolve(false);
  }

  public cancelAutoMix(): void {
    if (this.engine instanceof BrowserPlaybackEngine || this.engine instanceof MpvAutoMixEngine)
      this.engine.cancelAutoMix();
  }

  public toggle(): Promise<void> {
    return this.paused ? this.play() : this.pause();
  }

  public stop(): Promise<void> {
    if (this.engine.id === PLAYBACK_ENGINE_ID.MPV) this.clearAudioInfo();
    return this.engine.stop();
  }

  /** 清空已撤销的本地音源，同时释放已缓冲的字节和读取句柄。 */
  public clearSource(): Promise<void> {
    playbackDecryption.value = null;
    this.clearAudioInfo();
    if (this.pendingSwitches) return this.switchTail.then(() => this.engine.clearSource());
    return this.engine.clearSource();
  }

  public seek(time: number): Promise<void> {
    return this.engine.seek(time);
  }

  public setVolume(value: number): Promise<void> {
    return this.engine.setVolume(value);
  }

  public getVolume(): number {
    return this.engine.getVolume();
  }

  public setReplayGainEnabled(enabled: boolean): Promise<void> {
    this.replayGainEnabled = enabled;
    return this.engine.setReplayGainEnabled(enabled);
  }

  public setRate(value: number): Promise<void> {
    return this.engine.setRate(value);
  }

  public getRate(): number {
    return this.engine.getRate();
  }

  public setSinkId(deviceId: string): Promise<void> {
    return this.engine.setSinkId(deviceId);
  }

  public getOutputDevices() {
    return this.engine.getOutputDevices();
  }

  public setFilterGain(index: number, value: number): void {
    this.engine.setFilterGain?.(index, value);
    this.syncEqualizerResponse();
  }

  public setEqualizerGains(gains: readonly number[], preampDb?: number): void {
    this.equalizerSettings = { gains: [...gains], preampDb };
    this.applyEqualizer();
    this.syncEqualizerResponse();
  }

  public setEqualizerCalibration(calibration: EqualizerCalibration): void {
    this.equalizerSettings = calibration;
    this.applyEqualizer();
    this.syncEqualizerResponse();
  }

  private applyEqualizer(): void {
    const settings = this.equalizerSettings;
    if (!settings) return;
    if ("gains" in settings) this.engine.setEqualizerGains?.(settings.gains, settings.preampDb);
    else this.engine.setEqualizerCalibration?.(settings);
  }

  public getFilterGains(): number[] {
    return [...(this.engine.getFilterGains?.() ?? [])];
  }

  public getGainReduction() {
    return this.engine.getGainReduction?.();
  }

  public setSpectrumDemand(enabled: boolean): void {
    this.spectrumDemand = enabled;
    this.engine.setSpectrumDemand?.(enabled);
  }
  public get frequencySampleRate(): number | undefined {
    return this.engine.frequencySampleRate;
  }
  public getFrequencyData(buffer?: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
    return this.engine.getFrequencyData?.(buffer) ?? new Uint8Array(0);
  }
  public getSpectrumData(buffer?: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
    return this.engine.getSpectrumData?.(buffer) ?? this.getFrequencyData(buffer);
  }

  public on(event: AudioEventType, callback: (event: Event) => void): void {
    const listeners = this.eventListeners.get(event) ?? new Set<(event: Event) => void>();
    listeners.add(callback);
    this.eventListeners.set(event, listeners);
  }

  public off(event: AudioEventType, callback: (event: Event) => void): void {
    this.eventListeners.get(event)?.delete(callback);
  }

  public offAll(): void {
    this.eventListeners.clear();
  }

  public onEngineEvent(listener: (event: PlaybackEvent) => void): () => void {
    this.engineListeners.add(listener);
    return () => this.engineListeners.delete(listener);
  }

  public get engineId() {
    return this.engine.id;
  }

  public get capabilities(): EngineCapabilities {
    return this.engine.capabilities;
  }

  public get error() {
    return this.engine.error;
  }
  public get state() {
    return this.engine.state;
  }

  public get duration(): number {
    return this.engine.duration;
  }

  public get currentTime(): number {
    return this.engine.currentTime;
  }

  /** 过渡期保留浏览器缓冲快照，其他引擎按统一状态映射。 */
  public get readyState(): number {
    if (this.engine.readyState !== undefined) return this.engine.readyState;
    switch (this.state) {
      case "playing":
      case "paused":
      case "ended":
        return 4;
      case "buffering":
        return 2;
      default:
        return 0;
    }
  }

  public get paused(): boolean {
    return this.engine.paused;
  }

  public get src(): string {
    return this.engine.src;
  }

  public get sessionId(): number {
    return this.engine.sessionId;
  }

  /** 错误仍保留 kind；仅在兼容旧的资源恢复流程时转换为媒体错误码。 */
  public getErrorCode(): number {
    const error = this.engine.error;
    if (!error) return 0;
    if (error.mediaErrorCode !== undefined) {
      return error.mediaErrorCode >= 1 && error.mediaErrorCode <= 4 ? error.mediaErrorCode : 0;
    }
    switch (error.kind) {
      case "network":
        return 2;
      case "decode":
        return 3;
      case "source":
        return 4;
      default:
        return 0;
    }
  }

  private clearAudioInfo(): void {
    this.audioInfoSource = undefined;
    playbackAudioInfo.value = undefined;
  }

  private forward(event: PlaybackEvent): void {
    if (this.pendingSwitches) return;
    if (event.sessionId !== this.engine.sessionId) return;
    if (event.type === "audioformatchange") {
      this.equalizerSampleRate.value = this.engine.equalizerSampleRate;
    }
    if (event.type === "error" || event.type === "emptied") {
      playbackAudioInfo.value = undefined;
    } else if (
      this.audioInfoSource &&
      !event.error &&
      (event.type === "audioinfochange" || event.type === "loadedmetadata")
    ) {
      playbackAudioInfo.value = this.audioInfoSource.local ?? this.engine.audioInfo;
    }
    for (const listener of this.engineListeners) listener(event);
    if (this.pendingSwitches || event.sessionId !== this.engine.sessionId) return;
    if (event.type === "capabilitieschange") {
      // 同一音源从图谱降级到普通元素时，session 不变，但旧 owner 的分发必须结束。
      ++this.eventRevision;
      this.syncCapabilities();
    }
    const revision = this.eventRevision;
    if (!isAudioEvent(event.type)) return;
    const forwarded =
      event.type === "error"
        ? new CustomEvent("error", {
            detail: {
              originalEvent: event.originalEvent,
              errorCode: this.getErrorCode(),
              errorMessage: event.error?.message ?? "",
              ...(this.engine.id === PLAYBACK_ENGINE_ID.MPV
                ? { errorKind: event.error?.kind }
                : {}),
            },
          })
        : (event.originalEvent ?? new Event(event.type));
    for (const listener of [...(this.eventListeners.get(event.type) ?? [])]) {
      if (event.sessionId !== this.engine.sessionId || revision !== this.eventRevision) break;
      listener(forwarded);
    }
  }

  private syncCapabilities(): void {
    this.equalizerSampleRate.value = this.engine.equalizerSampleRate;
    this.syncEqualizerResponse();
    activePlaybackEngine.value = this.engine.id;
    const next = this.engine.capabilities;
    const current = playbackCapabilities.value;
    if (
      current.supportsRate !== next.supportsRate ||
      current.supportsSinkId !== next.supportsSinkId ||
      current.supportsEqualizer !== next.supportsEqualizer ||
      current.supportsSpectrum !== next.supportsSpectrum ||
      current.supportsFade !== next.supportsFade
    ) {
      playbackCapabilities.value = next;
    }
    audioProcessingAvailable.value = next.supportsEqualizer;
  }

  private syncEqualizerResponse(): void {
    this.equalizerResponse.value = this.engine.getEqualizerResponse?.();
  }
}

export default new AudioManager();
