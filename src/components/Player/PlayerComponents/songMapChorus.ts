import type { ParagraphDraft } from "@/components/LyricPV/vendor/components/visualizer/paragraphStructure";

interface Interval {
  readonly start: number;
  readonly end: number;
}

export interface SongMapChorusEvidence extends Interval {
  readonly repeated: boolean;
  readonly chorusStructure: boolean;
  readonly conflictingStructure: boolean;
}

export const SONG_MAP_CHORUS_THRESHOLD = 6;
const WEIGHTS = { repeat: 4, energy: 2, structure: 6 } as const;
const MIN_PEAK_MS = 1200;
const NON_CHORUS_PART =
  /(?:pre|post|non)[\s_-]*chorus|(?:预|前|后|非)副歌|verse|主歌|bridge|ブリッジ|break|间奏|間奏|intro|前奏|イントロ|outro|尾声|アウトロ|instrumental/i;

/** 已知非副歌的结构标记优先，尤其是会被宽泛 chorus 匹配命中的 pre-chorus。 */
export function hasConflictingChorusStructure({ lines }: ParagraphDraft) {
  return lines.some(({ line }) => NON_CHORUS_PART.test(line.songPart ?? ""));
}

/** 比较完整段落，不把重复的一句、段落中的片段或紧邻回声当成重复块。 */
export function findRepeatedSongMapBlocks(drafts: readonly ParagraphDraft[]): Set<number> {
  const byText = new Map<string, { index: number; end: number }>();
  const repeated = new Set<number>();
  drafts.forEach((draft, index) => {
    if (hasConflictingChorusStructure(draft)) return;
    const { lines } = draft;
    const parts = lines.map(({ line }) =>
      line.fullText
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, ""),
    );
    if (parts.some((part) => part.length < 3) || new Set(parts).size < 2) return;
    if (lines.some((line, i) => i > 0 && line.line.startTime - lines[i - 1].renderEndTime > 4.5))
      return;
    const key = parts.join(":");
    const start = lines[0].line.startTime;
    const end = lines.at(-1)!.renderEndTime;
    const first = byText.get(key);
    if (!first) {
      byText.set(key, { index, end });
    } else if (start - first.end >= 6) {
      repeated.add(first.index).add(index);
    }
  });
  return repeated;
}

/** 输入是 AutoMix 等宽功率窗经过归一化后的包络；忽略孤立瞬态。 */
export function songMapPeakWindows(energy: readonly number[], duration: number): Interval[] {
  if (!energy.length || !Number.isFinite(duration) || duration <= 0) return [];
  const bin = duration / energy.length;
  const peaks: Interval[] = [];
  let from = -1;
  for (let i = 0; i <= energy.length; i++) {
    if (energy[i] >= 0.72) {
      if (from < 0) from = i;
    } else if (from >= 0) {
      if (i - from >= 2 && (i - from) * bin >= MIN_PEAK_MS)
        peaks.push({ start: from * bin, end: i * bin });
      from = -1;
    }
  }
  return peaks;
}

export function scoreSongMapChorus(evidence: SongMapChorusEvidence, peaks: readonly Interval[]) {
  if (evidence.conflictingStructure) return 0;
  const width = evidence.end - evidence.start;
  const needed = Math.max(MIN_PEAK_MS, width * 0.3);
  const peak =
    evidence.repeated &&
    peaks.some(
      ({ start, end }) => Math.min(evidence.end, end) - Math.max(evidence.start, start) >= needed,
    );
  return (
    (evidence.repeated ? WEIGHTS.repeat : 0) +
    (peak ? WEIGHTS.energy : 0) +
    (evidence.chorusStructure ? WEIGHTS.structure : 0)
  );
}
