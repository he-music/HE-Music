import { describe, expect, it } from "vitest";
import { measureAutoMixMusic, wrapBeat } from "./autoMixMusic";

const sampleRate = 12_000;
const phase = 0.17;

function beatSamples(second: (beat: number) => number) {
  const samples = new Float32Array(sampleRate * 14);
  for (let beat = 0; beat < 24; beat++) {
    const from = Math.round(second(beat) * sampleRate);
    for (let i = 0; i < sampleRate * 0.055; i++) {
      samples[from + i] += Math.exp(-i / 160) * Math.cos((2 * Math.PI * 160 * i) / sampleRate);
    }
  }
  return samples;
}

describe("AutoMix 音乐分析", () => {
  it("找出稳定拍点，报出相对片头和片尾接点的相位", () => {
    const samples = beatSamples((beat) => phase + beat * 0.48);
    for (const [side, offset] of [
      ["head", 0],
      ["tail", -13.36],
    ] as const) {
      const result = measureAutoMixMusic(samples, sampleRate, offset, side);
      expect(result.beat?.period).toBeCloseTo(0.48, 2);
      expect(Math.abs(wrapBeat((result.beat?.phase ?? NaN) - phase - offset, 0.48))).toBeLessThan(
        0.045,
      );
    }
  });

  it("节奏不稳或只有持续单音时不输出拍点", () => {
    const unsteady = beatSamples((beat) => 0.15 + beat * 0.34 + beat * beat * 0.009);
    expect(measureAutoMixMusic(unsteady, sampleRate, 0, "head").beat).toBeUndefined();
    const tone = Float32Array.from(
      { length: sampleRate * 4 },
      (_, i) => 0.2 * Math.sin((2 * Math.PI * 440 * i) / sampleRate),
    );
    expect(measureAutoMixMusic(tone, sampleRate, 0, "head")).toEqual({
      beat: undefined,
      key: undefined,
    });
  });

  it("调性取自靠近接缝的音频，而非整个节拍分析区间", () => {
    const major = [261.63, 329.63, 392];
    const minor = [293.66, 349.23, 440];
    const samples = Float32Array.from({ length: sampleRate * 16 }, (_, i) =>
      (i < sampleRate * 8 ? major : minor).reduce(
        (value, hz, note) =>
          value + (note === 0 ? 0.2 : 0.105) * Math.sin((2 * Math.PI * hz * i) / sampleRate),
        0,
      ),
    );
    expect(measureAutoMixMusic(samples, sampleRate, 0, "head").key).toEqual({
      tonic: 0,
      minor: false,
    });
    expect(measureAutoMixMusic(samples, sampleRate, -16, "tail").key).toEqual({
      tonic: 2,
      minor: true,
    });
  });
});
