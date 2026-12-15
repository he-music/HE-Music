import { resolveMonetFillWidth } from "@/components/LyricDom/vendor/components/visualizer/monet/monetLyricMotion";
import type { GraphemeTiming } from "@/components/LyricPV/vendor/utils/lyrics/graphemeTiming";

export interface SweepWord {
  start: number;
  end: number;
  offsets: number[];
  timings: GraphemeTiming[];
  left: number;
  top: number;
  width: number;
  rtl: boolean;
  softness: number;
}

function sharesSweep(previous: SweepWord, word: SweepWord) {
  const gap = word.rtl
    ? previous.left - (word.left + word.width)
    : word.left - (previous.left + previous.width);
  return (
    previous.top === word.top &&
    previous.rtl === word.rtl &&
    // offsetLeft / offsetWidth are rounded independently by the browser.
    Math.abs(gap) <= 1 &&
    Math.abs(previous.end - word.start) < 0.000001 &&
    previous.end > previous.start &&
    word.end > word.start &&
    previous.width > 0 &&
    word.width > 0
  );
}

export function groupMonetSweeps<T extends SweepWord>(words: T[]) {
  const groups: T[][] = [];
  for (const word of words) {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    if (group && previous && sharesSweep(previous, word)) group.push(word);
    else groups.push([word]);
  }
  return groups;
}

export function resolveMonetSweepCenter(time: number, words: SweepWord[]) {
  const halfSoftness = words[0].softness / 2;
  let offset = 0;
  for (const [index, word] of words.entries()) {
    if (time >= word.end) {
      offset += word.width;
      continue;
    }
    const width = word.offsets.at(-1) ?? 0;
    const filled = resolveMonetFillWidth(time, word.start, word.end, word.offsets, word.timings);
    const progress = width > 0 ? filled / width : 0;
    const head = index === 0 ? -(1 - progress) * halfSoftness : 0;
    const tail = index === words.length - 1 ? progress * halfSoftness : 0;
    return offset + word.width * progress + head + tail;
  }
  return offset + halfSoftness;
}

export function monetSweepMask(center: number, width: number, softness: number, rtl: boolean) {
  const solid = center - softness / 2;
  const clear = center + softness / 2;
  if (solid >= width) return "none";
  const dim = "rgba(0,0,0,0.34)";
  if (clear <= 0) return `linear-gradient(${dim}, ${dim})`;
  return `linear-gradient(${rtl ? 270 : 90}deg, #000 ${solid}px, ${dim} ${clear}px)`;
}
