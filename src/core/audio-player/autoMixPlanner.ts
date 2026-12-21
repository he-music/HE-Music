import {
  AUTO_MIX_PHASE_TOLERANCE,
  autoMixPhaseError,
  getAutoMixStart,
  isPlannedAutoMixStart,
  OVERLAP_WINDOWS,
  type AutoMixSync,
  type AutoMixEdge,
  type AutoMixTransition,
} from "./autoMix";
import { compatibleAutoMixKeys, type AutoMixKey } from "./autoMixMusic";
import type { MixTrackProfile } from "./autoMixTrack";

export const MAX_OVERLAP = 25;
export const MIN_OVERLAP = 0.8;
export const DEFAULT_OVERLAP = 5;

interface MixEvidence {
  duration: number;
  rate: number;
  tail?: AutoMixEdge;
  head?: AutoMixEdge;
  lastVocal?: number;
  firstVocal?: number;
  outgoingProfile?: MixTrackProfile;
  incomingProfile?: MixTrackProfile;
  canBeatCut: boolean;
}

function keyScale(a?: AutoMixKey, b?: AutoMixKey) {
  if (!a || !b || compatibleAutoMixKeys(a, b)) return 1;
  const distance = Math.abs(a.tonic - b.tonic);
  if (a.minor === b.minor ? distance === 2 || distance === 10 : distance === 0) return 0.85;
  return [1, 6, 11].includes(distance) ? 0.4 : 0.7;
}

function tempo(tail?: AutoMixEdge, head?: AutoMixEdge): { scale: number; sync?: AutoMixSync } {
  const outgoing = tail?.music?.beat;
  const incoming = head?.music?.beat;
  if (!outgoing || !incoming) return { scale: 1 };
  // 半速、倍速记谱归到同一拍速，再求进场播放器的速率。
  const raw = outgoing.period / incoming.period;
  const ratio = raw / 2 ** Math.round(Math.log2(raw));
  const delta = Math.abs(ratio - 1);
  if (delta > 0.12) return { scale: delta <= 0.25 ? 0.6 : 0.5 };
  return {
    scale: delta < 0.015 ? 1.3 : delta <= 0.0594 ? 1.2 : 1.1,
    sync: { outgoing, incoming, rate: 1 / ratio },
  };
}

function mean(samples: readonly number[]) {
  return samples.reduce((sum, value) => sum + value, 0) / samples.length;
}

function dynamics(tail?: AutoMixEdge, head?: AutoMixEdge) {
  const a = tail?.power;
  const b = head?.power;
  if (a?.length !== OVERLAP_WINDOWS || b?.length !== OVERLAP_WINDOWS)
    return { hot: false, weak: false, ride: false, scale: 1 };
  const hot = b.slice(0, 8).filter((value) => value >= 10 ** (-26 / 10)).length >= 6;
  const weak = !hot && mean(b.slice(0, 20)) < mean(b.slice(-20)) * 0.25;
  const ride = weak && mean(a.slice(-20)) < mean(a.slice(0, 20)) * 0.25;
  const from = mean(a),
    to = mean(b);
  const step = from && to ? Math.min(12, Math.abs(10 * Math.log10(from / to))) : 0;
  return { hot, weak, ride, scale: 1 + (step / 12) * 0.4 };
}

// Folia 按 16 拍乐句、4 拍小节、单拍逐级取整，空间不足时退到更小单位。
function musicalSpan(wanted: number, ceiling: number, period?: number) {
  const span = Math.min(wanted, ceiling);
  if (!period) return span;
  const unitFor = (count: number) => (count >= 16 ? 16 : count >= 4 ? 4 : 1);
  const unit = unitFor(span / period);
  let count = Math.max(1, Math.round(span / period / unit) * unit);
  while (count * period > ceiling && count > 1) {
    const step = unitFor(count);
    count -= unitFor(count - step);
  }
  return Math.min(count * period, ceiling);
}

