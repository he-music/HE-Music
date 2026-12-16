const HEADER_LIMIT = 64 * 1024;
const EDGE_LIMIT = 8 * 1024 * 1024;

const RIFF = 0x52494646;
const WAVE = 0x57415645;
const FMT = 0x666d7420;
const DATA = 0x64617461;

export async function readAutoMixBytes(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) return;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return data;
}

/** 大型 PCM WAV 仅读取首尾采样，不把曲目或内嵌封面整体下载到分析器。 */
export async function readAutoMixWaveEdge(
  url: string,
  fileSize: number,
  signal: AbortSignal,
  side: "head" | "tail",
  edgeSeconds: number,
  maxDuration: number,
) {
  async function readRange(start: number, size: number) {
    const end = start + size - 1;
    const response = await fetch(url, {
      signal,
      credentials: "same-origin",
      headers: { Range: `bytes=${start}-${end}` },
    });
    if (
      response.status !== 206 ||
      response.headers.get("content-range") !== `bytes ${start}-${end}/${fileSize}`
    ) {
      await response.body?.cancel().catch(() => {});
      return;
    }
    const bytes = await readAutoMixBytes(response, size);
    return bytes?.byteLength === size ? bytes : undefined;
  }

  const header = await readRange(0, HEADER_LIMIT);
  if (!header) return;
  const view = new DataView(header.buffer);
  if (view.getUint32(0) !== RIFF || view.getUint32(8) !== WAVE) return;
  const riffEnd = view.getUint32(4, true) + 8;
  if (riffEnd > fileSize) return;

  let formatOffset = 0;
  for (let offset = 12; offset + 8 <= Math.min(riffEnd, header.length);) {
    const tag = view.getUint32(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + size > riffEnd) return;
    if (tag === FMT && size >= 16 && body + 16 <= header.length) formatOffset = body;
    if (tag === DATA && formatOffset) {
      const channels = view.getUint16(formatOffset + 2, true);
      const rate = view.getUint32(formatOffset + 4, true);
      const frameSize = view.getUint16(formatOffset + 12, true);
      const bits = view.getUint16(formatOffset + 14, true);
      if (
        view.getUint16(formatOffset, true) !== 1 ||
        !channels ||
        !rate ||
        ![8, 16, 24, 32].includes(bits) ||
        frameSize !== (channels * bits) / 8 ||
        size % frameSize !== 0
      )
        return;

      const duration = size / frameSize / rate;
      if (duration <= 0 || duration > maxDuration) return;
      const frames = Math.min(Math.ceil(edgeSeconds * rate), Math.floor(EDGE_LIMIT / frameSize));
      const edgeSize = Math.min(size, frames * frameSize);
      const start = side === "head" ? body : body + size - edgeSize;
      const audio = await readRange(start, edgeSize);
      if (!audio) return;

      const clip = new Uint8Array(44 + audio.length + (audio.length % 2));
      const clipView = new DataView(clip.buffer);
      clipView.setUint32(0, RIFF);
      clipView.setUint32(4, clip.length - 8, true);
      clipView.setUint32(8, WAVE);
      clipView.setUint32(12, FMT);
      clipView.setUint32(16, 16, true);
      clip.set(header.subarray(formatOffset, formatOffset + 16), 20);
      clipView.setUint32(36, DATA);
      clipView.setUint32(40, audio.length, true);
      clip.set(audio, 44);
      return { bytes: clip.buffer, duration };
    }
    offset = body + size + (size % 2);
  }
  return undefined;
}
