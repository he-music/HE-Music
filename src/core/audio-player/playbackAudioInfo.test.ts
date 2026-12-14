import { expect, it } from "vitest";
import { formatPlaybackAudioInfo, parseLocalPlaybackAudioInfo } from "./playbackAudioInfo";

it("只给包级估算值添加约等号，采样率和位深放在提示中", () => {
  expect(
    formatPlaybackAudioInfo({ codec: " aac ", bitrateKbps: 255.8, approximate: true }, "zh-CN"),
  ).toEqual({ label: "AAC · ≈256 kbps", tip: "AAC · ≈256 kbps" });
  expect(
    formatPlaybackAudioInfo(
      { codec: "flac", bitrateKbps: 1420, bitsPerSample: 24, sampleRateHz: 96000 },
      "zh-CN",
    ),
  ).toEqual({ label: "FLAC · 1,420 kbps", tip: "FLAC · 1,420 kbps · 24-bit · 96 kHz" });
});

it("没有有效码率时仅展示已知格式，不用占位码率或音质档位补位", () => {
  const metadata = parseLocalPlaybackAudioInfo({ codec: "flac", bitrateKbps: -1, quality: "SQ" });
  expect(metadata && formatPlaybackAudioInfo(metadata, "zh-CN").label).toBe("FLAC");
  expect(parseLocalPlaybackAudioInfo({ quality: "SQ", bitrateKbps: "320" })).toBeUndefined();
  expect(formatPlaybackAudioInfo({ codec: "", bitrateKbps: 0 }, "zh-CN").label).toBe("");
});

it("统一展示在线 PCM 解码器名称，只在提示中展示测得的位深", () => {
  expect(
    formatPlaybackAudioInfo(
      { codec: "pcm_s24le", bitrateKbps: 2117, bitsPerSample: 24, sampleRateHz: 44100 },
      "zh-CN",
    ),
  ).toEqual({ label: "PCM · 2,117 kbps", tip: "PCM · 2,117 kbps · 24-bit · 44.1 kHz" });
});