// start、tail 和拍点使用曲目时间，seconds 是实际播放时间。
export function planMix({
  duration,
  rate,
  tail,
  head,
  lastVocal,
  firstVocal,
  outgoingProfile,
  incomingProfile,
  canBeatCut,
}: MixEvidence): AutoMixTransition {
  const trim = tail?.trim ?? 0;
  const end = duration - trim;
  const outro = lastVocal === undefined ? 0 : end - lastVocal;
  const localPeriod = tail?.music?.beat?.period;
  const period = localPeriod ?? outgoingProfile?.period ?? undefined;
  const { sync, scale } = tempo(tail, head);
  const { hot, weak, ride, scale: level } = dynamics(tail, head);
  if (canBeatCut && sync && hot && head && head.trim >= sync.outgoing.period) {
    const earliest = 0.15 * rate;
    const cut = { ...sync, rate: 1 };
    let start = earliest + autoMixPhaseError(earliest, 0, cut);
    if (start < earliest) start += sync.outgoing.period;
    // 快切会迅速静音旧曲，即使新曲有前奏也要等旧曲尾句结束。
    if (start <= end / 4 && (lastVocal === undefined || start <= outro)) {
      return { tail: trim, seconds: 0.04, style: "beatCut", start, sync: cut };
    }
  }

  // 同时为变速进场和失锁后恢复原速留足空间。
  const entryRate = Math.max(1, sync?.rate ?? 1);
  const trimHead = head?.trim ?? 0;
  const target =
    (period ? period * (localPeriod ? 32 : 16) : DEFAULT_OVERLAP * rate) *
    Math.max(
      0.25,
      keyScale(tail?.music?.key, head?.music?.key) *
        scale *
        level *
        (hot && localPeriod ? 0.6 : ride ? 1.4 : 1),
    );
  // 任一侧完整覆盖过渡即可。缺少一侧歌词时不能断定人声冲突。
  const intro = ((firstVocal ?? 0) - trimHead) / entryRate;
  // 段落变化不等于人声边界。只有缺少歌词证据时才用它保守收短过渡。
  const room =
    firstVocal === undefined && lastVocal === undefined
      ? Math.min(
          (outgoingProfile?.outro ?? Infinity) - trim,
          ((incomingProfile?.intro ?? Infinity) - trimHead) / entryRate,
        )
      : Math.max(outro, intro);
  const conflict = lastVocal !== undefined && firstVocal !== undefined && room < MIN_OVERLAP * rate;
  const ceiling = Math.min(
    MAX_OVERLAP * rate,
    end / 4,
    room >= MIN_OVERLAP * rate ? room : Infinity,
    head ? (head.duration - trimHead) / entryRate : Infinity,
  );
  if (conflict) {
    const seconds = Math.min(MIN_OVERLAP, ceiling / rate);
    return { tail: trim, seconds, start: seconds * rate };
  }
  // 全曲周期没有入场相位，只用于选择乐句长度，不参与同步和变速。
  const span = musicalSpan(
    period && !localPeriod ? Math.min(target, period * 16) : target,
    ceiling,
    period,
  );
  if (sync) {
    const alignedStart = (offset: number) => {
      const start = span + autoMixPhaseError(span, offset, sync);
      return start > ceiling ? start - sync.outgoing.period : start;
    };
    let cue: number | undefined;
    let start: number | undefined;
    // 只移动明显偏拍的弱起，不为入点微调缩短原本可用的伴奏窗口。
    if (head && weak) {
      const { phase, period } = sync.incoming;
      const offset = phase < 0 ? phase + period : phase;
      if (Math.min(offset, period - offset) > AUTO_MIX_PHASE_TOLERANCE) {
        const adjusted = alignedStart(offset);
        const requiredEnd = trimHead + offset + adjusted * entryRate;
        if (
          adjusted >= MIN_OVERLAP * rate &&
          requiredEnd <= Math.min(head.duration, firstVocal ?? Infinity)
        ) {
          cue = trimHead + offset;
          start = adjusted;
        }
      }
    }
    start ??= alignedStart(0);
    if (start >= MIN_OVERLAP * rate)
      return {
        tail: trim,
        cue,
        start,
        seconds: start / rate,
        style: ride ? "tailRide" : "bassSwap",
        sync,
      };
  }
  return {
    tail: trim,
    start: span,
    seconds: span / rate,
    style: ride ? "tailRide" : tail || head ? "bassSwap" : undefined,
  };
}

export function dueMix(
  plan: AutoMixTransition,
  remaining: number,
  rate: number,
): AutoMixTransition | undefined {
  const left = remaining - plan.tail;
  const delta = (left - getAutoMixStart(plan)) / rate;
  if (delta > (plan.sync ? 0.015 : 0.05)) return;
  if (plan.style === "beatCut") return isPlannedAutoMixStart(left, plan) ? plan : undefined;
  const seconds = Math.min(plan.seconds, left / rate);
  if (seconds < MIN_OVERLAP && !(plan.seconds === MIN_OVERLAP && delta >= -0.05)) return;
  if (plan.sync ? isPlannedAutoMixStart(left, plan) : delta >= -0.15) return plan;
  return { tail: plan.tail, cue: plan.cue, seconds, start: left };
}
