import { describe, expect, it, vi } from "vitest";
import { songDetail, songLyric, songUrl } from "@/api/song";

vi.mock("@/api/song", () => ({ songDetail: vi.fn(), songLyric: vi.fn(), songUrl: vi.fn() }));
import { createMygoDownloadResolver } from "./localDownloadResolver";

const source = {
  id: "song",
  platform: "qq",
  name: "Song",
  links: [{ name: "320", quality: 320, format: "mp3", size: "1" }],
};

describe("mygo local download resolver candidate", () => {
  it("只有启用响度标签才透传后端增益并保留 0 dB", async () => {
    const detail = vi.fn();
    const response = { url: "https://cdn.test/song.mp3", format: "mp3" };
    const resolve = createMygoDownloadResolver(
      async () => ({ ...response, replay_gain: { track_gain_db: 0, track_peak: 1.01 } }),
      detail,
    );
    const options = {
      writeMetadata: false,
      writeCover: false,
      writeLyrics: false,
      saveSidecars: false,
    };
    await expect(resolve("320", source, options)).resolves.toEqual(response);
    await expect(
      resolve("320", source, { ...options, writeReplayGain: true }),
    ).resolves.toMatchObject({
      metadata: { replayGain: { track_gain_db: 0, track_peak: 1.01 } },
    });
    expect(detail).not.toHaveBeenCalled();
  });

  it("默认请求跳过全局错误提示，且不读取未启用的元数据和歌词", async () => {
    const response = { url: "https://cdn.test/song.mp3", format: "mp3" };
    vi.mocked(songUrl).mockResolvedValueOnce(response);

    await expect(createMygoDownloadResolver()("320", source)).resolves.toEqual(response);
    expect(songUrl).toHaveBeenCalledWith("song", "qq", 320, "mp3", { skipErrorMessage: true });
    expect(songDetail).not.toHaveBeenCalled();
    expect(songLyric).not.toHaveBeenCalled();
  });

  it("resolves a fresh URL and metadata without exposing credentials in source", async () => {
    const resolve = createMygoDownloadResolver(
      vi.fn(async () => ({ url: "https://cdn.test/signed?token=x", format: "mp3" })),
      vi.fn(async () => ({
        song: {
          id: "song",
          name: "Fresh",
          subtitle: "",
          duration: 1,
          mv_id: "",
          artists: [{ id: "artist", name: "Artist" }],
          album: { id: "album", name: "Album" },
          links: [],
          platform: "qq",
          cover: "https://img.test/c.jpg",
        },
      })),
      vi.fn(async () => ({
        lyric: "[00:01.00]<0,200>Hello<200,300> world",
        trans: "translation",
        roma: "romaji",
      })),
    );
    await expect(
      resolve(
        "320",
        source,
        {
          writeMetadata: true,
          writeCover: true,
          writeLyrics: true,
          saveSidecars: false,
        },
        { writeLyricTranslation: true, writeLyricRomaji: true },
      ),
    ).resolves.toMatchObject({
      format: "mp3",
      metadata: {
        title: "Fresh",
        lyrics: "[00:01.00]Hello world",
        coverURL: "https://img.test/c.jpg",
      },
    });
  });

  it("使用酷我接口返回的 M4A 格式并保留原始请求参数", async () => {
    const request = vi.fn(async () => ({
      url: "https://kw-er.kuwo.cn/resource/track.m4a",
      format: "m4a",
      audio_params: "",
    }));
    const resolve = createMygoDownloadResolver(request);
    const kuwo = {
      ...source,
      platform: "kuwo",
      audioFormats: [{ format: "aac", output_format: "m4a" }],
      links: [{ name: "aac", quality: 128, format: "aac", size: "1" }],
    };
    await expect(resolve("aac", kuwo)).resolves.toMatchObject({ format: "m4a" });
    expect(request).toHaveBeenCalledExactlyOnceWith("song", "kuwo", 128, "aac");
  });

  it("does not fetch optional metadata for an audio-only request", async () => {
    const detail = vi.fn();
    const lyric = vi.fn();
    const resolve = createMygoDownloadResolver(
      vi.fn(async () => ({ url: "https://cdn.test/audio", format: "mp3" })),
      detail,
      lyric,
    );
    await expect(
      resolve("320", source, {
        writeMetadata: false,
        writeCover: false,
        writeLyrics: false,
        saveSidecars: false,
      }),
    ).resolves.toMatchObject({ format: "mp3" });
    expect(detail).not.toHaveBeenCalled();
    expect(lyric).not.toHaveBeenCalled();
  });

  it("makes malformed or unavailable responses visible as a stable error", async () => {
    const resolve = createMygoDownloadResolver(
      vi.fn(async () => ({ url: "file:///unsafe", format: "mp3" })),
    );
    await expect(resolve("320", source)).rejects.toThrow("Download source unavailable");
  });
  it.each([
    ["kuwo", "mflac", "flac"],
    ["soda", "aac", "m4a"],
    ["soda", "flac", "m4a"],
    ["qq", "dff", "dff"],
  ])("保留 %s 的请求格式并验证解密后格式", async (platform, requested, output) => {
    const request = vi.fn(async () => ({
      url: "http://127.0.0.1:49234/secret/__audio?audio_params=private",
      format: output,
    }));
    const resolve = createMygoDownloadResolver(request);
    const encryptedSource = {
      ...source,
      platform,
      audioFormats: [{ format: requested, output_format: output }],
      links: [{ name: "encrypted", quality: 2000, format: requested, size: "1" }],
    };
    await expect(resolve("encrypted", encryptedSource)).resolves.toMatchObject({ format: output });
    expect(request).toHaveBeenCalledExactlyOnceWith("song", platform, 2000, requested);
  });
});

