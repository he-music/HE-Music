import {
  ADTS,
  AudioBufferSink,
  BufferSource,
  CustomSource,
  EncodedPacketSink,
  FLAC,
  Input,
  MATROSKA,
  MP3,
  MP4,
  OGG,
  ReadableStreamSource,
  WAVE,
  type InputAudioTrack,
} from "mediabunny";
import { isLocalMixSource, type AutoMixSide } from "./autoMixEdge";
import { readAutoMixBytes, readAutoMixWaveEdge } from "./autoMixWave";

export const analysisRate = 12_000;
const PAGE_SIZE = 512 * 1024;
const credentials = "same-origin";

// 无索引时，定位一端也可能从头扫描。在线测量最多读取半首，且按 21 秒
// 96 kHz / 24 bit 双声道 PCM 留出容器和预读余量。
function edgeByteLimit(url: string, size: number) {
  return isLocalMixSource(url) ? Infinity : Math.min(size / 2, 16 * 1024 * 1024);
}

async function mixSource(url: string, mode: AbortSignal | "localTrack") {
  const options: RequestInit =
    mode === "localTrack" ? { credentials, redirect: "error" } : { credentials, signal: mode };
  const response = await fetch(url, { ...options, headers: { Range: `bytes=0-${PAGE_SIZE - 1}` } });
  if (!response.ok || !response.body || (response.status !== 206 && !isLocalMixSource(url))) {
    await response.body?.cancel();
    return;
  }
  const size = Number(response.headers.get("content-range")?.split("/")[1]);
  if (response.status !== 206)
    return new ReadableStreamSource(response.body, { maxCacheSize: 2 * 1024 * 1024 });
  const header = await readAutoMixBytes(response, PAGE_SIZE);
  if (!header) return;
  if (header.length === size) return new BufferSource(header);
  if (!size) return;
  let remaining = mode === "localTrack" ? Infinity : edgeByteLimit(url, size) - header.length;
  let page = header;
  let offset = 0;
  return new CustomSource({
    getSize: () => size,
    prefetchProfile: mode === "localTrack" ? "fileSystem" : "network",
    maxCacheSize: 2 * 1024 * 1024,
    // 预读可能先于解码器触及预算。只有实际请求该区间时才让测量失败。
    handleUnhandledError: () => undefined,
    async read(start, end) {
      if (start >= offset && end <= offset + page.length)
        return page.subarray(start - offset, end - offset);
      // 本地网关顺序解码时合并小范围读取，在线首尾不额外预取。
      const limit = mode === "localTrack" ? Math.min(size, Math.max(start + PAGE_SIZE, end)) : end;
      if (limit - start > remaining) throw new Error("超出首尾分析读取范围");
      remaining -= limit - start;
      const part = await fetch(url, {
        ...options,
        headers: { Range: `bytes=${start}-${limit - 1}` },
      });
      if (part.status !== 206 || !part.body) {
        await part.body?.cancel();
        throw new Error("无法读取音频片段");
      }
      if (limit === end) return part.body;
      const bytes = await readAutoMixBytes(part, limit - start);
      if (!bytes) throw new Error("无法读取音频片段");
      page = bytes;
      offset = start;
      return page.subarray(0, end - start);
    },
  });
}

// FLAC 帧头的变长采样编号后可能附带块长和采样率，用 CRC-8 排除音频中的伪同步字。
function isFlacFrame(data: Uint8Array, i: number) {
  if (data[i] !== 0xff || (data[i + 1] & 0xfe) !== 0xf8 || data[i + 3] & 1) return false;
  const block = data[i + 2] >> 4;
  const rate = data[i + 2] & 15;
  const digits = Math.clz32((~data[i + 4] & 255) << 24);
  if (!block || rate === 15 || digits === 1 || digits > 7) return false;
  const end =
    i +
    4 +
    Math.max(1, digits) +
    (block === 6 ? 1 : block === 7 ? 2 : 0) +
    (rate === 12 ? 1 : rate > 12 ? 2 : 0);
  let crc = 0;
  for (; i < end; i++) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 128 ? 7 : 0)) & 255;
  }
  return crc === data[end];
}

// Mediabunny 逐帧建立 FLAC 索引。把 STREAMINFO 和最后一段完整帧拼成独立输入，免去从头扫描。
async function flacTail(
  url: string,
  size: number,
  track: InputAudioTrack,
  seconds: number,
  signal: AbortSignal,
) {
  const config = await track.getDecoderConfig();
  const header = config?.description;
  if (!config || !(header instanceof Uint8Array)) return;
  const view = new DataView(header.buffer, header.byteOffset);
  const block = view.getUint16(8);
  const frame = view.getUint32(14) & 0xffffff;
  if (!block || !frame) return;
  const bytes = (Math.ceil((seconds * config.sampleRate) / block) + 2) * frame;
  if (bytes >= size || bytes > edgeByteLimit(url, size)) return;
  const response = await fetch(url, {
    signal,
    credentials,
    headers: { Range: `bytes=${size - bytes}-${size - 1}` },
  });
  if (response.status !== 206) {
    await response.body?.cancel();
    return;
  }
  const data = await readAutoMixBytes(response, bytes);
  if (!data || data.length !== bytes) return;
  const start = data.findIndex((_, i) => isFlacFrame(data, i));
  if (start < 0) return;
  const clip = new Uint8Array(header.length + data.length - start);
  clip.set(header);
  clip.set(data.subarray(start), header.length);
  return new Input({ formats: [FLAC], source: new BufferSource(clip) });
}

