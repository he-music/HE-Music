/** 只保存稳定周期和两端结构变化的距离，单位均为秒。没有足够证据时保留空值。 */
export interface MixTrackProfile {
  readonly period: number | null;
  readonly intro: number | null;
  readonly outro: number | null;
}

const FPS = 50;
const FRAME = 12000 / FPS;
const BANDS = 3;

export const TRACK_ENERGY_MAX_SECONDS = 30 * 60;

export interface TrackEnergy {
  readonly durationMs: number;
  readonly power: readonly number[];
}

/** 将分析 Worker 已有的三段功率包络压缩为等时间窗，不保存音频采样。 */
export function buildTrackEnergy(features: Float32Array, duration: number): TrackEnergy {
  const frames = Math.floor(features.length / BANDS);
  const bins = Math.min(256, Math.ceil(frames / 10));
  const power = Array.from({ length: bins }, (_, i) => {
    const start = Math.floor((i * frames) / bins);
    const end = Math.floor(((i + 1) * frames) / bins);
    let sum = 0;
    for (let frame = start; frame < end; frame++) {
      const index = frame * BANDS;
      sum += features[index] + features[index + 1] + features[index + 2];
    }
    return sum / (end - start);
  });
  return { durationMs: duration * 1000, power };
}

// 12 kHz 单声道。每帧按 4、24 个采样做两级均值分解，均值与残差的功率之和
// 等于原始功率。只保留三个尺度的包络，不把整曲 PCM 或频谱留在内存里。
export function measureTrackChunk(samples: Float32Array): Float32Array {
  const frames = Math.floor(samples.length / FRAME);
  const features = new Float32Array(frames * BANDS);
  for (let frame = 0; frame < frames; frame++) {
    let power = 0,
      fast = 0,
      slow = 0;
    const end = (frame + 1) * FRAME;
    for (let p = frame * FRAME; p < end; p += 24) {
      let total = 0;
      for (let j = p; j < p + 24; j += 4) {
        const a = samples[j],
          b = samples[j + 1],
          c = samples[j + 2],
          d = samples[j + 3];
        const sum = a + b + c + d;
        power += a * a + b * b + c * c + d * d;
        fast += (sum * sum) / 4;
        total += sum;
      }
      slow += (total * total) / 24;
    }
    const index = frame * BANDS;
    features[index] = slow / FRAME;
    features[index + 1] = Math.max(0, fast - slow) / FRAME;
    features[index + 2] = Math.max(0, power - fast) / FRAME;
  }
  return features;
}

function correlation(pulse: readonly number[], lag: number) {
  let sum = 0;
  for (let i = lag; i < pulse.length; i++) sum += pulse[i] * pulse[i - lag];
  return sum;
}

export function pulsePeriod(pulse: readonly number[], step: number): number | undefined {
  const energy = pulse.reduce((sum, value) => sum + value * value, 0);
  const first = Math.round(60 / (175 * step));
  const last = Math.round(60 / (75 * step));
  function peakLag(min: number, max: number) {
    const scores = new Float64Array(max - min + 3);
    for (let lag = min - 1; lag <= max + 1; lag++) {
      scores[lag - min + 1] = correlation(pulse, lag);
    }
    let peak = 1;
    for (let i = 2; i < scores.length - 1; i++) {
      if (scores[i] > scores[peak]) peak = i;
    }
    const left = scores[peak - 1],
      center = scores[peak],
      right = scores[peak + 1];
    if (center < 0.35 * energy || center <= left || center <= right) return;
    return min + peak - 1 + (right - left) / (2 * (2 * center - left - right));
  }
  const beat = peakLag(first, last);
  if (beat === undefined) return;
  // 用四拍间隔细化单拍估计，减小 20 ms 帧间距导致的累积漂移。
  const bar = Math.round(beat * 4);
  const period = ((peakLag(bar - 2, bar + 2) ?? beat * 4) * step) / 4;
  if (period < 60 / 175 || period > 60 / 75 || pulse.length * step < 8 * period) return;
  return period;
}

