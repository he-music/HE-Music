import { describe, expect, it } from "vitest";
import { createSpectrumBands, getSpectrumBandPeak } from "./spectrumBands";

describe("播放器频谱分组", () => {
  it.each([32_000, 44_100, 48_000, 64_000, 96_000])("%i Hz 的有效频点恰好分配一次", (rate) => {
    const binCount = 256;
    const bands = createSpectrumBands(binCount, rate);
    const covered = bands.flatMap(({ start, end }) =>
      Array.from({ length: end - start }, (_, index) => start + index),
    );
    const expected = Array.from({ length: binCount }, (_, bin) => bin).filter((bin) => {
      const hz = (bin * rate) / (binCount * 2);
      return hz >= 60 && hz <= 16_000;
    });

    expect(bands.length).toBeLessThanOrEqual(32);
    expect(bands.every(({ start, end }) => start < end)).toBe(true);
    expect(covered).toEqual(expected);
  });

  it("高频组更宽，并保留组内的峰值", () => {
    const bands = createSpectrumBands(256, 48_000);
    const first = bands[0];
    const last = bands[bands.length - 1];
    expect(last.end - last.start).toBeGreaterThan(first.end - first.start);

    const data = new Uint8Array(256);
    data[last.start + 1] = 100;
    data[last.end - 1] = 142;
    data[last.end] = 255;
    expect(getSpectrumBandPeak(data, last)).toBe(142);
  });
});
