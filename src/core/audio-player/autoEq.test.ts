import { describe, expect, it } from "vitest";
import { autoEqMaxFileSize, isAutoEqProfile, parseAutoEq } from "./autoEq";

const peak = "Filter 2: ON PK Fc 8445.5 Hz Gain 3.3 dB Q 1.61";

describe("AutoEq 参数导入", () => {
  it("保留 AutoEq 导出的前级、中心频率、增益和 Q", () => {
    const text = [
      "\uFEFFPreamp: -6.30 dB",
      "# Calibration",
      "Filter 1: ON LSC Fc 105.0 Hz Gain +6.5 dB Q 0.70",
      peak,
      "Filter 3: OFF PK Fc 2000 Hz Gain 1 dB Q 1",
      "Filter 4: ON HSC Fc 10000 Hz Gain -3.1 dB Q .85 # optional",
    ].join("\r\n");
    const result = parseAutoEq(text, "My Headphones ParametricEQ.txt");
    expect(result).toEqual({
      profile: {
        name: "My Headphones",
        preampDb: -6.3,
        filters: [
          { type: "LSC", frequency: 105, gain: 6.5, q: 0.7 },
          { type: "PK", frequency: 8445.5, gain: 3.3, q: 1.61 },
          { type: "HSC", frequency: 10000, gain: -3.1, q: 0.85 },
        ],
      },
    });
    expect("profile" in result && isAutoEqProfile(result.profile)).toBe(true);
  });

  it.each([
    ["Filter 6: OFF HSC Fc 5000 Hz Gain -2 dB Q 0.8", { error: "empty" }],
    ["Include: options.txt", { error: "invalid", line: 1 }],
    ["Filter 1: ON LP Fc 200 Hz", { error: "unsupported", line: 1 }],
    ["Filter 1: ON PK Fc 200 Hz Gain 4 dB", { error: "invalid", line: 1 }],
    ["Filter 1: ON PK Fc 200 Hz Gain 4 dB Q 0", { error: "out_of_range", line: 1 }],
    ["Preamp: 500 dB", { error: "out_of_range", line: 1 }],
    ["Preamp: 0 dB\nPreamp: 1 dB", { error: "invalid", line: 2 }],
    [Array(33).fill(peak).join("\n"), { error: "out_of_range", line: 33 }],
    [" ".repeat(autoEqMaxFileSize + 1), { error: "too_large" }],
  ])("拒绝无效文件：%.30s", (text, error) => {
    expect(parseAutoEq(text, "Invalid.txt")).toEqual(error);
  });
});