// 主体节拍只规划乐句长度，不推断相位。综合一、二、四拍处的重复强度，
// 避免单个反拍峰把 126 BPM 误判为 84 BPM。
function sectionPeriod(section: Float32Array) {
  const mean = section.reduce((a, b) => a + b, 0) / section.length;
  const pulse = Array.from(section, (v) => Math.max(0, v - mean));
  const energy = correlation(pulse, 0);
  if (!energy) return;
  const first = Math.ceil((4 * FPS * 60) / 175);
  const last = Math.floor((4 * FPS * 60) / 75);
  const scores = new Float64Array(last + 1);
  for (let lag = Math.floor(first / 4); lag <= last; lag++) {
    scores[lag] = correlation(pulse, lag) / (pulse.length - lag);
  }
  const at = (lag: number) => {
    const i = Math.floor(lag);
    return scores[i] + (lag - i) * (scores[i + 1] - scores[i]);
  };
  let best = 0,
    total = 0,
    bar = 0;
  for (let i = first; i <= last; i++) {
    const strength = at(i / 4) + 0.7 * at(i / 2) + 0.5 * scores[i];
    total += strength;
    if (strength > best) {
      best = strength;
      bar = i;
    }
  }
  if (best <= (1.35 * total) / (last - first + 1) || best * pulse.length < 0.35 * energy) return;
  // 少数孤立重击也会产生很高的自相关，要求至少约三分之一的拍子有起音。
  const sum = pulse.reduce((a, b) => a + b, 0);
  if ((sum * sum) / energy < (4 * pulse.length) / (3 * bar)) return;
  return bar / (4 * FPS);
}

// 约 20 秒一票。不能只在一小段有拍子，或把明显变速的两段平均成一个假速度。
function stablePeriod(onsets: Float32Array) {
  const count = Math.floor(onsets.length / (20 * FPS));
  if (count < 2) return null;
  const votes: number[] = [];
  for (let i = 0; i < count; i++) {
    const segment = onsets.subarray(
      Math.floor((i * onsets.length) / count),
      Math.floor(((i + 1) * onsets.length) / count),
    );
    const period = sectionPeriod(segment);
    if (period !== undefined) votes.push(period);
  }
  if (votes.length <= count / 2) return null;
  votes.sort((a, b) => a - b);
  const median = votes[Math.floor(votes.length / 2)];
  const agree = votes.filter((v) => Math.abs(v - median) <= median * 0.02).length;
  return agree > count / 2 && agree >= votes.length * 0.75 ? median : null;
}

export function buildTrackProfile(features: Float32Array): MixTrackProfile {
  const frames = features.length / BANDS;
  const onsets = new Float32Array(frames);
  const seconds = Math.floor(frames / FPS);
  const levels = new Float64Array(seconds * BANDS);
  for (let frame = 0; frame < frames; frame++) {
    const second = Math.floor(frame / FPS);
    for (let band = 0; band < BANDS; band++) {
      const index = frame * BANDS + band;
      const power = features[index];
      if (second < seconds) levels[second * BANDS + band] += power;
      if (frame > 0)
        onsets[frame] += Math.max(0, Math.sqrt(power) - Math.sqrt(features[index - BANDS]));
    }
    // 非整周期的持续音在固定帧切分后也有小幅能量波动。
    const index = frame * BANDS;
    const power = features[index] + features[index + 1] + features[index + 2];
    if (onsets[frame] < Math.sqrt(power) * 0.1) onsets[frame] = 0;
  }
  const energy = (s: number) => levels[s * BANDS] + levels[s * BANDS + 1] + levels[s * BANDS + 2];
  let peak = 0;
  for (let s = 0; s < seconds; s++) peak = Math.max(peak, energy(s));
  // 三个连续的秒窗都出现至少 6 dB 的响度差或显著的能量重分布。
  // 结构变化只限制过渡时长，不当作人声时间戳或起播点。
  function changed(before: number, after: number) {
    const a = energy(before),
      b = energy(after);
    if (Math.min(a, b) <= peak * 1e-4) return false;
    if (Math.max(a, b) >= 4 * Math.min(a, b)) return true;
    let distance = 0;
    for (let band = 0; band < BANDS; band++) {
      distance += Math.abs(levels[before * BANDS + band] / a - levels[after * BANDS + band] / b);
    }
    return distance >= 0.7;
  }
  function boundary(tail: boolean) {
    for (let s = 3; s <= Math.min(30, seconds - 3); s++) {
      const edge = tail ? seconds - s : s;
      if (
        changed(edge - 1, edge) &&
        !changed(edge - 2, edge - 1) &&
        !changed(edge, edge + 1) &&
        changed(edge - 2, edge + 1) &&
        changed(edge - 3, edge + 2)
      )
        return s;
    }
    return null;
  }
  return { period: stablePeriod(onsets), intro: boundary(false), outro: boundary(true) };
}
