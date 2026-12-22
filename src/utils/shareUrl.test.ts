import { afterEach, describe, expect, it, vi } from "vitest";
import { getShareUrl, parseShareUrl } from "./shareUrl";

const environment = vi.hoisted(() => ({ isMygo: false }));
vi.mock("@/utils/env", () => ({
  get isMygo() {
    return environment.isMygo;
  },
}));
vi.mock("@/core/http/request", () => ({ API_URL: "https://desktop.example/app/" }));

afterEach(() => {
  environment.isMygo = false;
  vi.unstubAllGlobals();
});

describe("getShareUrl", () => {
  it("网页使用与 Flutter 和桌面相同的配置地址，仍识别旧网页链接", () => {
    vi.stubGlobal("location", { origin: "https://web.example" });
    const url = getShareUrl("song", "A/B & C", "test");
    expect(url).toBe("https://desktop.example/app/#/song?id=A%2FB+%26+C&platform=test");
    expect(parseShareUrl(url)).toEqual({
      name: "song",
      query: { id: "A/B & C", platform: "test" },
    });
    expect(parseShareUrl("https://web.example/#/album?id=123&platform=test")).toEqual({
      name: "album",
      query: { id: "123", platform: "test" },
    });
  });

  it("桌面端使用配置的分享地址，不使用 WebView 地址", () => {
    environment.isMygo = true;
    vi.stubGlobal("location", { origin: "http://mygo.localhost" });
    const url = getShareUrl("playlist", "123", "test");
    expect(url).toBe("https://desktop.example/app/#/playlist?id=123&platform=test");
    expect(parseShareUrl(url)).toEqual({
      name: "playlist",
      query: { id: "123", platform: "test" },
    });
    expect(parseShareUrl("http://mygo.localhost/#/playlist?id=123&platform=test")).toBeNull();
  });
});

describe("parseShareUrl", () => {
  const base = "https://music.example/app/";

  it.each(["song", "album", "playlist", "artist", "ranking"])("识别 %s 分享链接", (name) => {
    expect(parseShareUrl(` ${base}#/${name}?platform=test&id=A%2FB+%26+C `, base)).toEqual({
      name,
      query: { id: "A/B & C", platform: "test" },
    });
  });

  it.each([
    "周杰伦",
    "听这首歌 https://music.example/app/#/song?id=123&platform=test",
    "#/song?id=123&platform=test",
    "https://other.example/app/#/song?id=123&platform=test",
    "https://music.example@other.example/app/#/song?id=123&platform=test",
    "https://user@music.example/app/#/song?id=123&platform=test",
    "blob:https://music.example/app/#/song?id=123&platform=test",
    "https://music.example/another/#/song?id=123&platform=test",
    "https://music.example/app/#/local-playlist?id=123&platform=test",
    "https://music.example/app/#/artist?id=0&platform=test",
    "https://music.example/app/#/song?id=123",
    "https://music.example/app/#/song?platform=test",
    "https://music.example/app/#/song?id=+&platform=test",
    "https://music.example/app/#/song?id=123&platform=",
    "https://music.example/app/#/song?id=123&id=456&platform=test",
    "https://music.example/app/#/song?id=123&platform=test&platform=other",
  ])("不识别 %s", (input) => {
    expect(parseShareUrl(input, base)).toBeNull();
  });

  it("接受开发环境的 HTTP 链接和端口", () => {
    const origin = "http://127.0.0.1:14668";
    expect(parseShareUrl(`${origin}/#/song?id=123&platform=test`, origin)).toEqual({
      name: "song",
      query: { id: "123", platform: "test" },
    });
  });

  it("未配置有效的分享地址时不识别链接", () => {
    expect(parseShareUrl(`${base}#/song?id=123&platform=test`, "undefined")).toBeNull();
  });
});
