import "@videojs/html/i18n";
import "@videojs/html/i18n/locales/zh-CN/register";
import "@videojs/html/video/player";
import "@videojs/html/video/neutral-skin";
import type { HlsJsVideoElement } from "@videojs/html/media/hlsjs-video";
import { MediaTracksMixin } from "@videojs/media/media-tracks";
import { gatewayProxyUrl } from "@/platform/gateway";

export interface VideoSource {
  src: string;
  type: "video/mp4" | "application/x-mpegURL";
  size: number;
}

const Mp4Tracks = MediaTracksMixin(class {});

function setMp4Source(
  media: HTMLVideoElement,
  sources: VideoSource[],
  first: VideoSource,
  signal: AbortSignal,
) {
  const urls = new Map<number, string>();
  for (const { src, type, size } of sources) {
    if (type === "video/mp4" && !urls.has(size)) urls.set(size, gatewayProxyUrl(src));
  }
  const qualities = [...urls.entries()].sort(([a], [b]) => b - a);
  // 多地址 MP4 没有自适应码率；「自动」回到最接近 1080p 的默认档。
  const defaultSize = qualities.reduce(
    (best, [size]) => (Math.abs(size - 1080) < Math.abs(best - 1080) ? size : best),
    qualities[0]?.[0] ?? first.size,
  );
  const defaultSrc = urls.get(defaultSize) ?? gatewayProxyUrl(first.src);
  if (qualities.length > 1) {
    const tracks = new Mp4Tracks();
    const track = tracks.addVideoTrack("main");
    track.selected = true;
    const { videoRenditions } = tracks;
    for (const [size, src] of qualities) {
      const rendition = track.addRendition(src, undefined, size);
      rendition.id = String(size);
      rendition.selected = size === defaultSize;
    }
    // 档位列表仅弱引用轨道宿主，由当前视频元素的 getter 保持其存活。
    Object.defineProperty(media, "videoRenditions", { get: () => tracks.videoRenditions });
    videoRenditions.addEventListener(
      "change",
      () => {
        const src = qualities[videoRenditions.selectedIndex]?.[1] ?? defaultSrc;
        if (media.getAttribute("src") === src) return;
        const time = media.currentTime;
        const wasPlaying = !media.paused;
        media.src = src;
        media.currentTime = time;
        if (wasPlaying) void media.play().catch(() => {});
      },
      { signal },
    );
  }
  media.src = defaultSrc;
}

/** 页面复用 Video.js 控件，换 MV 时由媒体节点各自释放播放资源。 */
export function createVideoPlayback(
  host: HTMLElement,
  options: { autoplay: boolean; locale: string },
  onPlaying: () => void,
  onError: () => void,
) {
  const i18n = document.createElement("media-i18n");
  const player = document.createElement("video-player");
  const skin = document.createElement("video-neutral-skin");
  i18n.setAttribute("lang", options.locale);
  player.append(skin);
  i18n.append(player);
  host.replaceChildren(i18n);

  let media: HTMLVideoElement | HlsJsVideoElement | undefined;
  let listeners: AbortController | undefined;
  let generation = 0;
  let disposed = false;

  const clearMedia = () => {
    listeners?.abort();
    media?.pause();
    if (media instanceof HTMLVideoElement) {
      media.removeAttribute("src");
      media.load();
    }
    skin.replaceChildren();
    media = undefined;
  };

  const setSource = async (sources: VideoSource[], title: string, poster: string) => {
    const first = sources[0];
    if (disposed || !first) return;
    const current = ++generation;
    const { volume = 1, muted = false } = media ?? {};
    clearMedia();

    const isHls = first.type === "application/x-mpegURL";
    if (isHls) await import("@videojs/html/media/hlsjs-video");
    if (disposed || generation !== current) return;

    const next = isHls ? document.createElement("hlsjs-video") : document.createElement("video");
    media = next;
    listeners = new AbortController();
    const { signal } = listeners;
    next.addEventListener("playing", onPlaying, { signal });
    next.addEventListener("error", onError, { signal, once: true });
    next.playsInline = true;
    next.volume = volume;
    next.muted = muted;
    player.setAttribute("title", title);
    player.setAttribute("poster", gatewayProxyUrl(poster));

    if (next instanceof HTMLVideoElement) {
      setMp4Source(next, sources, first, signal);
    }
    skin.append(next);
    if (!(next instanceof HTMLVideoElement)) {
      // 网关地址不一定带 .m3u8 后缀，显式保留 HLS 类型。
      next.source = { src: gatewayProxyUrl(first.src), type: first.type };
    }

    if (options.autoplay) void next.play().catch(() => {});
  };

  return {
    setLocale: (locale: string) => i18n.setAttribute("lang", locale),
    pause: () => media?.pause(),
    setSource,
    destroy() {
      if (disposed) return;
      disposed = true;
      generation++;
      clearMedia();
      i18n.remove();
    },
  };
}
