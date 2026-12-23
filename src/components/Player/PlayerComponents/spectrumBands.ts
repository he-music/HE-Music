const MIN_FREQUENCY = 60;
const MAX_FREQUENCY = 16_000;
const BARS_PER_SIDE = 32;

interface SpectrumBand {
  start: number;
  end: number;
}

export function createSpectrumBands(binCount: number, sampleRate: number): SpectrumBand[] {
  const nyquist = sampleRate / 2;
  const hzPerBin = nyquist / binCount;
  const maxFrequency = Math.min(MAX_FREQUENCY, nyquist);
  const limit = Math.min(binCount, Math.floor(maxFrequency / hzPerBin) + 1);
  const ratio = maxFrequency / MIN_FREQUENCY;
  const bands: SpectrumBand[] = [];
  let start = Math.ceil(MIN_FREQUENCY / hzPerBin);

  for (let i = 1; i <= BARS_PER_SIDE && start < limit; i++) {
    const boundary = MIN_FREQUENCY * ratio ** (i / BARS_PER_SIDE);
    const end = i === BARS_PER_SIDE ? limit : Math.min(limit, Math.ceil(boundary / hzPerBin));
    // 没有独立频点的区间不画柱，避免在低频重复绘制同一频点。
    if (end <= start) continue;
    bands.push({ start, end });
    start = end;
  }
  return bands;
}

export function getSpectrumBandPeak(data: Uint8Array, { start, end }: SpectrumBand): number {
  let peak = 0;
  for (let bin = start; bin < end; bin++) {
    peak = Math.max(peak, data[bin]);
  }
  return peak;
}
