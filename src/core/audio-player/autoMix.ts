import {
  AUTO_MIX_MUSIC_SECONDS,
  wrapBeat,
  type AutoMixBeat,
  type AutoMixMusic,
} from "./autoMixMusic";

import {
  isLocalMixSource,
  LOCAL_MUSIC_SECONDS,
  MAX_TRIM_SECONDS,
  measureAutoMixEdge,
  mixMusicWindow,
  type AutoMixEdge,
  type AutoMixSide,
} from "./autoMixEdge";
export {
  measureAutoMixEdge,
  OVERLAP_WINDOWS,
  type AutoMixEdge,
  type AutoMixSide,
} from "./autoMixEdge";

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

export async function analyzeAutoMixEdge(url: string, side: AutoMixSide, signal: AbortSignal) {
  const { decodeMixEdge } = await import("./autoMixDecode");
  signal.throwIfAborted();
  // 只对本地资源扩窗，不增加在线播放的 Range 流量。
  const span = isLocalMixSource(url) ? LOCAL_MUSIC_SECONDS : AUTO_MIX_MUSIC_SECONDS;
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
  const { samples, offset } = mixMusicWindow(buffer, edge, side, seconds);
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
      worker.postMessage([samples, buffer.sampleRate, offset, side], [samples.buffer]);
    } catch {
      finish();
    }
  }).finally(() => worker.terminate());
  signal.throwIfAborted();
  return music ? { ...edge, music } : edge;
}
