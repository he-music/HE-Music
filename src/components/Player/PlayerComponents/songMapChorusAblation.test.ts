import { expect, it } from "vitest";
import {
  buildStructureLines,
  draftParagraphs,
  resolveParagraphGapThreshold,
} from "@/components/LyricPV/vendor/components/visualizer/paragraphStructure";
import type { Line } from "@/components/LyricPV/vendor/types";
import recordings from "./fixtures/songMapChorusSalami.json";
import { buildSongMapSections, buildSongMapTerrain } from "./songMapTerrain";

type Range = [start: number, end: number];
type Reference = { range: Range; kind: string };
type Strategy = "A" | "B" | "C";
type Value = number | string | boolean;
type Recording = {
  title: string;
  duration: number;
  inputAnnotator?: number;
  lyricEvents: number[][];
  lyricSignals: Value[][];
  structureEvents: Value[][];
  referenceSections: Value[][];
};

const fixtures: Recording[] = recordings;
const strategies: Strategy[] = ["A", "B", "C"];
const MIN_SCORE = 3;
const MIN_RECALL_GAIN = 0.2;
const MIN_PRECISION = 0.9;
const overlap = ([a, b]: Range, [c, d]: Range) => Math.max(0, Math.min(b, d) - Math.max(a, c));
const roundedRange = ([start, end]: Range): Range => [
  Number(start.toFixed(3)),
  Number(end.toFixed(3)),
];

function lyricLines(fixture: Recording): Line[] {
  if (fixture.inputAnnotator) {
    return fixture.structureEvents.map(([start, end, part], i) => ({
      id: String(i),
      startTime: Number(start),
      endTime: Number(end),
      words: [{ text: "line " + i, startTime: Number(start), endTime: Number(end) }],
      fullText: "line " + i,
      songPart: String(part),
      blockIndex: i,
    }));
  }
  // 普通 LRC 按歌曲地图的时长规则估计行尾；等价歌词用同一个不透明编号。
  return fixture.lyricEvents.map(([start, token], i, events) => {
    const end = Math.min(
      events[i + 1]?.[0] ?? fixture.duration,
      start + Math.min(5.5, 1.8 + Number(fixture.lyricSignals[i][0]) * 0.12),
    );
    const text = "line " + token;
    return {
      id: String(i),
      startTime: start,
      endTime: end,
      words: [{ text, startTime: start, endTime: start }],
      fullText: text,
    };
  });
}

function predict(fixture: Recording) {
  const lines = lyricLines(fixture);
  const duration = fixture.duration * 1000;
  const sections = buildSongMapSections(lines, duration);
  const confirmed = buildSongMapTerrain(duration, sections)
    .sections.filter(({ kind }) => kind === "chorus")
    .map(({ start, end }): Range => [start / 1000, end / 1000]);
  // 人工输入标记三档都保留，另行报告无结构输入子集。
  if (fixture.inputAnnotator)
    return { A: confirmed, B: confirmed, C: confirmed, medium: [], candidates: [] };

  const drafts = draftParagraphs(buildStructureLines(lines), resolveParagraphGapThreshold(lines));
  const blocks = drafts.map(({ lines: group }) => {
    const from = group[0].line.startTime;
    const to = group.at(-1)!.renderEndTime;
    return {
      group,
      from,
      to,
      labelRange: [
        from,
        (sections.find(({ chorusEvidence }) => chorusEvidence?.start === from * 1000)?.end ??
          to * 1000) / 1000,
      ] as Range,
    };
  });
  const sungSeconds = blocks.reduce((sum, { from, to }) => sum + (to - from), 0);
  const songDensity = sungSeconds > 0 ? lines.length / sungSeconds : 0;
  const groups = new Map<string, (typeof blocks)[number][]>();
  for (const block of blocks) {
    if (block.group.length < 2) continue; // 一句不算完整歌词块。
    const key = JSON.stringify(block.group.map(({ line }) => line.fullText));
    const occurrences = groups.get(key) ?? [];
    occurrences.push(block);
    groups.set(key, occurrences);
  }
  const candidates = [...groups.values()]
    .filter((occurrences) => occurrences.length >= 2)
    .flatMap((occurrences) => {
      const firstPosition = occurrences[0].from / fixture.duration;
      const gaps = occurrences.slice(1).map(({ from }, i) => from - occurrences[i].from);
      const meanGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
      const regular =
        gaps.length >= 2 &&
        meanGap > 0 &&
        gaps.every((gap) => Math.abs(gap - meanGap) / meanGap <= 0.2);
      return occurrences.map(({ group, from, to, labelRange }) => {
        const signals = {
          title: group.some(({ sourceIndex }) => fixture.lyricSignals[sourceIndex][1] === true),
          firstPosition: firstPosition >= 0.2 && firstPosition <= 0.5,
          regular,
          dense: to > from && group.length / (to - from) > songDensity,
        };
        const score =
          Number(signals.title) * 2 +
          Number(signals.firstPosition) +
          Number(signals.regular) +
          Number(signals.dense);
        return { range: roundedRange(labelRange), score, signals };
      });
    })
    .sort((a, b) => a.range[0] - b.range[0]);
  return {
    A: confirmed,
    B: candidates.map(({ range }) => range),
    C: candidates.filter(({ score }) => score >= MIN_SCORE).map(({ range }) => range),
    medium: candidates.filter(({ score }) => score < MIN_SCORE).map(({ range }) => range),
    candidates,
  };
}

