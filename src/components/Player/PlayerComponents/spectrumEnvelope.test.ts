import { describe, expect, it } from "vitest";
import { followSpectrumLevel } from "./spectrumEnvelope";

describe("频谱的起落包络", () => {
  it("一个时间常数内快速起势、缓慢回落", () => {
    const peak = followSpectrumLevel(0, 1, 30);
    expect(peak).toBeCloseTo(0.6321, 4);
    expect(followSpectrumLevel(peak, 0, 30) / peak).toBeCloseTo(0.8465, 4);
    expect(followSpectrumLevel(peak, 0, 180) / peak).toBeCloseTo(0.3679, 4);
  });

  it("目标不变时，相同时长的结果不受帧间隔影响", () => {
    const singleFrame = followSpectrumLevel(1, 0.25, 90);
    const threeFrames = [20, 33, 37].reduce(
      (level, delta) => followSpectrumLevel(level, 0.25, delta),
      1,
    );
    expect(threeFrames).toBeCloseTo(singleFrame, 10);
  });
});
