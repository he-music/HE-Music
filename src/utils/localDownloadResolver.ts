import {
  validDownloadHTTPURL,
  type LocalDownloadResolver,
  type DownloadMetadata,
} from "@/platform/download/localDownloadSession";
import { validLocalDownloadFormat } from "@/platform/download/localDownloadPersistence";
import { audioOutputFormat } from "@/platform/audioSource";
import { DownloadPreparationError } from "@/platform/download/localDownloadDiagnostics";
import { toLineDownloadLyrics } from "./downloadLyrics";
import { songDetail, songLyric, songUrl } from "@/api/song";
import { parseReplayGain } from "@/core/audio-player/replayGain";

export interface MygoDownloadResolution {
  readonly url: string;
  readonly format: string;
  readonly metadata?: DownloadMetadata;
}

function validResolvedURL(value: unknown): value is string {
  return typeof value === "string" && validDownloadHTTPURL(value);
}

function lyricText(value: unknown): string {
  if (!value || typeof value !== "object" || !("lyric" in value)) return "";
  return typeof value.lyric === "string" ? value.lyric : "";
}

export function createMygoDownloadResolver(
  request: (id: string, platform: string, quality: number, format: string) => Promise<unknown> = (
    id,
    platform,
    quality,
    format,
  ) => songUrl(id, platform, quality, format, { skipErrorMessage: true }),
  readDetail: typeof songDetail = async (...args) => songDetail(...args),
  readLyric: typeof songLyric = async (...args) => songLyric(...args),
): LocalDownloadResolver {
  return async (quality, source, options): Promise<MygoDownloadResolution> => {
    try {
      const link = source.links.find((item) => item.name === quality);
      const format = link ? audioOutputFormat(link.format, source.audioFormats) : undefined;
      if (!link || !format || !validLocalDownloadFormat(format)) throw new Error();
      const response = await request(source.id, source.platform, link.quality, link.format);
      if (!response || typeof response !== "object") throw new Error();
      const url = "url" in response ? response.url : undefined;
      const resolvedFormat = "format" in response ? response.format : undefined;
      if (!validResolvedURL(url) || typeof resolvedFormat !== "string") throw new Error();
      // 请求格式用于选择音质；返回格式才是下载文件的实际容器（例如 AAC 请求返回 M4A）。
      const outputFormat = resolvedFormat.toLowerCase();
      if (!validLocalDownloadFormat(outputFormat))
        throw new DownloadPreparationError("unsupported_format");
      const needMetadata = options?.writeMetadata || options?.writeCover;
      const needLyrics = options?.writeLyrics;
      const replayGain =
        options?.writeReplayGain && "replay_gain" in response
          ? parseReplayGain(response.replay_gain)
          : undefined;
      const [detailResult, lyricResult] = await Promise.all([
        needMetadata
          ? readDetail(source.id, source.platform).catch(() => undefined)
          : Promise.resolve(undefined),
        needLyrics
          ? readLyric(source.id, source.platform).catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      const rawSong =
        detailResult && typeof detailResult === "object" && "song" in detailResult
          ? detailResult.song
          : undefined;
      const song =
        rawSong && typeof rawSong === "object"
          ? (rawSong as unknown as Record<string, unknown>)
          : undefined;
      const rawArtists = Array.isArray(song?.artists) ? song.artists : [];
      const artists = rawArtists
        .map((item) => {
          if (typeof item === "string") return item;
          const record =
            item && typeof item === "object" ? (item as Record<string, unknown>) : undefined;
          return typeof record?.name === "string" ? record.name : "";
        })
        .filter(Boolean);
      const album =
        typeof song?.album === "string"
          ? song.album
          : song?.album &&
              typeof song.album === "object" &&
              "name" in song.album &&
              typeof song.album.name === "string"
            ? song.album.name
            : "";
      const captured = options?.metadata;
      const resolvedCover =
        typeof song?.cover === "string" && song.cover ? song.cover : captured?.coverURL;
      if (
        options?.writeCover &&
        resolvedCover &&
        !validDownloadHTTPURL(resolvedCover) &&
        !options.keepAudioOnMetadataFailure
      )
        throw new DownloadPreparationError("cover_unavailable");
      const fetchedLyrics = lyricText(lyricResult);
      const metadata = {
        title: typeof song?.name === "string" ? song.name : (captured?.title ?? source.name),
        artists: artists.length ? [...artists] : [...(captured?.artists ?? [])],
        album: album || captured?.album || "",
        lyrics: toLineDownloadLyrics(fetchedLyrics || captured?.lyrics),
        ...(replayGain ? { replayGain } : {}),
        ...(resolvedCover && validDownloadHTTPURL(resolvedCover)
          ? { coverURL: resolvedCover }
          : {}),
      };
      return {
        url,
        format: outputFormat,
        ...(needMetadata || needLyrics || replayGain ? { metadata } : {}),
      };
    } catch (error) {
      if (error instanceof DownloadPreparationError) throw error;
      const response =
        error && typeof error === "object" && "response" in error ? error.response : undefined;
      const status =
        response && typeof response === "object" && "status" in response
          ? response.status
          : undefined;
      const httpStatus =
        typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599
          ? status
          : undefined;
      throw new DownloadPreparationError("source_unavailable", httpStatus);
    }
  };
}