function classifyMiss(range: Range, reference: Reference[]) {
  // 用预测自身的覆盖比例；未命中的边界偏差不会被硬算作主歌或桥段。
  const dominant = reference.find(
    ({ range: truth }) => overlap(range, truth) > (range[1] - range[0]) / 2,
  );
  return dominant?.kind ?? "mixed";
}

function evaluate(predictions: Range[], reference: Reference[]) {
  const available = reference.filter(({ kind }) => kind === "chorus");
  const startsInsideChorus = predictions.filter(([start]) =>
    available.some(({ range: [from, to] }) => start >= from && start < to),
  ).length;
  const outcomes = predictions.map((range) => {
    const match = available.findIndex(({ range: truth }) => {
      const intersection = overlap(range, truth);
      const union = range[1] - range[0] + truth[1] - truth[0] - intersection;
      return Math.abs(range[0] - truth[0]) <= 3 && intersection / union >= 0.5;
    });
    if (match === -1)
      return { range: roundedRange(range), kind: classifyMiss(range, reference), matched: false };
    available.splice(match, 1);
    return { range: roundedRange(range), kind: "chorus", matched: true };
  });
  const wrong = outcomes.filter(({ matched }) => !matched);
  const tp = outcomes.length - wrong.length;
  return {
    tp,
    fp: wrong.length,
    fn: available.length,
    verse: wrong.filter(({ kind }) => kind === "verse").length,
    bridge: wrong.filter(({ kind }) => kind === "bridge").length,
    boundary: wrong.filter(({ kind }) => kind === "chorus").length,
    startsInsideChorus,
    outcomes,
  };
}

