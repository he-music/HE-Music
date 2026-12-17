import { describe, expect, it } from "vitest";
import {
  autoMixPhaseError,
  getAutoMixStart,
  isAutoMixStartWindow,
  measureAutoMixEdge,
  type AutoMixEdge,
} from "./autoMix";
import { planMix } from "./autoMixPlanner";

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

  it("12 秒短曲的可听部分按四分之一时长规划", () => {
    const tail = measureAutoMixEdge(pcm([[2, 9, 0.2]]), "tail", 12);
    const head = measureAutoMixEdge(pcm([[2, 8, 0.2]]), "head", 12);
    const plan = planMix({ duration: 12, rate: 1, tail, head, canBeatCut: true });
    expect(plan.tail).toBeCloseTo(2.95);
    expect(plan.seconds).toBeCloseTo((12 - 2.95) / 4);
  });
});

describe("AutoMix 过渡策略", () => {
  const edge = (power: number[], music?: AutoMixEdge["music"], trim = 0): AutoMixEdge => ({
    duration: 180,
    trim,
    power,
    music,
  });
  const loud = Array<number>(80).fill(0.02);
  const quiet = Array<number>(80).fill(0.0005);
  const from = { beat: { phase: 0.13, period: 0.5 }, key: { tonic: 0, minor: false } };
  const to = { beat: { phase: 0.05, period: 0.48 }, key: { tonic: 7, minor: false } };
  const plan = (tail: AutoMixEdge, head: AutoMixEdge) =>
    planMix({ duration: 180, rate: 1, canBeatCut: true, tail, head });

  it("强起且留有一拍静音时切拍，没有预留时缩短混音", () => {
    const cut = plan(edge(loud, from), edge(loud, to, 1));
    expect(cut).toMatchObject({ style: "beatCut", seconds: 0.04 });
    if (!cut.sync) throw new Error("缺少拍点计划");
    expect(autoMixPhaseError(getAutoMixStart(cut), 0, cut.sync)).toBeCloseTo(0);
    expect(plan(edge(loud, from), edge(loud, to)).style).toBe("bassSwap");
  });

  it("两曲对拍，低频交换可以超过八秒", () => {
    const mix = plan(edge(loud, from), edge(quiet, to));
    expect(mix.seconds).toBeGreaterThan(8);
    expect(mix.seconds).toBeLessThanOrEqual(25);
    expect(mix.sync?.rate).toBeCloseTo(0.96);
    if (!mix.sync) throw new Error("缺少拍点计划");
    expect(autoMixPhaseError(getAutoMixStart(mix), 0, mix.sync)).toBeCloseTo(0);
  });

  it("尾音衰减时叠入，调性冲突时缩短，半速记谱仍能同步", () => {
    const tail = edge([...loud.slice(0, 20), ...quiet.slice(20)], from);
    const head = [...quiet.slice(0, 20), ...loud.slice(20)];
    const riding = plan(tail, edge(head, to));
    expect(riding.style).toBe("tailRide");
    expect(plan(tail, edge(head, { key: { tonic: 1, minor: false } })).seconds).toBeLessThan(
      riding.seconds,
    );
    expect(plan(tail, edge(quiet, { beat: { period: 1, phase: 0 } })).sync?.rate).toBe(1);
    expect(plan(tail, edge(quiet, { beat: { period: 0.69, phase: 0 } })).sync).toBeUndefined();
  });
});
