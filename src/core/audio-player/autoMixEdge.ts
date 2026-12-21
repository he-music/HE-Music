import { mygoGatewayOrigin } from "../../platform/gateway";
import type { AutoMixMusic } from "./autoMixMusic";

export const LOCAL_MUSIC_SECONDS = 30;
const POWER_SAMPLE_SECONDS = 4;
const WINDOW_SECONDS = 0.05;
export const MAX_TRIM_SECONDS = 5;
const QUIET_POWER = 10 ** (-55 / 10);
export const OVERLAP_WINDOWS = POWER_SAMPLE_SECONDS / WINDOW_SECONDS;

export function isLocalMixSource(url: string): boolean {
  if (url.startsWith("blob:")) return true;
  const gateway = mygoGatewayOrigin();
  return !!gateway && url.startsWith(`${gateway}/__local/audio?`);
}

export type AutoMixSide = "head" | "tail";

export interface AutoMixEdge {
  readonly duration: number;
  readonly trim: number;
  /** 每个窗口内最响声道的均方功率，按播放顺序排列。 */
  readonly power: readonly number[];
  readonly music?: AutoMixMusic;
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

export function mixMusicWindow(
  buffer: EdgeAudio,
  edge: AutoMixEdge,
  side: AutoMixSide,
  seconds: number,
) {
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
  return { samples, offset: (from - cue) / sampleRate };
}
