import { afterEach, describe, expect, it, vi } from "vitest";
import { readAutoMixWaveEdge } from "./autoMixWave";

const sampleRate = 48_000;
const frameSize = 6;
const duration = 100;
const dataStart = 54;
const dataEnd = dataStart + sampleRate * frameSize * duration;
const fileSize = dataEnd + 512_000;
const clipSeconds = 5;
const clipSize = sampleRate * frameSize * clipSeconds;

function waveHeader() {
  const bytes = new Uint8Array(64 * 1024);
  const view = new DataView(bytes.buffer);
  const tag = (name: string, offset: number) => bytes.set(new TextEncoder().encode(name), offset);
  tag("RIFF", 0);
  view.setUint32(4, fileSize - 8, true);
  tag("WAVEfmt ", 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frameSize, true);
  view.setUint16(32, frameSize, true);
  view.setUint16(34, 24, true);
  tag("JUNK", 36);
  view.setUint32(40, 1, true);
  tag("data", 46);
  view.setUint32(50, dataEnd - dataStart, true);
  return bytes;
}

describe("AutoMix 大型 WAV 分段读取", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    { side: "head", offset: dataStart, sample: 1 },
    { side: "tail", offset: dataEnd - clipSize, sample: 2 },
  ] as const)("只读取文件头和所需的 $side 采样", async ({ side, offset, sample }) => {
    const ranges: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, options: { headers: { Range: string } }) => {
        const range = options.headers.Range;
        ranges.push(range);
        const [start, end] = range.slice(6).split("-").map(Number);
        const data =
          start === 0
            ? waveHeader()
            : new Uint8Array(end - start + 1).fill(start === dataStart ? 1 : 2);
        return new Response(data, {
          status: 206,
          headers: { "Content-Range": `bytes ${start}-${end}/${fileSize}` },
        });
      }),
    );
    const result = await readAutoMixWaveEdge(
      "https://audio.test/track.wav",
      fileSize,
      new AbortController().signal,
      side,
      clipSeconds,
      360,
    );
    expect(ranges).toEqual(["bytes=0-65535", `bytes=${offset}-${offset + clipSize - 1}`]);
    expect(result?.duration).toBe(duration);
    expect(result?.bytes.byteLength).toBe(44 + clipSize);
    if (!result) throw new Error("未得到 WAV 片段");
    expect(new DataView(result.bytes).getUint32(40, true)).toBe(clipSize);
    expect(new DataView(result.bytes).getUint16(34, true)).toBe(24);
    expect(new DataView(result.bytes).getUint8(44)).toBe(sample);
  });

  it("服务器忽略 Range 时取消响应，不读回整首 WAV", async () => {
    const cancel = vi.fn();
    const fetch = vi.fn(() => new Response(new ReadableStream({ cancel })));
    vi.stubGlobal("fetch", fetch);
    await expect(
      readAutoMixWaveEdge(
        "https://audio.test/track.wav",
        fileSize,
        new AbortController().signal,
        "tail",
        5,
        360,
      ),
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
