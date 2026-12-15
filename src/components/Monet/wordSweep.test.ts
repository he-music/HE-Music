import { describe, expect, it } from "vitest";
import {
  groupMonetSweeps,
  monetSweepMask,
  resolveMonetSweepCenter,
  type SweepWord,
} from "./wordSweep";

const first: SweepWord = {
  start: 51.25,
  end: 51.44,
  offsets: [0, 40],
  timings: [{ char: "当", startTime: 51.25, endTime: 51.44 }],
  left: 0,
  top: 0,
  width: 40,
  rtl: false,
  softness: 16,
};
const second: SweepWord = {
  ...first,
  start: 51.44,
  end: 51.76,
  timings: [{ char: "我", startTime: 51.44, endTime: 51.76 }],
  left: 40,
};

describe("莫奈逐字扫光", () => {
  it("让相接两字在交界前后共用一道渐变", () => {
    const [sweep] = groupMonetSweeps([first, second]);
    const center = resolveMonetSweepCenter(51.44, sweep);
    expect(center).toBe(40);
    expect(resolveMonetSweepCenter(51.439, sweep)).toBeCloseTo(39.75, 2);
    expect(resolveMonetSweepCenter(51.441, sweep)).toBeCloseTo(40.15, 2);
    expect(monetSweepMask(center, 40, 16, false)).toContain("#000 32px, rgba(0,0,0,0.34) 48px");
    expect(monetSweepMask(center - 40, 40, 16, false)).toContain("#000 -8px, rgba(0,0,0,0.34) 8px");
    expect(resolveMonetSweepCenter(51.76, sweep)).toBe(88);
    expect(resolveMonetSweepCenter(51.25, sweep)).toBe(-8);
  });

  it("遇到换行、实际停顿或方向变化时重新起扫", () => {
    expect(groupMonetSweeps([first, { ...second, top: 40 }])).toHaveLength(2);
    expect(groupMonetSweeps([first, { ...second, start: 51.5 }])).toHaveLength(2);
    expect(groupMonetSweeps([first, { ...second, rtl: true }])).toHaveLength(2);
  });

  it("按从右到左的视觉顺序接续扫光", () => {
    const [sweep] = groupMonetSweeps([
      { ...first, left: 40, rtl: true },
      { ...second, left: 0, rtl: true },
    ]);
    expect(sweep).toHaveLength(2);
    expect(monetSweepMask(resolveMonetSweepCenter(51.44, sweep), 40, 16, true)).toContain("270deg");
  });
});
