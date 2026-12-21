import {
  buildStructureLines,
  classifyParagraph,
  draftParagraphs,
  resolveParagraphGapThreshold,
} from "@/components/LyricPV/vendor/components/visualizer/paragraphStructure";
import type { Line } from "@/components/LyricPV/vendor/types";
import type { TrackEnergy } from "@/core/audio-player/autoMixTrack";
import {
  findRepeatedSongMapBlocks,
  hasConflictingChorusStructure,
  scoreSongMapChorus,
  SONG_MAP_CHORUS_THRESHOLD,
  songMapPeakWindows,
  type SongMapChorusEvidence,
} from "./songMapChorus";

export const SONG_MAP_MAX_DURATION = 30 * 60 * 1000;
export const SONG_MAP_WIDTH = 1000;
export const SONG_MAP_HEIGHT = 80;
export const SONG_MAP_BASELINE = 76;
const MAX_DENSITY_RELIEF = 0.1;
const LEVELS = {
  // 段落两端朝相邻段过渡；中点是唯一的峰或谷。
  intro: [0.12, 0.19, 0.25],
  verse: [0.3, 0.48, 0.3],
  lift: [0.37, 0.64, 0.37],
  chorus: [0.54, 0.96, 0.54],
  break: [0.21, 0.06, 0.21],
  outro: [0.36, 0.24, 0.08],
} as const;

type SectionKind = keyof typeof LEVELS;
export interface SongMapSection {
  start: number;
  end: number;
  kind: SectionKind;
  firstLine?: string;
  lyricDensity?: number;
  chorusEvidence?: SongMapChorusEvidence;
  showLabel?: boolean;
}

export type TerrainMode = "full" | "lyrics" | "waveform" | "flat";
export interface SongMapTerrain {
  mode: TerrainMode;
  duration: number;
  sections: readonly SongMapSection[];
  knots: readonly TerrainKnot[];
  ridge: string;
  fill: string;
}

interface TerrainKnot {
  x: number;
  y: number;
}

const clamp = (value: number, min: number, max: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const smooth = (p: number) => p * p * (3 - 2 * p);

export function timeToPixel(time: number, duration: number, width: number): number {
  return duration > 0 && Number.isFinite(duration) && Number.isFinite(width) && width > 0
    ? (clamp(time, 0, duration) / duration) * width
    : 0;
}

export function pixelToTime(pixel: number, width: number, duration: number): number {
  return timeToPixel(pixel, width, duration);
}

/** 将同一文件的包络对齐到当前曲目；CUE 不把整张专辑压到单曲上。 */
export function sliceSongMapEnergy(
  { power, durationMs }: TrackEnergy,
  offset: number,
  duration: number,
) {
  if (
    !power.length ||
    !(durationMs > 0) ||
    duration <= 0 ||
    offset < 0 ||
    offset + duration > durationMs + 2000
  )
    return [];
  const start = Math.min(power.length - 1, Math.floor((offset / durationMs) * power.length));
  const end = Math.ceil(((offset + duration) / durationMs) * power.length);
  return power.slice(start, end);
}

/** 避免把静音、恒定底噪或单个瞬态放大成整首歌的地形。 */
export function normalizeSongMapEnergy(energy: readonly number[]): number[] {
  const levels = energy.map((power) => Math.sqrt(clamp(power, 0, Number.MAX_VALUE)));
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor((sorted.length - 1) * 0.1)] ?? 0;
  const peak = sorted[Math.ceil((sorted.length - 1) * 0.95)] ?? 0;
  if (peak < 1e-4 || peak - floor < peak * 0.08) return levels.map(() => 0);
  return levels.map((level) => clamp((level - floor) / (peak - floor), 0, 1));
}

export function songMapMode({
  duration,
  radio = false,
  hasSections,
  hasEnergy,
}: {
  duration: number;
  radio?: boolean;
  hasSections: boolean;
  hasEnergy: boolean;
}): TerrainMode {
  if (radio || !Number.isFinite(duration) || duration <= 0 || duration > SONG_MAP_MAX_DURATION)
    return "flat";
  if (hasSections) return hasEnergy ? "full" : "lyrics";
  return hasEnergy ? "waveform" : "flat";
}

