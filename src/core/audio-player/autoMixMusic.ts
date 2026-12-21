export const AUTO_MIX_MUSIC_SECONDS = 16;

export interface AutoMixBeat {
  readonly period: number;
  /** 拍点相对片头接入点或片尾接出点，以秒计。 */
  readonly phase: number;
}

export interface AutoMixKey {
  readonly tonic: number;
  readonly minor: boolean;
}

export interface AutoMixMusic {
  readonly beat?: AutoMixBeat;
  readonly key?: AutoMixKey;
}

const FFT_SIZE = 2048;
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const TEMPLATES = [MAJOR, MINOR].map((values) => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const centered = values.map((value) => value - mean);
  const norm = Math.hypot(...centered);
  return centered.map((value) => value / norm);
});

export function wrapBeat(time: number, period: number): number {
  return time - Math.round(time / period) * period;
}

// 反拍会抵消起音的相位投票，但整段节奏仍然重复。周期只能用来提出候选，
// 前后半段都指向同一拍位时，才允许播放器据此变速。
function correlatedBeat(
  flux: readonly number[],
  step: number,
  offset: number,
): AutoMixBeat | undefined {
  const mean = flux.reduce((sum, value) => sum + value, 0) / flux.length;
  const pulse = flux.map((value) => Math.max(0, value - mean));
  const energy = pulse.reduce((sum, value) => sum + value * value, 0);
  const first = Math.round(60 / (175 * step));
  const last = Math.round(60 / (75 * step));
  function peakLag(min: number, max: number) {
    const scores = new Float64Array(max - min + 3);
    for (let lag = min - 1; lag <= max + 1; lag++) {
      let score = 0;
      for (let i = lag; i < pulse.length; i++) score += pulse[i] * pulse[i - lag];
      scores[lag - min + 1] = score;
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
  function phase(from: number, to: number) {
    let x = 0,
      y = 0,
      weight = 0;
    for (let i = from; i < to; i++) {
      const angle = (2 * Math.PI * i * step) / period;
      x += Math.cos(angle) * pulse[i];
      y += Math.sin(angle) * pulse[i];
      weight += pulse[i];
    }
    if (Math.hypot(x, y) <= 0.2 * weight) return;
    return (Math.atan2(y, x) * period) / (2 * Math.PI);
  }
  const middle = Math.floor(pulse.length / 2);
  const a = phase(0, middle),
    b = phase(middle, pulse.length);
  if (a === undefined || b === undefined) return;
  const drift = wrapBeat(b - a, period);
  if (Math.abs(drift) > 0.055) return;
  // 两小段鼓点也能给出高相关性，不能据此把中间的长停顿当成稳定拍子。
  const anchor = a + drift / 2;
  const occupied = new Set<number>();
  for (let i = 0; i < pulse.length; i++) {
    const time = i * step - anchor;
    if (pulse[i] > 0 && Math.abs(wrapBeat(time, period)) < 0.055)
      occupied.add(Math.round(time / period));
  }
  if (occupied.size * period < 0.65 * pulse.length * step) return;
  return { period, phase: wrapBeat(offset + anchor, period) };
}

function estimateBeat(
  flux: readonly number[],
  step: number,
  offset: number,
): AutoMixBeat | undefined {
  const peak = Math.max(...flux);
  if (peak < 0.01) return;
  const onsets = flux.flatMap((value, index) =>
    index > 1 && value >= peak * 0.18 && value > flux[index - 1] && value >= flux[index + 1]
      ? [{ time: index * step, weight: value }]
      : [],
  );
  if (onsets.length < 8) return;
  const activeSpan = onsets[onsets.length - 1].time - onsets[0].time;
  // 通过候选周期的相位集中程度找稳定节拍，同时要求相邻拍子真正有起音。
  const weight = onsets.reduce((sum, onset) => sum + onset.weight, 0);
  let best: { period: number; phase: number; score: number } | undefined;
  for (let bpm = 75; bpm <= 175; bpm += 0.25) {
    const period = 60 / bpm;
    let real = 0;
    let imag = 0;
    for (const onset of onsets) {
      const angle = (2 * Math.PI * onset.time) / period;
      real += Math.cos(angle) * onset.weight;
      imag += Math.sin(angle) * onset.weight;
    }
    const concentration = Math.hypot(real, imag) / weight;
    if (concentration < 0.62) continue;
    const phase = (Math.atan2(imag, real) * period) / (2 * Math.PI);
    const occupied = new Set(
      onsets
        .filter(({ time }) => Math.abs(wrapBeat(time - phase, period)) < 0.055)
        .map(({ time }) => Math.round((time - phase) / period)),
    );
    const coverage = occupied.size / Math.floor(activeSpan / period + 1);
    if (coverage < 0.65) continue;
    const score = concentration * Math.min(1, coverage);
    if (!best || score > best.score) best = { period, phase, score };
  }
  if (!best) return correlatedBeat(flux, step, offset);
  return { period: best.period, phase: wrapBeat(best.phase + offset, best.period) };
}

function estimateKey(chroma: readonly number[]): AutoMixKey | undefined {
  const energy = chroma.reduce((sum, value) => sum + value, 0);
  if (energy === 0 || chroma.filter((value) => value > energy * 0.1).length < 3) return;
  const norm = Math.hypot(...chroma.map((value) => value - energy / 12));
  if (!norm) return;
  const scores = TEMPLATES.flatMap((template, mode) =>
    chroma.map((_, tonic) => ({
      tonic,
      minor: mode === 1,
      score: template.reduce((sum, value, i) => sum + value * chroma[(i + tonic) % 12], 0) / norm,
    })),
  ).sort((a, b) => b.score - a.score);
  const [best, second] = scores;
  if (best.score < 0.65 || best.score - second.score < 0.08) return;
  return { tonic: best.tonic, minor: best.minor };
}

export function compatibleAutoMixKeys(a: AutoMixKey, b: AutoMixKey): boolean {
  const interval = (b.tonic - a.tonic + 12) % 12;
  return a.minor === b.minor ? [0, 5, 7].includes(interval) : interval === (a.minor ? 3 : 9);
}

/** 从实际会接触的片头或片尾提取证据，置信度不足时省略对应特征。 */
export function measureAutoMixMusic(
  samples: Float32Array,
  sampleRate: number,
  offset: number,
  side: "head" | "tail",
): AutoMixMusic {
  const hop = Math.round(sampleRate * 0.02);
  if (!hop || samples.length < FFT_SIZE) return {};
  const window = Float64Array.from(
    { length: FFT_SIZE },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)),
  );
  const order = new Uint16Array(FFT_SIZE);
  for (let i = 1; i < FFT_SIZE; i++) order[i] = (order[i >> 1] >> 1) | ((i & 1) * (FFT_SIZE >> 1));
  const cos = Float64Array.from({ length: FFT_SIZE / 2 }, (_, i) =>
    Math.cos((-2 * Math.PI * i) / FFT_SIZE),
  );
  const sin = Float64Array.from({ length: FFT_SIZE / 2 }, (_, i) =>
    Math.sin((-2 * Math.PI * i) / FFT_SIZE),
  );
  const real = new Float64Array(FFT_SIZE);
  const imag = new Float64Array(FFT_SIZE);
  const binHz = sampleRate / FFT_SIZE;
  const magnitude = new Float64Array(Math.min(FFT_SIZE / 2, Math.ceil(4200 / binHz)));
  const previous = new Float64Array(magnitude.length);
  const chroma = Array<number>(12).fill(0);
  const flux: number[] = [];
  for (let from = 0; from + FFT_SIZE <= samples.length; from += hop) {
    for (let i = 0; i < FFT_SIZE; i++) real[order[i]] = samples[from + i] * window[i];
    imag.fill(0);
    for (let size = 2; size <= FFT_SIZE; size *= 2) {
      const half = size / 2;
      for (let first = 0; first < FFT_SIZE; first += size) {
        for (let i = 0; i < half; i++) {
          const even = first + i;
          const odd = even + half;
          const phase = i * (FFT_SIZE / size);
          const r = real[odd] * cos[phase] - imag[odd] * sin[phase];
          const q = real[odd] * sin[phase] + imag[odd] * cos[phase];
          real[odd] = real[even] - r;
          imag[odd] = imag[even] - q;
          real[even] += r;
          imag[even] += q;
        }
      }
    }
    let rise = 0;
    for (let k = 1; k < magnitude.length; k++) {
      magnitude[k] = Math.sqrt(real[k] ** 2 + imag[k] ** 2);
      const level = Math.log1p(magnitude[k]);
      if (level > previous[k]) rise += level - previous[k];
      previous[k] = level;
    }
    flux.push(rise / magnitude.length);
    const time = offset + (from + FFT_SIZE / 2) / sampleRate;
    if (side === "head" ? time > 6 : time < -6) continue;
    for (let k = Math.ceil(75 / binHz); k * binHz < 1500 && k + 1 < magnitude.length; k++) {
      const [left, center, right] = [magnitude[k - 1], magnitude[k], magnitude[k + 1]];
      if (center < 1 || center <= left || center <= right) continue;
      const fine = k + (0.5 * (left - right)) / (left - 2 * center + right);
      const midi = 69 + 12 * Math.log2((fine * binHz) / 440);
      const rounded = Math.round(midi);
      if (Math.abs(midi - rounded) < 0.32) chroma[rounded % 12] += center;
    }
  }
  // 屏蔽分析窗第一帧的边界起音。
  flux[0] = 0;
  const step = hop / sampleRate;
  const origin = offset + FFT_SIZE / (2 * sampleRate);
  const frames = Math.floor((AUTO_MIX_MUSIC_SECONDS * sampleRate - FFT_SIZE) / hop) + 1;
  const first = side === "head" ? 0 : Math.max(0, flux.length - frames);
  const near = flux.length > frames ? flux.slice(first, first + frames) : flux;
  // 接缝附近已有稳定节拍时，不让更远处的速度变化影响入场。
  const beat = estimateBeat(near, step, origin + first * step);
  return {
    beat: beat ?? (near !== flux ? correlatedBeat(flux, step, origin) : undefined),
    key: estimateKey(chroma),
  };
}
