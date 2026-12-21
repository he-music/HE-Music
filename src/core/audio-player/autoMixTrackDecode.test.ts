import { afterEach, expect, it, vi } from "vitest";
import { decodeMixTrack } from "./autoMixTrackDecode";
import * as track from "./autoMixTrack";

function stereoWave(seconds: number) {
  const rate = 24_000;
  const size = rate * seconds * 4;
  const bytes = new Uint8Array(44 + size);
  const view = new DataView(bytes.buffer);
  const tag = (name: string, offset: number) => bytes.set(new TextEncoder().encode(name), offset);
  tag("RIFF", 0);
  view.setUint32(4, size + 36, true);
  tag("WAVEfmt ", 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  tag("data", 36);
  view.setUint32(40, size, true);
  // 只有右声道，首尾各 1、2 秒静音，第二块开始电平加倍。
  for (let i = rate; i < (seconds - 2) * rate; i++) {
    view.setInt16(46 + i * 4, i < rate * 20 ? 8192 : 16384, true);
  }
  return bytes;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("真实立体声 WAV 顺序读一次，按 20 秒降采样混合，环形窗保留精确首尾", async () => {
  const bytes = stereoWave(45.125);
  const reads: number[][] = [];
  vi.stubGlobal("fetch", (_: string, { headers }: RequestInit) => {
    const range = new Headers(headers).get("range")!;
    const [start, last] = range.slice(6).split("-").map(Number);
    const end = Math.min(bytes.length, last + 1);
    reads.push([start, end]);
    return new Response(bytes.slice(start, end), {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end - 1}/${bytes.length}` },
    });
  });
  const measure = vi.spyOn(track, "measureTrackChunk");
  const build = vi.spyOn(track, "buildTrackProfile");
  const result = await decodeMixTrack("blob:stereo");
  expect(result?.head?.duration).toBeCloseTo(45.125);
  expect(result?.head?.trim).toBeCloseTo(0.95);
  expect(result?.tail?.trim).toBeCloseTo(1.95);
  expect(result?.tail?.power[0]).toBeCloseTo(0.25);
  expect(measure.mock.calls.map(([chunk]) => chunk.length)).toEqual([240000, 240000, 61500]);
  const features = build.mock.calls[0][0];
  expect(features.length).toBe(Math.floor(45.125 * 50) * 3);
  expect(features[50 * 3]).toBeCloseTo(0.125 ** 2);
  expect(features[20 * 50 * 3]).toBeCloseTo(0.25 ** 2);
  expect(features.at(-1)).toBe(0);
  expect(result?.energy?.durationMs).toBeCloseTo(45_125);
  expect(result?.energy?.power).toHaveLength(226);
  expect(result?.energy?.power[25]).toBeCloseTo(0.125 ** 2);
  expect(result?.energy?.power[125]).toBeCloseTo(0.25 ** 2);
  expect(result?.energy?.power.at(-1)).toBe(0);
  expect(reads.length).toBeLessThanOrEqual(Math.ceil(bytes.length / (512 * 1024)));
  expect(reads.reduce((sum, [start, end]) => sum + end - start, 0)).toBe(bytes.length);
});

it("地图分析用本地 WAV 元数据跳过超长音频，不读取完整音轨", async () => {
  const header = stereoWave(1).slice(0, 44);
  const length = 4 * 24_000 * 3600 + header.length;
  const view = new DataView(header.buffer);
  view.setUint32(4, length - 8, true);
  view.setUint32(40, length - 44, true);
  let bytesRead = 0;
  vi.stubGlobal("fetch", (_: string, { headers }: RequestInit) => {
    const match = /^bytes=(\d+)-(\d+)$/.exec(new Headers(headers).get("range") ?? "")!;
    const from = Number(match[1]);
    const to = Math.min(Number(match[2]), length - 1);
    const bytes = new Uint8Array(to - from + 1);
    if (from < header.length) bytes.set(header.slice(from, Math.min(header.length, to + 1)));
    bytesRead += bytes.length;
    return new Response(bytes, {
      status: 206,
      headers: { "Content-Range": "bytes " + from + "-" + to + "/" + length },
    });
  });
  const measure = vi.spyOn(track, "measureTrackChunk");
  expect(await decodeMixTrack("blob:one-hour", true)).toBeUndefined();
  expect(measure).not.toHaveBeenCalled();
  expect(bytesRead).toBeLessThanOrEqual(1024 * 1024);
});
