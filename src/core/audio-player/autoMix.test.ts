import { describe, expect, it } from "vitest";
import {
  autoMixPhaseError,
  getAutoMixStart,
  isAutoMixStartWindow,
  measureAutoMixEdge,
  planAutoMixTransition,
  type AutoMixEdge,
} from "./autoMix";

function pcm(...channel: Array<Array<[start: number, end: number, amplitude: number]>>) {
  const sampleRate = 1_000;
  const duration = 12;
  const length = sampleRate * duration;
  const channels = channel.map((segments) => {
    const samples = new Float32Array(length);
    for (const [start, end, amplitude] of segments)
      samples.fill(amplitude, start * sampleRate, end * sampleRate);
    return samples;
  });
  return {
    duration,
    length,
    sampleRate,
    numberOfChannels: channels.length,
    getChannelData: (index: number) => channels[index],
  };
}

describe("AutoMix 边缘分析", () => {
  it("只裁两端连续静音，并保留一个窗口，不裁歌曲内部的停顿", () => {
    const audio = pcm([
      [1, 3, 0.1],
      [7, 10, 0.1],
    ]);
    const head = measureAutoMixEdge(audio, "head", audio.duration);
    const tail = measureAutoMixEdge(audio, "tail", audio.duration);
    expect(head?.trim).toBeCloseTo(0.95);
    expect(tail?.trim).toBeCloseTo(1.95);
    expect(head?.duration).toBe(12);
    expect(tail?.power[0]).toBe(0);
    expect(tail?.power[60]).toBeCloseTo(0.01);
    expect(tail?.power[79]).toBe(0);
  });

  it("任一声道有可听信号时保留边缘，也不裁切不足 200ms 的空白", () => {
    const audio = pcm([[1, 11, 0.1]], [[0.15, 12, 0.01]]);
    expect(measureAutoMixEdge(audio, "head", 12)?.trim).toBe(0);
    expect(measureAutoMixEdge(audio, "tail", 12)?.trim).toBe(0);
  });

  it("片头静音超出探测范围时仍可独立分析片尾", () => {
    const audio = pcm([[5.2, 11, 0.1]]);
    expect(measureAutoMixEdge(audio, "head", 12)).toBeUndefined();
    expect(measureAutoMixEdge(audio, "tail", 12)?.trim).toBeCloseTo(0.95);
    expect(measureAutoMixEdge(pcm([]), "tail", 12)).toBeUndefined();
  });

  it("只在计划的过渡窗口内起混", () => {
    expect(isAutoMixStartWindow(4, 4)).toBe(true);
    expect(isAutoMixStartWindow(4.2, 4)).toBe(false);
    expect(isAutoMixStartWindow(3.5, 4)).toBe(false);
    expect(isAutoMixStartWindow(4, 1.5)).toBe(false);
    expect(isAutoMixStartWindow(1.25, 1.5)).toBe(true);
    expect(isAutoMixStartWindow(NaN, 4)).toBe(false);
  });

  it("按去掉静音后的重叠区间判断，持续同时响亮时使用 1.5 秒", () => {
    const tail = measureAutoMixEdge(pcm([[2, 9, 0.2]]), "tail", 12);
    const head = measureAutoMixEdge(pcm([[2, 8, 0.2]]), "head", 12);
    if (!head) throw new Error("缺少片头分析");
    expect(planAutoMixTransition(tail, head)).toEqual({ tail: 2.95, seconds: 1.5 });
  });

  it("轻声尾奏、短瞬态或缺少片尾分析时使用 4 秒", () => {
    const head = measureAutoMixEdge(pcm([[0, 8, 0.2]]), "head", 12);
    const quietTail = measureAutoMixEdge(pcm([[2, 10, 0.02]]), "tail", 12);
    const shortAccent = measureAutoMixEdge(
      pcm([
        [2, 12, 0.02],
        [8, 8.6, 0.2],
      ]),
      "tail",
      12,
    );
    if (!head) throw new Error("缺少片头分析");
    expect(planAutoMixTransition(quietTail, head)).toEqual({ tail: 1.95, seconds: 4 });
    expect(planAutoMixTransition(shortAccent, head)).toEqual({ tail: 0, seconds: 4 });
    expect(planAutoMixTransition(undefined, head)).toEqual({ tail: 0, seconds: 4 });
  });
});

describe("AutoMix 过渡策略", () => {
  const edge = (power: number[], music?: AutoMixEdge["music"]): AutoMixEdge => ({
    duration: 60,
    trim: 0,
    power,
    music,
  });
  const loud = Array<number>(80).fill(0.02);
  const quiet = Array<number>(80).fill(0.0005);
  const from = { beat: { phase: 0.13, period: 0.5 }, key: { tonic: 0, minor: false } };
  const to = { beat: { phase: 0.05, period: 0.48 }, key: { tonic: 7, minor: false } };

  it("拍点明确且开头拥挤时选择按拍切入", () => {
    const plan = planAutoMixTransition(edge(loud, from), edge(loud, to));
    expect(plan).toMatchObject({ style: "beatCut", seconds: 0.04 });
    expect(getAutoMixStart(plan)).toBeLessThanOrEqual(0.52);
    if (!plan.sync) throw new Error("缺少拍点计划");
    expect(autoMixPhaseError(getAutoMixStart(plan), 0, plan.sync)).toBeCloseTo(0);
  });

  it("速度接近且有重叠空间时对拍、交接低频", () => {
    const plan = planAutoMixTransition(edge(loud, from), edge(quiet, to));
    expect(plan).toMatchObject({ style: "bassSwap", seconds: 4, sync: { rate: 0.96 } });
    if (!plan.sync) throw new Error("缺少拍点计划");
    expect(autoMixPhaseError(getAutoMixStart(plan), 0, plan.sync)).toBeCloseTo(0);
  });

  it("检测到衰减尾奏和渐入前奏时叠入，调性冲突时缩短重叠", () => {
    const tail = edge([...loud.slice(0, 20), ...quiet.slice(20)], from);
    const head = [...quiet.slice(0, 20), ...loud.slice(20)];
    expect(planAutoMixTransition(tail, edge(head, to))).toMatchObject({
      style: "tailRide",
      seconds: 5,
    });
    expect(planAutoMixTransition(tail, edge(head, { key: { tonic: 1, minor: false } }))).toEqual({
      tail: 0,
      seconds: 1.5,
    });
  });

  it("节拍差异较大时仍可用交叉淡化", () => {
    expect(
      planAutoMixTransition(edge(loud, from), edge(quiet, { beat: { period: 0.69, phase: 0 } })),
    ).toEqual({
      tail: 0,
      seconds: 4,
    });
  });
});
