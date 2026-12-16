import {
  AUTO_MIX_MUSIC_SECONDS,
  compatibleAutoMixKeys,
  wrapBeat,
  type AutoMixBeat,
  type AutoMixMusic,
} from "./autoMixMusic";
import { readAutoMixBytes, readAutoMixWaveEdge } from "./autoMixWave";

const STANDARD_SECONDS = 4;
const SHORT_SECONDS = 1.5;
const MAX_BYTES = 16 * 1024 * 1024;
const WINDOW_SECONDS = 0.05;
const MAX_TRIM_SECONDS = 5;
const QUIET_POWER = 10 ** (-55 / 10);
const ACTIVE_POWER = 10 ** (-26 / 10);
const OVERLAP_WINDOWS = STANDARD_SECONDS / WINDOW_SECONDS;

export const AUTO_MIX_LOOKAHEAD = 30;
export const AUTO_MIX_MAX_DURATION = 6 * 60;

export type AutoMixSide = "head" | "tail";

export interface AutoMixEdge {
  readonly duration: number;
  readonly trim: number;
  /** 每个窗口内最响声道的均方功率，按播放顺序排列。 */
  readonly power: readonly number[];
  readonly music?: AutoMixMusic;
}

interface AutoMixSync {
  readonly outgoing: AutoMixBeat;
  readonly incoming: AutoMixBeat;
  readonly rate: number;
}

export interface AutoMixTransition {
  readonly tail: number;
  readonly seconds: number;
  readonly style?: "beatCut" | "bassSwap" | "tailRide";
  readonly start?: number;
  readonly sync?: AutoMixSync;
}

export const MPV_AUTO_MIX_PLAN: AutoMixTransition = { tail: 0, seconds: 4 };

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
  return isAutoMixStartWindow(remaining, plan.seconds);
}

export function autoMixPhaseError(remaining: number, incomingTime: number, sync: AutoMixSync) {
  const outgoing = sync.outgoing;
  return wrapBeat(
    -remaining - outgoing.phase - (incomingTime - sync.incoming.phase) / sync.rate,
    outgoing.period,
  );
}

function planSync(tail: AutoMixEdge, head: AutoMixEdge): AutoMixSync | undefined {
  const outgoing = tail.music?.beat;
  const incoming = head.music?.beat;
  if (!outgoing || !incoming) return;
  const rate = incoming.period / outgoing.period;
  if (Math.abs(rate - 1) > 0.05) return;
  return { outgoing, incoming, rate };
}

function meanPower(power: readonly number[], start: number, end: number): number {
  return power.slice(start, end).reduce((sum, value) => sum + value, 0) / (end - start);
}

export function planAutoMixTransition(
  tail: AutoMixEdge | undefined,
  head: AutoMixEdge,
): AutoMixTransition {
  const incoming = head.power;
  if (!tail || tail.power.length !== OVERLAP_WINDOWS || incoming.length !== OVERLAP_WINDOWS)
    return { tail: tail?.trim ?? 0, seconds: STANDARD_SECONDS };

  const simultaneous = incoming.map(
    (power, index) => power >= ACTIVE_POWER && tail.power[index] >= ACTIVE_POWER,
  );
  const activeWindows = simultaneous.filter(Boolean).length;
  const strongEntrance = simultaneous.slice(0, 8).filter(Boolean).length >= 6;
  const crowded = activeWindows >= OVERLAP_WINDOWS * (strongEntrance ? 0.45 : 0.6);

  const fromKey = tail.music?.key;
  const toKey = head.music?.key;
  const clashes = fromKey && toKey && !compatibleAutoMixKeys(fromKey, toKey);
  const sync = planSync(tail, head);
  if (sync && strongEntrance && (crowded || clashes)) {
    const earliest = 0.16;
    const start = earliest + autoMixPhaseError(earliest, 0, sync);
    const lead = start >= earliest ? start : start + sync.outgoing.period;
    if (lead <= 0.52)
      return { tail: tail.trim, seconds: 0.04, style: "beatCut", start: lead, sync };
  }
  if (clashes || crowded) return { tail: tail.trim, seconds: SHORT_SECONDS };

  const outgoingStart = meanPower(tail.power, 0, 20);
  const outgoingEnd = meanPower(tail.power, 60, 80);
  const incomingStart = meanPower(incoming, 0, 20);
  const incomingLater = meanPower(incoming, 20, 80);
  if (outgoingEnd < outgoingStart * 0.25 && incomingStart < incomingLater * 0.5) {
    return { tail: tail.trim, seconds: 5, style: "tailRide" };
  }

  if (sync) {
    const start = STANDARD_SECONDS + autoMixPhaseError(STANDARD_SECONDS, 0, sync);
    return { tail: tail.trim, seconds: STANDARD_SECONDS, style: "bassSwap", start, sync };
  }
  return { tail: tail.trim, seconds: STANDARD_SECONDS };
}

type EdgeAudio = Pick<AudioBuffer, "length" | "sampleRate" | "numberOfChannels" | "getChannelData">;

export function measureAutoMixEdge(
  buffer: EdgeAudio,
  side: AutoMixSide,
  duration: number,
): AutoMixEdge | undefined {
  if (duration <= STANDARD_SECONDS * 2 || duration > AUTO_MIX_MAX_DURATION) return;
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
  const response = await fetch(url, { signal, credentials: "same-origin" });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return;
  }
  const fileSize = Number(response.headers.get("content-length"));
  if (fileSize > MAX_BYTES) {
    await response.body?.cancel().catch(() => {});
    const clip = await readAutoMixWaveEdge(
      url,
      fileSize,
      signal,
      side,
      MAX_TRIM_SECONDS + AUTO_MIX_MUSIC_SECONDS,
      AUTO_MIX_MAX_DURATION,
    );
    if (!clip) return;
    const buffer = await decodeEdgeAudio(clip.bytes);
    signal.throwIfAborted();
    return profileAutoMixEdge(buffer, side, clip.duration, signal);
  }
  const data = await readAutoMixBytes(response, MAX_BYTES);
  if (!data) return;
  signal.throwIfAborted();
  const buffer = await decodeEdgeAudio(data.buffer);
  signal.throwIfAborted();
  return profileAutoMixEdge(buffer, side, buffer.duration, signal);
}

async function profileAutoMixEdge(
  buffer: AudioBuffer,
  side: AutoMixSide,
  duration: number,
  signal: AbortSignal,
): Promise<AutoMixEdge | undefined> {
  const edge = measureAutoMixEdge(buffer, side, duration);
  if (!edge || typeof Worker === "undefined") return edge;
  const { sampleRate, length } = buffer;
  const trim = Math.round(edge.trim * sampleRate);
  const cue = side === "head" ? trim : length - trim;
  const span = AUTO_MIX_MUSIC_SECONDS * sampleRate;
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

function decodeEdgeAudio(data: ArrayBuffer) {
  // 低采样率只用于测量，实际播放仍使用原音源。
  return new OfflineAudioContext(1, 1, 12_000).decodeAudioData(data);
}
