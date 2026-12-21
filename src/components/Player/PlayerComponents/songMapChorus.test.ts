import { describe, expect, it } from "vitest";
import { adaptPartitaLines } from "@/components/Partita/model";
import { adaptPVLines } from "@/components/LyricPV/model";
import type { Line } from "@/components/LyricPV/vendor/types";
import annotatedRecordings from "./fixtures/songMapChorusSalami.json";
import { buildSongMapSections, buildSongMapTerrain } from "./songMapTerrain";
import { scoreSongMapChorus, songMapPeakWindows } from "./songMapChorus";

type Range = readonly [start: number, end: number];
type LyricEvent = [start: number, token: number | string, end?: number, part?: string];
const recordings: readonly {
  title: string;
  genre: string;
  duration: number;
  expected: number[][];
  lyricEvents: number[][];
  structureEvents: (number | string)[][];
  inputAnnotator?: number;
}[] = annotatedRecordings;

function getLyrics(events: LyricEvent[], explicit = false): Line[] {
  const lines = events.map(([start, token, end = start + 1.6, songPart], index) => {
    const word = "line " + token;
    return {
      startTime: start * 1000,
      endTime: end * 1000,
      words: [{ startTime: start * 1000, endTime: end * 1000, word }],
      songPart,
      blockIndex: explicit ? index : undefined,
    };
  });
  return adaptPVLines(adaptPartitaLines(lines, true), true);
}

function powerCurve(duration: number, peaks: Range[]) {
  return Array.from({ length: duration }, (_, i) =>
    peaks.some(([start, end]) => i >= start && i < end) ? 0.42 : 0.02 + (i % 5) * 0.001,
  );
}

function compare(predictions: readonly Range[], expected: readonly Range[]) {
  const remaining = [...expected];
  let hits = 0;
  for (const [start, end] of predictions) {
    const index = remaining.findIndex(([from, to]) => {
      const intersection = Math.max(0, Math.min(end, to) - Math.max(start, from));
      const union = Math.max(end, to) - Math.min(start, from);
      return Math.abs(start - from) <= 3 && intersection / union >= 0.5;
    });
    if (index < 0) continue;
    remaining.splice(index, 1);
    hits++;
  }
  return { hits, missed: expected.length - hits, falsePositives: predictions.length - hits };
}

function predict(lyrics: Line[], duration: number, energy: readonly number[] = []): Range[] {
  // 夹具存秒；生产算法以毫秒对齐歌词与 Worker 功率窗。
  const terrain = buildSongMapTerrain(
    duration * 1000,
    buildSongMapSections(lyrics, duration * 1000),
    energy,
    { confirmChorusWithEnergy: true },
  );
  return terrain.sections
    .filter(({ kind }) => kind === "chorus")
    .map(({ start, end }) => [start / 1000, end / 1000]);
}

function report(title: string, expected: readonly Range[], predictions: readonly Range[]) {
  const metrics = compare(predictions, expected);
  if (process.env.HE_MUSIC_CHORUS_REPORT === "1")
    console.info(JSON.stringify({ title, expected, predictions, ...metrics }));
  expect(metrics.falsePositives).toBe(0);
  return metrics;
}

describe("SALAMI 实录：以人工段落标注作独立对照", () => {
  it.each(recordings)("$title ($genre)", (fixture) => {
    const events: LyricEvent[] = fixture.inputAnnotator
      ? fixture.structureEvents.map(([start, end, part], i) => [
          Number(start),
          i + 1,
          Number(end),
          String(part),
        ])
      : fixture.lyricEvents.map(([start, token]) => [start, token]);
    const expected = fixture.expected.map(([start, end]): Range => [start, end]);
    const predictions = predict(
      getLyrics(events, Boolean(fixture.inputAnnotator)),
      fixture.duration,
    );
    const metrics = report(fixture.title, expected, predictions);
    if (fixture.inputAnnotator) expect(metrics.hits).toBeGreaterThan(0);
  });
});

describe("受控乐曲：覆盖实录歌词夹具没有的能量输入与干扰项", () => {
  const fixtures: {
    title: string;
    lyrics: LyricEvent[];
    peaks: Range[];
    expected: Range[];
    hits: number;
  }[] = [
    {
      title: "《潮汐电台》流行：两个重复块均与峰值重叠",
      lyrics: [
        [2, "A"],
        [5, "B"],
        [16, "C"],
        [19, "D"],
        [31, "E"],
        [34, "F"],
        [46, "C"],
        [49, "D"],
      ],
      peaks: [
        [16, 21],
        [46, 51],
      ],
      expected: [
        [16, 21],
        [46, 51],
      ],
      hits: 2,
    },
    {
      title: "《逆风车库》摇滚：一个弱副歌漏标，响亮器乐间奏不标副歌",
      lyrics: [
        [3, "G"],
        [6, "H"],
        [15, "I"],
        [18, "J"],
        [28, "K"],
        [31, "L"],
        [47, "I"],
        [50, "J"],
      ],
      peaks: [
        [15, 20],
        [36, 44],
      ],
      expected: [
        [15, 20],
        [47, 52],
      ],
      hits: 1,
    },
    {
      title: "《夜桥》无副歌：重复且响亮的已知桥段和 pre-chorus 都不是副歌",
      lyrics: [
        [3, "M"],
        [6, "N"],
        [16, "O", undefined, "bridge"],
        [19, "P", undefined, "bridge"],
        [33, "O", undefined, "bridge"],
        [36, "P", undefined, "bridge"],
        [47, "Q", undefined, "pre-chorus"],
      ],
      peaks: [
        [16, 21],
        [33, 38],
        [47, 50],
      ],
      expected: [],
      hits: 0,
    },
  ];
  it.each(fixtures)("$title", ({ title, lyrics, expected, peaks, hits }) => {
    const predictions = predict(getLyrics(lyrics), 60, powerCurve(60, peaks));
    expect(report(title, expected, predictions).hits).toBe(hits);
  });

  it("检查重复、峰值实际重叠、可信结构、冲突结构分别如何影响分数", () => {
    // 单点的相对峰值不算峰区，即使单个窗超过 1.2 秒。
    expect(songMapPeakWindows([0, 1, 0, 0, 1, 1], 12_000)).toEqual([{ start: 8000, end: 12_000 }]);
    const block = {
      start: 7000,
      end: 11_000,
      repeated: false,
      chorusStructure: false,
      conflictingStructure: false,
    };
    const peaks = [{ start: 8000, end: 12_000 }];
    expect(scoreSongMapChorus(block, peaks)).toBe(0);
    expect(scoreSongMapChorus({ ...block, repeated: true }, [])).toBe(4);
    expect(scoreSongMapChorus({ ...block, repeated: true }, [{ start: 0, end: 7300 }])).toBe(4);
    expect(scoreSongMapChorus({ ...block, repeated: true }, peaks)).toBe(6);
    expect(scoreSongMapChorus({ ...block, chorusStructure: true }, [])).toBe(6);
    expect(scoreSongMapChorus({ ...block, repeated: true, chorusStructure: true }, peaks)).toBe(12);
    expect(
      scoreSongMapChorus(
        { ...block, repeated: true, chorusStructure: true, conflictingStructure: true },
        peaks,
      ),
    ).toBe(0);
  });
});
