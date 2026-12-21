import { describe, expect, it } from "vitest";
import type { Line } from "@/components/LyricPV/vendor/types";
import {
  SONG_MAP_BASELINE,
  SONG_MAP_MAX_DURATION,
  buildSongMapSections,
  buildSongMapTerrain,
  normalizeSongMapEnergy,
  pixelToTime,
  sectionAt,
  sliceSongMapEnergy,
  songMapY,
  timeToPixel,
} from "./songMapTerrain";

const line = (startTime: number, fullText: string, songPart?: string): Line => ({
  startTime,
  endTime: startTime + 2,
  fullText,
  songPart,
  words: [{ text: fullText, startTime, endTime: startTime + 2 }],
});

describe("歌曲地图地形", () => {
  it("秒制歌词对齐毫秒播放时间，前奏与尾声分开，单段不误判成副歌", () => {
    const sections = buildSongMapSections([line(5, "等你归来")], 20_000, 1000);
    expect(sections).toMatchObject([
      { start: 0, end: 4000, kind: "intro" },
      { start: 4000, end: 6380, kind: "verse", firstLine: "等你归来" },
      { start: 6380, end: 20_000, kind: "outro" },
    ]);
    expect(sectionAt(sections, 4000)?.firstLine).toBe("等你归来");
    expect(sectionAt(sections, 20_000)?.kind).toBe("outro");
  });

  it("保留结构标记，主歌为缓坡，副歌更高，间奏更低，尾声回落", () => {
    const sections = buildSongMapSections(
      [
        line(4, "山风轻轻吹", "verse"),
        line(12, "一起翻过山岭", "chorus"),
        line(20, "器乐", "间奏"),
        line(27, "落日在远方", "outro"),
      ],
      33_000,
    );
    const terrain = buildSongMapTerrain(33_000, sections);
    expect(terrain.sections.map(({ kind }) => kind)).toEqual([
      "intro",
      "verse",
      "break",
      "chorus",
      "break",
      "break",
      "break",
      "outro",
      "outro",
    ]);
    expect(songMapY(terrain, 13_000)).toBeLessThan(songMapY(terrain, 5_000));
    expect(songMapY(terrain, 5_000)).toBeLessThan(songMapY(terrain, 19_000));
    expect(songMapY(terrain, 32_999)).toBeGreaterThan(songMapY(terrain, 27_300));
  });

  it("段内交替能量与密度差异不产生额外峰谷", () => {
    const duration = 60_000;
    const lyrics = [
      line(0, "第一句", "verse"),
      line(2, "第二句", "verse"),
      line(15, "副歌一二三四五六七八", "chorus"),
      line(17, "副歌二三四五六七八九", "chorus"),
      line(30, "尾声", "outro"),
      line(32, "尾声", "outro"),
    ];
    const energy = Array.from({ length: 1000 }, (_, index) => (index % 2 ? 1 : 0));
    const sections = buildSongMapSections(lyrics, duration);
    const terrain = buildSongMapTerrain(duration, sections, energy);
    expect(terrain.sections.map(({ kind }) => kind)).toContain("chorus");
    for (const section of terrain.sections) {
      // 段落中部最多一个拐点；高频原始包络不能产生逐行纹理。
      const inner = Array.from({ length: 101 }, (_, index) =>
        songMapY(terrain, section.start + ((section.end - section.start) * index) / 100),
      );
      const directions = inner
        .slice(1)
        .map((height, index) => Math.sign(height - inner[index]))
        .filter(Boolean);
      const turns = directions.filter(
        (direction, index) => index && direction !== directions[index - 1],
      );
      expect(turns.length).toBeLessThanOrEqual(1);
    }
  });

  it("典型华语流行编排保留两个明显的副歌峰与一个间奏谷，密度只微调段落振幅", () => {
    const duration = 180_000;
    const sections = (
      [
        [0, 12, "intro"],
        [12, 48, "verse"],
        [48, 78, "chorus"],
        [78, 92, "break"],
        [92, 117, "verse"],
        [117, 160, "chorus"],
        [160, 180, "outro"],
      ] as const
    ).map(([start, end, kind]) => ({
      start: start * 1000,
      end: end * 1000,
      kind,
      lyricDensity: kind === "verse" || kind === "chorus" ? 10 : undefined,
    }));
    const terrain = buildSongMapTerrain(duration, sections);
    const uneven = buildSongMapTerrain(
      duration,
      sections.map((section, index) =>
        section.lyricDensity === undefined
          ? section
          : { ...section, lyricDensity: index < 3 ? 1 : 100 },
      ),
    );
    const prominent = uneven.knots.slice(1, -1).flatMap(({ y }, index) => {
      const { y: left } = uneven.knots[index];
      const { y: right } = uneven.knots[index + 2];
      if (Math.min(left, right) - y >= 12) return "peak";
      if (y - Math.max(left, right) >= 12) return "valley";
      return [];
    });
    expect(prominent).toEqual(["peak", "valley", "peak"]);
    expect(uneven.knots.map(({ x }) => x)).toEqual(terrain.knots.map(({ x }) => x));
    for (const [index, { y }] of terrain.knots.entries()) {
      const relativeDelta = Math.abs(uneven.knots[index].y - y) / (SONG_MAP_BASELINE - y);
      expect(relativeDelta).toBeLessThanOrEqual(0.1 + Number.EPSILON);
    }
  });

  it("重复歌词单独不足以标副歌，只有与持续能量峰重叠的重复块才达标", () => {
    const chorus = (start: number) => [line(start, "奔向远方"), line(start + 3, "越过海洋")];
    const sections = buildSongMapSections(
      [line(3, "只重复一句"), ...chorus(13), line(27, "只重复一句"), ...chorus(38)],
      60_000,
    );
    const lyricsOnly = buildSongMapTerrain(60_000, sections);
    expect(lyricsOnly.sections.filter(({ kind }) => kind === "chorus")).toHaveLength(0);
    const hidden = lyricsOnly.sections.filter(({ showLabel }) => showLabel === false);
    expect(hidden.map(({ start, kind }) => [start, kind])).toEqual([
      [13_000, "lift"],
      [38_000, "lift"],
    ]);
    const power = Array.from({ length: 60 }, (_, i) => (i >= 13 && i < 18 ? 0.5 : 0.02));
    expect(
      buildSongMapTerrain(60_000, sections, power, { confirmChorusWithEnergy: true })
        .sections.filter(({ kind }) => kind === "chorus")
        .map(({ start, firstLine }) => [start, firstLine]),
    ).toEqual([[13_000, "奔向远方"]]);
    const online = buildSongMapTerrain(60_000, sections, power);
    expect(online.mode).toBe("full");
    expect(online.ridge).not.toBe(lyricsOnly.ridge);
    expect(online.sections.filter(({ kind }) => kind === "chorus")).toHaveLength(0);
  });

  it("归一化忽略静音与恒定底噪，极端值不会压扁其余变化", () => {
    expect(normalizeSongMapEnergy([0, 0, 0])).toEqual([0, 0, 0]);
    expect(normalizeSongMapEnergy([0.01, 0.01, 0.01])).toEqual([0, 0, 0]);
    const powers = Array.from({ length: 101 }, (_, i) => (i / 100) ** 2);
    powers[100] = 100;
    const normalized = normalizeSongMapEnergy(powers);
    expect(normalized[5]).toBe(0);
    expect(normalized[50]).toBeCloseTo(0.47, 2);
    expect(normalized[100]).toBe(1);
  });

  it("能量+歌词、仅歌词、纯音乐、分析失败和长音频都走可预期的降级", () => {
    const sections = buildSongMapSections([line(4, "一句歌词")], 40_000);
    const energy = [0, 0.03, 0.35, 0.01, 0];
    const full = buildSongMapTerrain(40_000, sections, energy);
    const lyrics = buildSongMapTerrain(40_000, sections);
    const instrumental = buildSongMapTerrain(40_000, [], energy);
    expect(full.mode).toBe("full");
    expect(lyrics.mode).toBe("lyrics");
    expect(full.ridge).not.toBe(lyrics.ridge);
    expect(instrumental.mode).toBe("waveform");
    expect(songMapY(instrumental, 20_000)).toBeLessThan(songMapY(instrumental, 1000));
    expect(buildSongMapSections([], 40_000)).toEqual([]);
    expect(buildSongMapTerrain(40_000, []).mode).toBe("flat");
    expect(buildSongMapTerrain(SONG_MAP_MAX_DURATION, [], energy).mode).toBe("waveform");
    for (const terrain of [
      buildSongMapTerrain(SONG_MAP_MAX_DURATION + 1, sections, energy),
      buildSongMapTerrain(40_000, sections, energy, { radio: true }),
      buildSongMapTerrain(Infinity, sections, energy),
      buildSongMapTerrain(0, sections, energy),
    ]) {
      expect(terrain.mode).toBe("flat");
      expect(terrain.sections).toEqual([]);
      expect(terrain.ridge).not.toContain("NaN");
    }
  });

  it("时间↔像素互转保留亚像素精度，只在边界裁剪", () => {
    expect(pixelToTime(timeToPixel(123_456.789, 179_111, 283.5), 283.5, 179_111)).toBeCloseTo(
      123_456.789,
      8,
    );
    expect(pixelToTime(-3, 200, 1000)).toBe(0);
    expect(pixelToTime(202, 200, 1000)).toBe(1000);
    expect(pixelToTime(10, 0, 1000)).toBe(0);
    expect(timeToPixel(42, Infinity, 200)).toBe(0);
  });

  it("CUE 使用整轨包络中的对应窗口，时长不匹配时忽略包络", () => {
    const energy = { durationMs: 40_000, power: [0.01, 0.02, 0.03, 0.04] };
    expect(sliceSongMapEnergy(energy, 10_000, 20_000)).toEqual([0.02, 0.03]);
    expect(sliceSongMapEnergy(energy, 0, 40_000)).toEqual(energy.power);
    expect(sliceSongMapEnergy(energy, 30_000, 20_000)).toEqual([]);
  });
});
