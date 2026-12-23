import { mygoGatewayOrigin } from "./gateway";
import type { ReplayGain } from "@/core/audio-player/replayGain";

import type { AudioFormatMapping } from "@/types/main.hemusic";
export type { AudioFormatMapping } from "@/types/main.hemusic";

export interface SongAudioSource {
  readonly url: string;
  readonly audio_params?: string;
  readonly format: string;
  readonly replay_gain?: ReplayGain;
}

export function audioOutputFormat(
  format: string,
  mappings: readonly AudioFormatMapping[] = [],
): string {
  const normalized = format.toLowerCase();
  return (
    mappings
      .find((mapping) => mapping.format.toLowerCase() === normalized)
      ?.output_format.toLowerCase() ?? normalized
  );
}

/** 透传主服务准备的执行参数，解密分支不依赖音乐平台。 */
export function resolveSongAudioSource(source: SongAudioSource): SongAudioSource {
  const gateway = mygoGatewayOrigin();
  if (!gateway || !source.url) return source;
  if (!source.audio_params) {
    if ("key" in source && source.key) throw new Error("Audio parameters require a newer server");
    return source;
  }
  if (source.audio_params.length > 16 * 1024 || !/^[A-Za-z0-9_-]+$/.test(source.audio_params)) {
    throw new Error("Invalid audio parameters");
  }
  const target = new URL(source.url);
  if (!/^https?:$/.test(target.protocol) || target.username || target.password || target.hash) {
    throw new Error("Invalid encrypted audio URL");
  }
  const format = source.format.toLowerCase();
  const params = new URLSearchParams({
    url: target.href,
    audio_params: source.audio_params,
    format,
  });
  return {
    url: `${gateway}/__audio?${params}`,
    format,
    ...(source.replay_gain ? { replay_gain: source.replay_gain } : {}),
  };
}

export type AudioDecryption = "local" | "server" | null;

/** 识别当前音源的解密路径，普通代理和本地文件不属于解密服务。 */
export function getAudioDecryption(value: string): AudioDecryption {
  const gateway = mygoGatewayOrigin();
  const proxyPrefix = `${gateway}/__proxy/`;
  const target = gateway && value.startsWith(proxyPrefix) ? value.slice(proxyPrefix.length) : value;
  try {
    const url = new URL(target);
    if (!url.searchParams.get("audio_params")) return null;
    if (gateway && target.startsWith(`${gateway}/__audio?`)) return "local";
    return "server";
  } catch {
    return null;
  }
}
