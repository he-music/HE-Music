import { describe, expect, it } from "vitest";
import { LookAheadLimiter } from "./peakLimiter";

const rate = 48000;
const ceiling = 10 ** (-1 / 20);

function run(limiter: LookAheadLimiter, left: Float32Array, right: Float32Array) {
  const output = [new Float32Array(left.length), new Float32Array(right.length)];
  for (let i = 0; i < left.length; i += 128) {
    limiter.process(
      [left.subarray(i, i + 128), right.subarray(i, i + 128)],
      output.map((channel) => channel.subarray(i, i + 128)),
    );
  }
  return output;
}

describe("LookAheadLimiter", () => {
  it.each([44100, 48000, 96000])("leaves stereo below the ceiling unchanged at %d Hz", (rate) => {
    const limiter = new LookAheadLimiter(rate);
    const signal = Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i) * 0.7);
    const [left, right] = run(limiter, signal, signal);
    expect(left.subarray(0, limiter.latencyFrames).every((value) => value === 0)).toBe(true);
    expect(left.subarray(limiter.latencyFrames)).toEqual(
      signal.subarray(0, -limiter.latencyFrames),
    );
    expect(left).toEqual(right);
    expect(limiter.takeStats()).toMatchObject({ peakReductionDb: 0, fractionOver3Db: 0 });
  });

  it("attacks before an isolated extreme peak and applies identical gain to both channels", () => {
    const limiter = new LookAheadLimiter(rate);
    const left = new Float32Array(3000).fill(0.2);
    const right = new Float32Array(left.length).fill(0.1);
    const peakIndex = 1000;
    left[peakIndex] = 8;
    const [a, b] = run(limiter, left, right);
    const renderedPeak = peakIndex + limiter.latencyFrames;
    expect(a[renderedPeak]).toBeCloseTo(ceiling, 6);
    expect(a[peakIndex + 20]).toBeLessThan(a[peakIndex - 1]);
    expect(a[peakIndex + 20]).toBeGreaterThan(a[peakIndex + 100]);
    expect(a[renderedPeak + 1]).toBeCloseTo(b[renderedPeak + 1] * 2, 6);
    expect(a[renderedPeak + 1200]).toBeGreaterThan(a[renderedPeak + 500]);
    expect(Math.max(...a, ...b)).toBeLessThanOrEqual(ceiling + 1e-7);
  });

  it("reports sustained reduction separately and resets audio, envelope and stats", () => {
    const limiter = new LookAheadLimiter(rate);
    const hot = new Float32Array(rate).fill(2);
    const silent = new Float32Array(rate);
    run(limiter, hot, silent);
    expect(limiter.takeStats()).toEqual({
      activeFrames: rate - limiter.latencyFrames,
      fractionOver3Db: 1,
      peakReductionDb: expect.closeTo(7.0206, 4),
    });
    limiter.reset();
    const quiet = new Float32Array(1024).fill(0.25);
    const [left] = run(limiter, quiet, quiet);
    expect(left[limiter.latencyFrames - 1]).toBe(0);
    expect(left[limiter.latencyFrames]).toBe(0.25);
    expect(limiter.takeStats().peakReductionDb).toBe(0);
  });
});
