import { describe, expect, it } from "vitest";
import { buildTrackProfile, measureTrackChunk } from "./autoMixTrack";
import { planMix } from "./autoMixPlanner";

const rate = 12_000;
function song(periodAt: (t: number) => number) {
  return Float32Array.from({ length: 60 * rate }, (_, i) => {
    const time = i / rate;
    const period = periodAt(time);
    const phase = period ? time % period : 0;
    return (period ? Math.exp(-phase * 35) : 0.03) * Math.sin(2 * Math.PI * 150 * time);
  });
}

describe("全曲节拍与编曲边界", () => {
  it("连续分块和单次提取一致，不为尾部不足一帧的样本补静音", () => {
    const pcm = song(() => 0.5).subarray(0, -13);
    const features = measureTrackChunk(pcm);
    const split = rate * 19;
    const a = measureTrackChunk(pcm.subarray(0, split));
    const b = measureTrackChunk(pcm.subarray(split));
    expect(features.length).toBe(3 * (60 * 50 - 1));
    expect(a).toEqual(features.subarray(0, a.length));
    expect(b).toEqual(features.subarray(a.length));
  });
  it("没有鼓点的首尾不掩盖中间稳定的主体拍速", () => {
    const pcm = song((time) => (time < 12 || time >= 48 ? 0 : 0.5));
    const result = buildTrackProfile(measureTrackChunk(pcm));
    expect(result.period).toBeCloseTo(0.5, 3);
    expect(result.intro).toBe(12);
    expect(result.outro).toBe(12);
  });
  it("不把变速曲、静音或单次鼓点当成稳定节拍", () => {
    const changing = song((t) => (t < 30 ? 0.4 : 0.6));
    expect(buildTrackProfile(measureTrackChunk(changing)).period).toBeNull();
    const pcm = new Float32Array(60 * rate);
    pcm[12 * rate] = 1;
    expect(buildTrackProfile(measureTrackChunk(pcm))).toEqual({
      period: null,
      intro: null,
      outro: null,
    });
  });
  it("短片段没有足够证据建立全曲网格", () => {
    expect(
      buildTrackProfile(measureTrackChunk(song(() => 0.5).subarray(0, 10 * rate))).period,
    ).toBeNull();
  });
  it("纯音的分帧波动、稀疏短鼓声与交替强弱不是持续的节拍或段落", () => {
    const tone = Float32Array.from({ length: rate * 60 }, (_, i) =>
      Math.sin((2 * Math.PI * 441 * i) / rate),
    );
    const sparse = song((t) => (t % 20 < 1 ? 0.5 : 0));
    const alternating = Float32Array.from(
      { length: rate * 60 },
      (_, i) => (Math.floor(i / rate) % 2 ? 0.1 : 1) * Math.sin((2 * Math.PI * 150 * i) / rate),
    );
    for (const pcm of [tone, sparse, alternating]) {
      expect(buildTrackProfile(measureTrackChunk(pcm))).toEqual({
        period: null,
        intro: null,
        outro: null,
      });
    }
  });
  it("局部拍点优先于全曲周期，入点仍以局部证据为准", () => {
    const edge = { duration: 180, trim: 0, power: [], music: { beat: { period: 0.5, phase: 0 } } };
    const plan = planMix({
      duration: 180,
      rate: 1,
      tail: edge,
      head: edge,
      canBeatCut: false,
      outgoingProfile: { period: 0.7, intro: null, outro: null },
    });
    expect(plan.seconds).toBe(24);
    expect(plan.sync?.rate).toBe(1);
  });
  it("全曲节拍只用于时长，不能据此变速、移入点或发起快切", () => {
    const profile = { period: 0.5, intro: null, outro: null };
    const args = {
      duration: 180,
      rate: 1,
      canBeatCut: true,
      outgoingProfile: profile,
      incomingProfile: profile,
    };
    const plan = planMix(args);
    expect(plan.seconds).toBe(8);
    expect(plan.sync).toBeUndefined();
    expect(plan.cue).toBeUndefined();
    expect(plan.style).not.toBe("beatCut");
    expect(planMix({ ...args, incomingProfile: { ...profile, intro: 4 } }).seconds).toBe(4);
    expect(
      planMix({ ...args, outgoingProfile: { ...profile, outro: 3 }, lastVocal: 174, firstVocal: 2 })
        .seconds,
    ).toBe(6);
  });
});
