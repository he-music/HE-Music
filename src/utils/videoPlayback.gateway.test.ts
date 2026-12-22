// @vitest-environment jsdom
import type { VideoPlayerElement } from "@videojs/html/video";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { gatewayProxyUrl } from "@/platform/gateway";
import { createVideoPlayback, type VideoSource } from "./videoPlayback";

const remotePoster = "https://images.fixture.invalid/cover.jpg";
const gatewayOrigin = "http://127.0.0.1:45123";
const mp4 = (size: number): VideoSource => ({
  src: `https://video.fixture.invalid/movie.mp4?quality=${size}`,
  type: "video/mp4",
  size,
});
const hls: VideoSource = {
  src: "https://video.fixture.invalid/v1/mv/url?format=hls",
  type: "application/x-mpegURL",
  size: 0,
};
const cleanups: Array<() => void> = [];

function mount(autoplay = false) {
  const host = document.createElement("div");
  document.body.append(host);
  const onPlaying = vi.fn();
  const onError = vi.fn();
  const playback = createVideoPlayback(host, { autoplay, locale: "zh-CN" }, onPlaying, onError);
  cleanups.push(() => {
    playback.destroy();
    host.remove();
  });
  return { host, playback, onPlaying, onError };
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  // jsdom 的轨道列表是普通数组；真实浏览器的轨道列表实现 EventTarget。
  for (const key of ["audioTracks", "videoTracks", "textTracks"]) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, key);
    if (!descriptor) continue;
    const list = Object.assign(new EventTarget(), { [Symbol.iterator]: [][Symbol.iterator] });
    Object.defineProperty(HTMLMediaElement.prototype, key, { ...descriptor, get: () => list });
    onTestFinished(() => {
      Object.defineProperty(HTMLMediaElement.prototype, key, descriptor);
    });
  }
});

afterEach(() => {
  cleanups.splice(0).forEach((close) => close());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("videoPlayback 资源消费网关", () => {
  it.each([false, true])("MP4 在 mygo=%s 时通过播放器画质选项切换消费地址", async (mygo) => {
    if (mygo) vi.stubGlobal("__HE_MUSIC_GATEWAY_ORIGIN__", gatewayOrigin);
    const { playback, host } = mount();
    const sources = [mp4(720), mp4(1080), mp4(720)];
    const original = structuredClone(sources);
    await playback.setSource(sources, "MV", remotePoster);
    const player = host.querySelector<VideoPlayerElement>("video-player");
    const media = host.querySelector("video");
    expect(sources).toEqual(original);
    expect(player?.getAttribute("poster")).toBe(gatewayProxyUrl(remotePoster));
    expect(media?.src).toBe(gatewayProxyUrl(mp4(1080).src));
    expect(media?.controls).toBe(false);
    if (!player || !media) throw new Error("缺少播放器或 MP4 媒体节点");
    const { store } = player;
    await vi.waitFor(() => {
      expect(store.state.videoRenditionList).toMatchObject([
        { id: "1080", height: 1080, selected: true },
        { id: "720", height: 720, selected: false },
      ]);
    });
    media.currentTime = 8;
    store.state.selectVideoRendition("720");
    await vi.waitFor(() => expect(media.src).toBe(gatewayProxyUrl(mp4(720).src)));
    expect(store.state.videoRenditionList[1].selected).toBe(true);
    expect(media.currentTime).toBe(8);
    expect(media.play).not.toHaveBeenCalled();

    vi.spyOn(media, "paused", "get").mockReturnValue(false);
    store.state.selectVideoRendition("auto");
    await vi.waitFor(() => expect(media.src).toBe(gatewayProxyUrl(mp4(1080).src)));
    expect(store.state.videoRenditionList.every((rendition) => !rendition.selected)).toBe(true);
    expect(media.currentTime).toBe(8);
    expect(media.play).toHaveBeenCalledOnce();
  });

  it.each([false, true])("HLS 在 mygo=%s 时显式传递流类型和消费地址", async (mygo) => {
    if (mygo) vi.stubGlobal("__HE_MUSIC_GATEWAY_ORIGIN__", gatewayOrigin);
    const { playback, host } = mount();
    await playback.setSource([hls], "MV", remotePoster);
    expect(host.querySelector("video-player")?.getAttribute("poster")).toBe(
      gatewayProxyUrl(remotePoster),
    );
    expect(host.querySelector("hlsjs-video")?.source).toMatchObject({
      src: gatewayProxyUrl(hls.src),
      type: "application/x-mpegURL",
    });
    expect(hls.src).toBe("https://video.fixture.invalid/v1/mv/url?format=hls");
  });

  it("加载 HLS 组件期间切到 MP4 时只挂载最新的媒体节点", async () => {
    const { playback, host } = mount();
    const pending = playback.setSource([hls], "旧视频", remotePoster);
    await playback.setSource([mp4(720)], "新视频", remotePoster);
    await pending;
    expect(host.querySelector("hlsjs-video")).toBeNull();
    expect(host.querySelector("video")?.src).toBe(mp4(720).src);
  });

  it("换源后复用控件、保留音量，卸载后忽略迟到的媒体事件", async () => {
    const { playback, host, onPlaying, onError } = mount(true);
    await playback.setSource([mp4(720), mp4(1080)], "旧视频", remotePoster);
    const player = host.querySelector<VideoPlayerElement>("video-player");
    const previous = host.querySelector("video");
    if (!player || !previous) throw new Error("缺少播放器或旧视频");
    await vi.waitFor(() => expect(player.store.state.videoRenditionList).toHaveLength(2));
    previous.volume = 0.4;
    previous.muted = true;

    await playback.setSource([mp4(1080)], "新视频", remotePoster);
    const current = host.querySelector("video");
    if (!current) throw new Error("缺少新视频");
    await vi.waitFor(() => expect(player.store.state.videoRenditionList).toHaveLength(0));
    previous.videoRenditions.selectedIndex = 1;
    await Promise.resolve();
    expect(host.querySelector("video-player")).toBe(player);
    expect(previous.isConnected).toBe(false);
    expect(previous.hasAttribute("src")).toBe(false);
    expect(current).toMatchObject({ volume: 0.4, muted: true });
    expect(current.play).toHaveBeenCalledTimes(2);
    previous.dispatchEvent(new Event("playing"));
    previous.dispatchEvent(new Event("error"));
    expect(onPlaying).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    current.dispatchEvent(new Event("playing"));
    current.dispatchEvent(new Event("error"));
    expect(onPlaying).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledOnce();

    playback.setLocale("en");
    expect(host.querySelector("media-i18n")?.getAttribute("lang")).toBe("en");
    playback.destroy();
    playback.destroy();
    current.dispatchEvent(new Event("playing"));
    current.dispatchEvent(new Event("error"));
    expect(onPlaying).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledOnce();
    await playback.setSource([hls], "已卸载", remotePoster);
    expect(host.children).toHaveLength(0);
  });
});