it("用无能量的同一批 SALAMI 实录做副歌识别 A/B/C 消融", () => {
  const results = fixtures.map((fixture) => {
    const ref = fixture.referenceSections.map(([start, end, kind]): Reference => ({
      range: [Number(start), Number(end)],
      kind: String(kind),
    }));
    const p = predict(fixture);
    const metrics = Object.fromEntries(
      strategies.map((strategy) => [strategy, evaluate(p[strategy], ref)]),
    );
    return {
      title: fixture.title,
      hasInputStructure: !!fixture.inputAnnotator,
      metrics,
      expected: ref.filter(({ kind }) => kind === "chorus").map(({ range }) => range),
      referenceVerses: ref.filter(({ kind }) => kind === "verse").length,
      referenceBridges: ref.filter(({ kind }) => kind === "bridge").length,
      candidates: p.candidates,
      medium: p.medium,
    };
  });
  const summarize = (rows: typeof results, strategy: Strategy) => {
    const keys = ["tp", "fp", "fn", "verse", "bridge", "boundary", "startsInsideChorus"] as const;
    const sum = rows.reduce(
      (s, row) => {
        const m = row.metrics[strategy];
        for (const key of keys) s[key] += m[key];
        return s;
      },
      { tp: 0, fp: 0, fn: 0, verse: 0, bridge: 0, boundary: 0, startsInsideChorus: 0 },
    );
    const { tp, fp, fn } = sum;
    return {
      ...sum,
      precision: tp + fp > 0 ? tp / (tp + fp) : null,
      recall: tp + fn > 0 ? tp / (tp + fn) : null,
    };
  };
  const online = results.filter(({ hasInputStructure }) => !hasInputStructure);
  const makeSummary = (rows: typeof results) =>
    Object.fromEntries(strategies.map((strategy) => [strategy, summarize(rows, strategy)]));
  const allSummary = makeSummary(results);
  const onlineSummary = makeSummary(online);
  const { A, C } = onlineSummary;
  const promoteOnline =
    C.precision !== null &&
    C.precision >= MIN_PRECISION &&
    (C.recall ?? 0) - (A.recall ?? 0) >= MIN_RECALL_GAIN;
  if (process.env.HE_MUSIC_CHORUS_REPORT === "1") {
    for (const row of results) console.info(JSON.stringify({ track: row }));
    console.info(JSON.stringify({ all: allSummary, online: onlineSummary, promoteOnline }));
  }
  expect(results).toHaveLength(6);
  expect(online).toHaveLength(5);
  expect(onlineSummary.A.tp + onlineSummary.A.fn).toBe(10);
  expect(allSummary.A.tp).toBe(3);
  expect(allSummary.A.fp).toBe(0);
  expect(
    results.every(({ metrics }) => metrics.C.tp + metrics.C.fp <= metrics.B.tp + metrics.B.fp),
  ).toBe(true);
  expect(onlineSummary.B).toMatchObject({ tp: 0, fp: 6, boundary: 6 });
  expect(onlineSummary.C).toMatchObject({ tp: 0, fp: 2, boundary: 2, startsInsideChorus: 2 });
  expect(promoteOnline).toBe(false);
});

it("用受控负例确证主歌和桥段计数；标题与首现位置也可能给重复桥段加分", () => {
  const title = "重复主歌与桥段（受控计数校验，不纳入实录）";
  const lyricEvents = [
    [4, 1],
    [7, 2],
    [24, 3],
    [27, 4],
    [44, 1],
    [47, 2],
    [64, 3],
    [67, 4],
  ];
  const referenceSections: Value[][] = [
    [4, 10, "verse"],
    [24, 30, "bridge"],
    [44, 50, "verse"],
    [64, 70, "bridge"],
  ];
  const p = predict({
    title,
    duration: 90,
    lyricEvents,
    referenceSections,
    structureEvents: [],
    lyricSignals: lyricEvents.map(([, token]) => [10, token === 3]),
  });
  const ref = referenceSections.map(([start, end, kind]): Reference => ({
    range: [Number(start), Number(end)],
    kind: String(kind),
  }));
  expect(evaluate(p.B, ref)).toMatchObject({ tp: 0, fp: 4, verse: 2, bridge: 2 });
  expect(evaluate(p.C, ref)).toMatchObject({ tp: 0, fp: 2, verse: 0, bridge: 2 });
});

it("至少两段规律间隔才加分，段落密度与全曲演唱段均值比较", () => {
  const lyricEvents = [
    [4, 1],
    [14, 2],
    [24, 3],
    [27, 4],
    [44, 3],
    [47, 4],
    [64, 3],
    [67, 4],
  ];
  const { candidates } = predict({
    title: "规律重复与密度（受控信号校验）",
    duration: 90,
    lyricEvents,
    referenceSections: [],
    structureEvents: [],
    lyricSignals: lyricEvents.map(([, token]) => [token < 3 ? 36 : 10, false]),
  });
  expect(candidates.map(({ score, signals }) => [score, signals.regular, signals.dense])).toEqual([
    [3, true, true],
    [3, true, true],
    [3, true, true],
  ]);
});