it("allows downloading audio when a cover cannot be resolved", async () => {
  const resolve = createMygoDownloadResolver(
    vi.fn(async () => ({ url: "https://cdn.test/audio", format: "mp3" })),
    vi.fn(async () => {
      throw new Error("detail down");
    }),
  );
  await expect(
    resolve("320", source, {
      writeMetadata: true,
      writeCover: true,
      writeLyrics: false,
      saveSidecars: false,
    }),
  ).resolves.toMatchObject({ format: "mp3", metadata: { title: "Song" } });
});

it("keeps the audio source when an invalid optional cover URL cannot be used", async () => {
  const resolve = createMygoDownloadResolver(
    vi.fn(async () => ({ url: "https://cdn.test/audio", format: "mp3" })),
    vi.fn(async () => {
      throw new Error("detail down");
    }),
  );
  const resolved = await resolve("320", source, {
    writeMetadata: true,
    writeCover: true,
    writeLyrics: false,
    saveSidecars: false,
    keepAudioOnMetadataFailure: true,
    metadata: { title: "Song", artists: [], album: "", lyrics: "", coverURL: "file:///private" },
  });
  expect(resolved.url).toBe("https://cdn.test/audio");
  expect(resolved.metadata?.coverURL).toBeUndefined();
});

it("keeps captured metadata when fresh detail is unavailable", async () => {
  const resolve = createMygoDownloadResolver(
    vi.fn(async () => ({ url: "https://cdn.test/audio", format: "mp3" })),
    vi.fn(async () => {
      throw new Error("detail down");
    }),
  );
  await expect(
    resolve("320", source, {
      writeMetadata: true,
      writeCover: false,
      writeLyrics: false,
      saveSidecars: false,
      metadata: { title: "Captured", artists: ["Artist"], album: "Album", lyrics: "Known" },
    }),
  ).resolves.toMatchObject({
    metadata: { title: "Captured", artists: ["Artist"], album: "Album", lyrics: "Known" },
  });
});

it("converts captured lyrics when fetching fresh lyrics fails after restoring a task", async () => {
  const resolve = createMygoDownloadResolver(
    vi.fn(async () => ({ url: "https://cdn.test/audio", format: "mp3" })),
    vi.fn(async () => {
      throw new Error("detail unavailable");
    }),
    vi.fn(async () => {
      throw new Error("lyrics unavailable");
    }),
  );
  const result = await resolve(
    "320",
    source,
    {
      writeMetadata: true,
      writeCover: false,
      writeLyrics: true,
      saveSidecars: true,
      metadata: {
        title: "Title",
        artists: [],
        album: "",
        lyrics: "[00:01.00]<0,200>原文\n\n[lang:trans]\n翻译",
      },
    },
    { writeLyricTranslation: true, writeLyricRomaji: true },
  );
  expect(result.metadata?.lyrics).toBe("[00:01.00]原文");
});

it.each([
  "file:///unsafe.jpg",
  "https://%65xample.com/cover.jpg",
  "https://user:pass@img.test/cover.jpg",
  "https://img.test/cover.jpg#fragment",
  "https:///cover.jpg",
  "http:opaque",
  `https://img.test/${"x".repeat(8200)}`,
])("rejects an invalid required cover URL before queueing: %s", async (coverURL) => {
  const resolve = createMygoDownloadResolver(
    vi.fn(async () => ({ url: "https://cdn.test/audio", format: "mp3" })),
    vi.fn(async () => ({
      song: {
        id: "song",
        name: "Fresh",
        subtitle: "",
        duration: 1,
        mv_id: "",
        links: [],
        platform: "qq",
        artists: [],
        album: "",
        cover: coverURL,
      },
    })),
  );
  await expect(
    resolve("320", source, {
      writeMetadata: true,
      writeCover: true,
      writeLyrics: false,
      saveSidecars: false,
    }),
  ).rejects.toThrow("Download cover unavailable");
});
