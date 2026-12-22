import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RecommendSongListInfo } from "@/types/page";

const { requestHemusicMock } = vi.hoisted(() => ({
  requestHemusicMock: vi.fn(),
}));

vi.mock("@/core/http/request", () => ({
  requestHemusic: requestHemusicMock,
}));

import { getRecommendSongList, recommendPage } from "@/api/page";

describe("getRecommendSongList", () => {
  beforeEach(() => {
    requestHemusicMock.mockReset();
  });

  it("直接返回 HTTP 详情对象，不读取 info 包装", async () => {
    const response: RecommendSongListInfo = {
      id: "daily",
      title: "每日推荐",
      cover: "cover.jpg",
      description: "每日精选歌曲",
      songs: [],
    };
    requestHemusicMock.mockResolvedValue(response);

    await expect(getRecommendSongList("qq", "daily")).resolves.toBe(response);
    expect(requestHemusicMock).toHaveBeenCalledWith({
      url: "/v1/page/recommend/song-list",
      params: { platform: "qq", id: "daily" },
    });
  });
});

describe("recommendPage", () => {
  beforeEach(() => {
    requestHemusicMock.mockReset();
  });

  it("首页请求不带 last_id", async () => {
    requestHemusicMock.mockResolvedValue({ sections: [], has_more: true, last_id: "cursor-1" });

    await recommendPage("qq", 1);

    expect(requestHemusicMock).toHaveBeenCalledWith({
      url: "/v1/page/recommend",
      params: { platform: "qq", page_index: 1 },
    });
  });

  it("加载下一页时把上次响应的 last_id 原样带回", async () => {
    requestHemusicMock.mockResolvedValue({ sections: [], has_more: false, last_id: "cursor-2" });

    await recommendPage("qq", 2, "cursor-1");

    expect(requestHemusicMock).toHaveBeenCalledWith({
      url: "/v1/page/recommend",
      params: { platform: "qq", page_index: 2, last_id: "cursor-1" },
    });
  });
});
