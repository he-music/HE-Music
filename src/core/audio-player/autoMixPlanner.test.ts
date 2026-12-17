import { describe, it, expect, vi } from "vitest";
import { parseLineLyric } from "@/utils/lyric";
import { planMix, dueMix } from "./autoMixPlanner";
import { vocalBounds, mixProfile } from "./autoMixProfile";
import * as analysis from "./autoMix";

const base = { duration: 600, rate: 1, canBeatCut: true };
describe("跨引擎混音规划", () => {
  it("以较长的有效伴奏窗口限制重叠，仅在双方人声冲突时短交接", () => {
    expect(planMix({ ...base, lastVocal: 597, firstVocal: 2 }).seconds).toBe(3);
    expect(planMix({ ...base, lastVocal: 600, firstVocal: 0 }).seconds).toBe(0.8);
    expect(planMix({ ...base, lastVocal: 600 }).seconds).toBe(5);
    expect(planMix({ ...base, firstVocal: 0 }).seconds).toBe(5);
    expect(planMix({ ...base, lastVocal: 580 }).seconds).toBe(5);
    expect(planMix({ ...base, firstVocal: 0.8 }).seconds).toBe(0.8);
    expect(planMix(base).seconds).toBe(5);
  });
  it("裁掉静音后双方仍有人声时按实际时间短交接，容许定时器轻微迟到", () => {
    const edge = { duration: 600, trim: 1, power: [], music: { beat: { period: 0.5, phase: 0 } } };
    const plan = planMix({
      ...base,
      rate: 1.5,
      tail: edge,
      head: edge,
      lastVocal: 598.5,
      firstVocal: 1.3,
    });
    expect(plan.seconds).toBe(0.8);
    expect(plan.start).toBeCloseTo(1.2);
    expect(dueMix(plan, 2.19, 1.5)).toBe(plan);
    expect(dueMix(plan, 1.8, 1.5)).toBeUndefined();
  });

  it("对拍快切不抢在最后一句之前，也保留有足够尾奏时的快切", () => {
    const tail = {
      duration: 180,
      trim: 0,
      power: Array<number>(analysis.OVERLAP_WINDOWS).fill(0.01),
      music: { beat: { period: 0.5, phase: 0 } },
    };
    const head = { ...tail, trim: 1 };
    const evidence = { ...base, duration: tail.duration, tail, head, firstVocal: 1 };

    expect(planMix({ ...evidence, lastVocal: 179.9 })).not.toMatchObject({ style: "beatCut" });
    expect(planMix({ ...evidence, lastVocal: 179 })).toMatchObject({
      style: "beatCut",
      start: 0.5,
    });
  });

  it("按 32 拍选择目标，退到完整乐句、小节或单拍", () => {
    const tail = { duration: 600, trim: 0, power: [], music: { beat: { period: 0.5, phase: 0 } } };
    expect(planMix({ ...base, tail }).seconds).toBe(16);
    const slow = { ...tail, music: { beat: { period: 25 / 32, phase: 0 } } };
    expect(planMix({ ...base, tail: slow }).seconds).toBe(25);
    expect(planMix({ ...base, tail: slow, rate: 0.5 }).seconds).toBe(25);
    expect(planMix({ ...base, tail, lastVocal: 585, firstVocal: 2 }).seconds).toBe(8);
    expect(planMix({ ...base, tail, firstVocal: 6 }).seconds).toBe(6);
    expect(planMix({ ...base, tail, firstVocal: 1.5 }).seconds).toBe(1.5);
    expect(
      planMix({ ...base, tail: { ...tail, music: { beat: { period: 1, phase: 0 } } } }).seconds,
    ).toBe(16);
  });

  it("从实际解析的歌词识别首尾，跳过制作署名，末句无结束时间时估计四秒", () => {
    const lines = parseLineLyric({
      lyric: "[00:00.00]作词：测试\n[00:03.00]开始\n[03:20.00]结束",
    }).line;
    expect(vocalBounds({ lrcData: lines, yrcData: [] })).toEqual({ first: 3, last: 204 });
    expect(vocalBounds({ lrcData: lines, yrcData: [] }, 500)).toEqual({ first: 2.5, last: 203.5 });
    expect(
      vocalBounds({ lrcData: parseLineLyric({ lyric: "[00:00.00]纯音乐" }).line, yrcData: [] }),
    ).toBeUndefined();
    expect(vocalBounds({ lrcData: [], yrcData: [] })).toBeUndefined();
  });

  it("两倍速时按实际时间淡化，错过时机后缩短，接近结束时留给自然切歌", () => {
    const plan = planMix({ ...base, rate: 2 });
    expect(plan).toMatchObject({ seconds: 5, start: 10 });
    expect(dueMix(plan, 11, 2)).toBeUndefined();
    expect(dueMix(plan, 10, 2)).toBe(plan);
    expect(dueMix(plan, 3, 2)).toMatchObject({ seconds: 1.5, start: 3 });
    expect(dueMix(plan, 0.2, 2)).toBeUndefined();
    expect(dueMix(plan, 1.6, 2)?.seconds).toBeCloseTo(0.8);
  });

  it("裁去两端静音后，在人声窗口内按整小节对拍", () => {
    const edge = {
      duration: 600,
      trim: 1,
      power: Array<number>(80).fill(0.0001),
      music: { beat: { period: 0.5, phase: 0 } },
    };
    const plan = planMix({ ...base, tail: edge, head: edge, lastVocal: 595, firstVocal: 4 });
    expect(plan).toMatchObject({ style: "bassSwap", start: 4, seconds: 4, tail: 1 });
    expect(dueMix(plan, 4.5, 1)).toEqual({ start: 3.5, seconds: 3.5, tail: 1 });
  });

  it("成功的分析按地址和方向复用，失败不污染缓存", async () => {
    const edge = { duration: 600, trim: 1, power: [] };
    const spy = vi
      .spyOn(analysis, "analyzeAutoMixEdge")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(edge);
    const signal = new AbortController().signal;
    try {
      expect(await mixProfile("mix-test", "head", signal)).toBeUndefined();
      expect(await mixProfile("mix-test", "head", signal)).toBe(edge);
      expect(await mixProfile("mix-test", "head", signal)).toBe(edge);
      expect(await mixProfile("mix-test", "tail", signal)).toBe(edge);
      expect(spy).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
    }
  });
});
