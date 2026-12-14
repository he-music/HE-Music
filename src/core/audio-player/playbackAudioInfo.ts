import type { Info } from "@/platform/mygo.bindings";

/** 当前音源的观测数据，不含请求的音质档位。 */
export interface PlaybackAudioInfo {
  readonly codec: string;
  readonly bitrateKbps?: number;
  readonly sampleRateHz?: number;
  readonly bitsPerSample?: number;
  readonly approximate?: boolean;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function localPlaybackAudioInfo(info: Info): PlaybackAudioInfo | undefined {
  return parseLocalPlaybackAudioInfo({
    codec: info.Codec,
    bitrateKbps: info.BitrateKbps,
    sampleRateHz: info.SampleRateHz,
    bitsPerSample: info.BitsPerSample,
  });
}

/** 拖入文件的元数据会随队列保存，读取时仍校验其结构。 */
export function parseLocalPlaybackAudioInfo(info: unknown): PlaybackAudioInfo | undefined {
  if (!info || typeof info !== "object") return;
  const codec = "codec" in info && typeof info.codec === "string" ? info.codec.trim() : "";
  const bitrateKbps = "bitrateKbps" in info ? positive(info.bitrateKbps) : undefined;
  const sampleRateHz = "sampleRateHz" in info ? positive(info.sampleRateHz) : undefined;
  const bitsPerSample = "bitsPerSample" in info ? positive(info.bitsPerSample) : undefined;
  if (!codec && !bitrateKbps && !sampleRateHz && !bitsPerSample) return;
  return { codec, bitrateKbps, sampleRateHz, bitsPerSample };
}

export function formatPlaybackAudioInfo(info: PlaybackAudioInfo, locale: string) {
  const rawCodec = info.codec.trim().toUpperCase();
  const codec = /^PCM_[SUF]\d+(?:(?:LE|BE)(?:_PLANAR)?)?$/.test(rawCodec) ? "PCM" : rawCodec;
  const bitrate = positive(info.bitrateKbps);
  const sampleRate = positive(info.sampleRateHz);
  const bitDepth = positive(info.bitsPerSample);
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const label = [
    codec,
    bitrate && bitrate >= 0.5 ? `${info.approximate ? "≈" : ""}${number.format(bitrate)} kbps` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const sampleRateFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const tip = [
    label,
    bitDepth ? `${number.format(bitDepth)}-bit` : "",
    sampleRate ? `${sampleRateFormat.format(sampleRate / 1000)} kHz` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return { label, tip };
}