export function buildSongMapSections(
  lyrics: readonly Line[],
  duration: number,
  offset = 0,
): SongMapSection[] {
  const lines = lyrics
    .map((line) => ({ ...line, startTime: line.startTime - offset / 1000 }))
    .filter(
      (line) =>
        Number.isFinite(line.startTime) && line.startTime * 1000 < duration && line.fullText.trim(),
    )
    .map((line) => ({
      ...line,
      // 让段落划分识别有/无明确标记的交界，不把相邻主歌并入已标副歌。
      songPart: line.songPart ?? (line.isChorus ? "chorus" : "unmarked"),
      startTime: Math.max(0, line.startTime),
      endTime: Math.max(0, line.endTime - offset / 1000),
      words:
        offset === 0
          ? line.words
          : line.words.map((word) => ({
              ...word,
              startTime: word.startTime - offset / 1000,
              endTime: word.endTime - offset / 1000,
              syllables: word.syllables?.map((syllable) => ({
                ...syllable,
                startTime: syllable.startTime - offset / 1000,
                endTime: syllable.endTime - offset / 1000,
              })),
            })),
    }))
    .sort((a, b) => a.startTime - b.startTime);
  if (!lines.length) return [];
  const drafts = draftParagraphs(buildStructureLines(lines), resolveParagraphGapThreshold(lines));
  const repeated = findRepeatedSongMapBlocks(drafts);
  const sections: SongMapSection[] = [];
  const introEnd = lines[0].startTime * 1000;
  if (introEnd >= 900) sections.push({ start: 0, end: introEnd, kind: "intro" });
  drafts.forEach(({ lines: draft }, index) => {
    const first = draft[0].line;
    const next = drafts[index + 1]?.lines[0].line.startTime;
    const start = sections.at(-1)?.end ?? 0;
    const boundary = next === undefined ? duration : next * 1000;
    const sungEnd = clamp(draft.at(-1)!.renderEndTime * 1000, start, boundary);
    const gap = boundary - sungEnd;
    const splitGap = gap >= (next === undefined ? 2800 : 4200) && sungEnd > start;
    const end = splitGap ? sungEnd : boundary;
    const part = first.songPart ?? "";
    const classified = /intro|前奏|イントロ/i.test(part)
      ? "intro"
      : /间奏|間奏/i.test(part)
        ? "break"
        : /outro|尾声|アウトロ/i.test(part)
          ? "outro"
          : classifyParagraph(draft, index, drafts.length);
    const chorusEvidence: SongMapChorusEvidence = {
      start: first.startTime * 1000,
      end: sungEnd,
      repeated: repeated.has(index),
      chorusStructure: classified === "chorus",
      conflictingStructure: hasConflictingChorusStructure(drafts[index]),
    };
    const kind =
      classified === "breath" ||
      classified === "chorus" ||
      (classified === "outro" &&
        !part.match(/outro|尾声|アウトロ/i) &&
        (drafts.length < 3 || splitGap))
        ? "verse"
        : classified;
    if (end > start) {
      const chars = draft.reduce((total, item) => total + item.line.fullText.trim().length, 0);
      const lyricDensity = chars / Math.max(1, (sungEnd - first.startTime * 1000) / 1000);
      sections.push({
        start,
        end,
        kind,
        firstLine: first.fullText.trim(),
        lyricDensity,
        chorusEvidence,
      });
    }
    if (splitGap) {
      sections.push({ start: end, end: boundary, kind: next === undefined ? "outro" : "break" });
    }
  });
  return sections;
}

export function sectionAt(sections: readonly SongMapSection[], time: number) {
  return sections.find((section) => time < section.end) ?? sections.at(-1);
}

export function songMapY(terrain: SongMapTerrain, time: number) {
  const x = timeToPixel(time, terrain.duration, SONG_MAP_WIDTH);
  const index = terrain.knots.findIndex((point) => x < point.x);
  if (index < 0) return terrain.knots.at(-1)!.y;
  const end = terrain.knots[index];
  const start = terrain.knots[index - 1] ?? end;
  return start === end ? start.y : lerp(start.y, end.y, smooth((x - start.x) / (end.x - start.x)));
}