// 按时间戳对齐每个解码块，只保留分析窗口的低采样率 PCM，避免保留整曲原始声道。
async function samples(track: InputAudioTrack, start: number, end: number, signal: AbortSignal) {
  if (!(await track.canDecode())) {
    // 不支持 WebCodecs 的浏览器只给 Web Audio 传入窗口内的独立音频帧。
    const config = await track.getDecoderConfig();
    const chunks: BlobPart[] = [];
    if (config?.codec === "flac" && config.description instanceof Uint8Array) {
      const header = config.description.slice();
      header[21] &= 0xf0;
      header.fill(0, 22);
      chunks.push(header);
    } else if (config?.codec !== "mp3") return;
    const sink = new EncodedPacketSink(track);
    const first = await sink.getPacket(start);
    if (!first) return;
    for await (const packet of sink.packets(first)) {
      signal.throwIfAborted();
      if (packet.timestamp >= end) break;
      chunks.push(packet.data.slice());
    }
    const bytes = await new Blob(chunks).arrayBuffer();
    signal.throwIfAborted();
    return new OfflineAudioContext(1, 1, analysisRate).decodeAudioData(bytes);
  }
  const sink = new AudioBufferSink(track);
  const output = new AudioBuffer({
    numberOfChannels: await track.getNumberOfChannels(),
    sampleRate: analysisRate,
    length: Math.ceil((end - start) * analysisRate),
  });
  for await (const { buffer, timestamp } of sink.buffers(start, end)) {
    signal.throwIfAborted();
    const ratio = buffer.sampleRate / analysisRate;
    const offset = (timestamp - start) * analysisRate;
    const from = Math.max(0, Math.round(offset));
    const to = Math.min(output.length, Math.round(offset + buffer.length / ratio));
    for (let channel = 0; channel < output.numberOfChannels; channel++) {
      const source = buffer.getChannelData(channel);
      const target = output.getChannelData(channel);
      for (let i = from; i < to; i++) {
        const a = Math.max(0, Math.round((i - offset) * ratio));
        const b = Math.min(buffer.length, Math.max(a + 1, Math.round((i + 1 - offset) * ratio)));
        let sum = 0;
        for (let j = a; j < b; j++) sum += source[j];
        target[i] = sum / (b - a);
      }
    }
  }
  return output;
}

export async function openMixInput(url: string, mode: AbortSignal | "localTrack") {
  const source = await mixSource(url, mode);
  if (!source) return;
  if (mode !== "localTrack") mode.throwIfAborted();
  return new Input({ source, formats: [FLAC, MP3, MP4, OGG, WAVE, ADTS, MATROSKA] });
}

export async function decodeMixEdge(
  url: string,
  side: AutoMixSide,
  seconds: number,
  signal: AbortSignal,
) {
  const input = await openMixInput(url, signal);
  if (!input) return;
  const source = input.source;
  let tail: Input | undefined;
  const dispose = () => {
    input.dispose();
    tail?.dispose();
  };
  signal.addEventListener("abort", dispose, { once: true });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return;
    const first = await track.getFirstTimestamp();
    const end = (await track.getDurationFromMetadata()) ?? (await track.computeDuration());
    const duration = end - first;
    if (!(duration > 0)) return;
    const format = await input.getFormat();
    if (format === WAVE && !(await track.canDecode())) {
      const size = await source.getSize();
      const clip = await readAutoMixWaveEdge(url, size, signal, side, seconds, Infinity);
      if (clip)
        return {
          buffer: await new OfflineAudioContext(1, 1, analysisRate).decodeAudioData(clip.bytes),
          duration,
        };
      return;
    }
    if (format === FLAC && side === "tail" && duration > seconds) {
      const size = await source.getSizeOrNull();
      if (size) tail = await flacTail(url, size, track, seconds, signal);
      const part = await tail?.getPrimaryAudioTrack();
      if (part) {
        const length = await part.computeDuration();
        if (length >= seconds) {
          const buffer = await samples(part, length - seconds, length, signal);
          return buffer && { buffer, duration };
        }
      }
    }
    const start = side === "head" ? first : Math.max(first, end - seconds);
    const buffer = await samples(track, start, Math.min(start + seconds, end), signal);
    return buffer && { buffer, duration };
  } finally {
    signal.removeEventListener("abort", dispose);
    dispose();
  }
}
