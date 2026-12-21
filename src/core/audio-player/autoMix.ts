import { mygoGatewayOrigin } from "../../platform/gateway";
import {
  AUTO_MIX_MUSIC_SECONDS,
  wrapBeat,
  type AutoMixBeat,
  type AutoMixMusic,
} from "./autoMixMusic";

const POWER_SAMPLE_SECONDS = 4;
const WINDOW_SECONDS = 0.05;
const MAX_TRIM_SECONDS = 5;
const QUIET_POWER = 10 ** (-55 / 10);
export const OVERLAP_WINDOWS = POWER_SAMPLE_SECONDS / WINDOW_SECONDS;

export type AutoMixSide = "head" | "tail";

export interface AutoMixEdge {
  readonly duration: number;
  readonly trim: number;
  /** 每个窗口内最响声道的均方功率，按播放顺序排列。 */
  readonly power: readonly number[];
  readonly music?: AutoMixMusic;
}

export interface AutoMixSync {
  readonly outgoing: AutoMixBeat;
  readonly incoming: AutoMixBeat;
  readonly rate: number;
}

export interface AutoMixEntry {
  readonly duration: number;
  /** 分析拍点的时间原点，不能随预载入点移动。 */
  readonly trim: number;
  readonly cue: number;
}

export interface AutoMixTransition {
  /** 微调后的入场曲目时间；未微调时从静音边界起播。 */
  readonly cue?: number;
  readonly tail: number;
  readonly seconds: number;
  readonly style?: "beatCut" | "bassSwap" | "tailRide";
  readonly start?: number;
  readonly sync?: AutoMixSync;
}

export function isAutoMixStartWindow(
  remaining: number,
  seconds: AutoMixTransition["seconds"],
): boolean {
  return remaining >= seconds - 0.45 && remaining <= seconds + 0.15;
}

export function getAutoMixStart(plan: AutoMixTransition): number {
  return plan.start ?? plan.seconds;
}

export function isPlannedAutoMixStart(remaining: number, plan: AutoMixTransition): boolean {
  if (plan.style === "beatCut") return Math.abs(remaining - getAutoMixStart(plan)) <= 0.065;
  if (plan.sync) return Math.abs(remaining - getAutoMixStart(plan)) <= 0.085;
  return isAutoMixStartWindow(remaining, getAutoMixStart(plan));
}

export function autoMixPhaseError(remaining: number, incomingTime: number, sync: AutoMixSync) {
  const outgoing = sync.outgoing;
  return wrapBeat(
    -remaining - outgoing.phase - (incomingTime - sync.incoming.phase) / sync.rate,
    outgoing.period,
  );
}

export const AUTO_MIX_PHASE_TOLERANCE = 0.09;

export function isAutoMixAligned(remaining: number, incomingTime: number, sync: AutoMixSync) {
  return Math.abs(autoMixPhaseError(remaining, incomingTime, sync)) <= AUTO_MIX_PHASE_TOLERANCE;
}

type EdgeAudio = Pick<AudioBuffer, "length" | "sampleRate" | "numberOfChannels" | "getChannelData">;

export function measureAutoMixEdge(
  buffer: EdgeAudio,
  side: AutoMixSide,
  duration: number,
): AutoMixEdge | undefined {
  if (!Number.isFinite(duration) || duration <= 0) return;
  const { length, sampleRate, numberOfChannels } = buffer;
  if (!numberOfChannels) return;
  const channels = Array.from({ length: numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const windowSize = Math.round(WINDOW_SECONDS * sampleRate);
  if (!windowSize) return;
  const maxTrimWindows = Math.floor((MAX_TRIM_SECONDS * sampleRate) / windowSize);
  const available = Math.min(Math.floor(length / windowSize), maxTrimWindows + OVERLAP_WINDOWS);
  const power: number[] = [];
  for (let i = 0; i < available; i++) {
    const from = side === "tail" ? length - (i + 1) * windowSize : i * windowSize;
    let peak = 0;
    for (const channel of channels) {
      let sum = 0;
      for (let j = from; j < from + windowSize; j++) sum += channel[j] ** 2;
      peak = Math.max(peak, sum / windowSize);
    }
    power.push(peak);
  }
  const firstActive = power.findIndex((value) => value > QUIET_POWER);
  if (firstActive < 0 || firstActive >= maxTrimWindows) return;
  // 只跳过至少连续 200 ms 的静音，并保留一个窗口。
  const trimWindows = firstActive >= 4 ? firstActive - 1 : 0;
  const overlap = power.slice(trimWindows, trimWindows + OVERLAP_WINDOWS);
  if (side === "tail") overlap.reverse();
  return { duration, trim: (trimWindows * windowSize) / sampleRate, power: overlap };
}

export async function analyzeAutoMixEdge(url: string, side: AutoMixSide, signal: AbortSignal) {
  const { decodeMixEdge } = await import("./autoMixDecode");
  signal.throwIfAborted();
  // 只对本地资源扩窗，不增加在线播放的 Range 流量。
  const gateway = mygoGatewayOrigin();
  const local = url.startsWith("blob:") || (gateway && url.startsWith(`${gateway}/__local/audio?`));
  const span = local ? 30 : AUTO_MIX_MUSIC_SECONDS;
  const clip = await decodeMixEdge(url, side, MAX_TRIM_SECONDS + span, signal);
  if (!clip) return;
  signal.throwIfAborted();
  return profileAutoMixEdge(clip.buffer, side, clip.duration, span, signal);
}

async function profileAutoMixEdge(
  buffer: AudioBuffer,
  side: AutoMixSide,
  duration: number,
  seconds: number,
  signal: AbortSignal,
): Promise<AutoMixEdge | undefined> {
  const edge = measureAutoMixEdge(buffer, side, duration);
  if (!edge || typeof Worker === "undefined") return edge;
  const { sampleRate, length } = buffer;
  const trim = Math.round(edge.trim * sampleRate);
  const cue = side === "head" ? trim : length - trim;
  const span = seconds * sampleRate;
  const from = side === "head" ? cue : Math.max(0, cue - span);
  const to = side === "head" ? Math.min(length, cue + span) : cue;
  const channelPower = (samples: Float32Array) => {
    let power = 0;
    for (let i = from; i < to; i += 19) power += samples[i] ** 2;
    return power;
  };
  let analysisChannel = buffer.getChannelData(0);
  let power = channelPower(analysisChannel);
  for (let i = 1; i < buffer.numberOfChannels; i++) {
    const channel = buffer.getChannelData(i);
    const energy = channelPower(channel);
    if (energy <= power) continue;
    analysisChannel = channel;
    power = energy;
  }
  const samples = analysisChannel.slice(from, to);
  let worker: Worker;
  try {
    worker = new Worker(new URL("./autoMixMusic.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return edge;
  }
  const music = await new Promise<AutoMixMusic | undefined>((resolve) => {
    const finish = (result?: AutoMixMusic) => {
      signal.removeEventListener("abort", abort);
      resolve(result);
    };
    const abort = () => finish();
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<AutoMixMusic>) => finish(event.data);
    worker.onerror = abort;
    try {
      worker.postMessage([samples, sampleRate, (from - cue) / sampleRate, side], [samples.buffer]);
    } catch {
      finish();
    }
  }).finally(() => worker.terminate());
  signal.throwIfAborted();
  return music ? { ...edge, music } : edge;
}