function resolveSongMapChoruses(
  sections: readonly SongMapSection[],
  energy: readonly number[],
  duration: number,
): readonly SongMapSection[] {
  const peaks = songMapPeakWindows(energy, duration);
  const resolved = sections.map((section): SongMapSection => {
    if (!section.chorusEvidence) return section;
    const score = scoreSongMapChorus(section.chorusEvidence, peaks);
    if (score >= SONG_MAP_CHORUS_THRESHOLD) return { ...section, kind: "chorus" };
    if (score > 0) return { ...section, kind: "lift", showLabel: false };
    return section;
  });
  return resolved.some((section, i) => section !== sections[i]) ? resolved : sections;
}

function envelopeMean(values: readonly number[], start: number, end: number) {
  if (!values.length) return 0;
  const from = Math.floor(clamp(start, 0, 1) * (values.length - 1));
  const to = Math.ceil(clamp(end, 0, 1) * (values.length - 1));
  let sum = 0;
  for (let i = from; i <= to; i++) sum += values[i];
  return sum / Math.max(1, to - from + 1);
}

export function buildSongMapTerrain(
  duration: number,
  sections: readonly SongMapSection[],
  energy: readonly number[] = [],
  { radio = false, confirmChorusWithEnergy = false } = {},
): SongMapTerrain {
  const mode = songMapMode({
    duration,
    radio,
    hasSections: !!sections.length,
    hasEnergy: !!energy.length,
  });
  const hasStructure = mode === "full" || mode === "lyrics";
  const normalized = mode === "full" || mode === "waveform" ? normalizeSongMapEnergy(energy) : [];
  const resolved = hasStructure
    ? resolveSongMapChoruses(sections, confirmChorusWithEnergy ? normalized : [], duration)
    : [];
  const sung = resolved.filter((section) => section.lyricDensity !== undefined);
  const averageDensity =
    sung.reduce((sum, section) => sum + (section.lyricDensity ?? 0), 0) / Math.max(1, sung.length);
  const knots: TerrainKnot[] = [];
  const addKnot = (x: number, height: number) => {
    knots.push({ x, y: SONG_MAP_BASELINE - 66 * clamp(height, 0, 1) });
  };
  resolved.forEach((section, index) => {
    const [left, center, right] = LEVELS[section.kind];
    const before = resolved[index - 1];
    const after = resolved[index + 1];
    const start = before ? (LEVELS[before.kind][2] + left) / 2 : left;
    const end = after ? (right + LEVELS[after.kind][0]) / 2 : right;
    const density = section.lyricDensity ?? averageDensity;
    const densityDelta = averageDensity ? clamp(density / averageDensity - 1, -1, 1) : 0;
    const power = envelopeMean(normalized, section.start / duration, section.end / duration);
    const relief = center * (1 + MAX_DENSITY_RELIEF * densityDelta) + 0.07 * power;
    const crest =
      section.kind === "intro" || section.kind === "outro"
        ? clamp(relief, Math.min(start, end), Math.max(start, end))
        : section.kind === "break"
          ? Math.min(relief, start, end)
          : Math.max(relief, start, end);
    // 每段只生成中点和接缝；歌词密度改变振幅，不改变峰谷的位置。
    if (!before) addKnot(0, start);
    addKnot(timeToPixel((section.start + section.end) / 2, duration, SONG_MAP_WIDTH), crest);
    addKnot(after ? timeToPixel(section.end, duration, SONG_MAP_WIDTH) : SONG_MAP_WIDTH, end);
  });
  if (mode === "waveform") {
    for (let i = 0; i <= 10; i++) {
      const power = envelopeMean(normalized, (i - 0.5) / 10, (i + 0.5) / 10);
      addKnot((i * SONG_MAP_WIDTH) / 10, 0.17 + power * 0.56);
    }
  } else if (mode === "flat") {
    addKnot(0, 0.15);
    addKnot(SONG_MAP_WIDTH / 2, 0.185);
    addKnot(SONG_MAP_WIDTH, 0.15);
  }
  // 两个控制点分别水平对齐两端；曲线上任意 x 与光点共用同一 smoothstep。
  const ridge = knots
    .map(({ x, y }, i) => {
      if (!i) return `M${x} ${y}`;
      const prev = knots[i - 1];
      return `C${lerp(prev.x, x, 1 / 3)} ${prev.y} ${lerp(prev.x, x, 2 / 3)} ${y} ${x} ${y}`;
    })
    .join("");
  return {
    mode,
    duration,
    sections: resolved,
    knots,
    ridge,
    fill: ridge + "V" + SONG_MAP_BASELINE + "H0Z",
  };
}
