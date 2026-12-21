import { EncodedPacketSink } from "mediabunny";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeMixEdge, openMixInput } from "./autoMixDecode";

// 48 kHz、双声道、每帧 4608 个采样。复用静音帧构造按需响应，测试不分配整曲。
// ffmpeg 生成的 6 个连续静音帧。
const framesData = Buffer.from(
  "//haGADWAAAAAAAABmb/+FoYAdEAAAAAAACRE//4WhgC2AAAAAAAAKiJ//haGAPfAAAAAAAAP/z/+FoYBMoAAAAAAADbvf/4WhgFzQAAAAAAAEzI",
  "base64",
);
const frameBytes = 14;
function flacSource(frames: number) {
  const header = new Uint8Array(42);
  header.set(Buffer.from("664c6143800000221200120000000e00000e0bb802f0", "hex"));
  const info = new DataView(header.buffer);
  header[21] |= Math.floor((frames * 4608) / 2 ** 32);
  info.setUint32(22, frames * 4608);
  const size = header.length + frames * frameBytes;
  const ranges: number[][] = [];
  vi.stubGlobal("fetch", (_url: string, { headers }: { headers: { Range: string } }) => {
    const [start, requested] = headers.Range.slice(6).split("-").map(Number);
    const end = Math.min(requested, size - 1);
    ranges.push([start, end]);
    const data = new Uint8Array(end - start + 1);
    if (start === 0) {
      data.set(header);
      data.set(framesData, header.length);
    } else {
      data.set(framesData.subarray(framesData.length - data.length));
    }
    return new Response(data, {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end}/${size}` },
    });
  });
  return { size, ranges };
}

afterEach(() => vi.unstubAllGlobals());
describe("decodeMixEdge", () => {
  it("在线音源忽略 Range 时立即取消响应，不为片尾读取整首", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
    const result = await decodeMixEdge(
      "https://example.org/audio",
      "tail",
      21,
      new AbortController().signal,
    );
    expect(result).toBeUndefined();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([2, 40])("在线 WAV 顺序扫描受文件比例和固定预算约束：%s MiB", async (mb) => {
    const size = mb * 1024 * 1024;
    let read = 0;
    vi.stubGlobal("fetch", (_url: string, { headers }: RequestInit) => {
      const [start, last] = new Headers(headers).get("range")!.slice(6).split("-").map(Number);
      const end = Math.min(size, last + 1);
      const bytes = new Uint8Array(end - start);
      if (!start) {
        bytes.set(
          Buffer.from(
            "524946460000000057415645666d7420100000000100020080bb000000ee0200040010006461746100000000",
            "hex",
          ),
        );
        const view = new DataView(bytes.buffer);
        view.setUint32(4, size - 8, true);
        view.setUint32(40, size - 44, true);
      }
      read += bytes.length;
      return new Response(bytes, {
        status: 206,
        headers: { "Content-Range": `bytes ${start}-${end - 1}/${size}` },
      });
    });
    const input = await openMixInput("https://example.org/audio", new AbortController().signal);
    try {
      const track = await input!.getPrimaryAudioTrack();
      const scan = async () => {
        for await (const packet of new EncodedPacketSink(track!).packets()) void packet;
      };
      await expect(scan()).rejects.toThrow("超出首尾分析读取范围");
      expect(read).toBeLessThanOrEqual(Math.min(size / 2, 16 * 1024 * 1024));
    } finally {
      input?.dispose();
    }
  });

  it.each(["head", "tail"] as const)("无 WebCodecs 时只解码大 FLAC 的 %s 窗口", async (side) => {
    const { size, ranges } = flacSource(1_300_000);
    const decode = vi
      .fn<(data: ArrayBuffer) => Promise<{ sampleRate: number }>>()
      .mockResolvedValue({ sampleRate: 12000 });
    vi.stubGlobal("AudioDecoder", undefined);
    vi.stubGlobal(
      "OfflineAudioContext",
      class {
        decodeAudioData = decode;
      },
    );
    const result = await decodeMixEdge("track.flac", side, 0.3, new AbortController().signal);
    expect(result?.duration).toBeCloseTo(124800);
    expect(decode).toHaveBeenCalledOnce();
    expect(decode.mock.calls[0][0].byteLength).toBe(42 + Math.ceil(0.3 / 0.096) * frameBytes);
    expect(ranges.length).toBe(side === "tail" ? 2 : 1);
    if (side === "tail") expect(ranges[1][0]).toBeGreaterThan(size - 4096);
  });
});
