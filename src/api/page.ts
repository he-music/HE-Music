import { requestHemusic } from "@/core/http/request";
import type {
  DiscoverPageResponse,
  RecommendPageResponse,
  RecommendSongListInfo,
} from "@/types/page";

// 获取推荐页面，last_id 为不透明翻页游标，首页不传。
export const recommendPage = (platform: string, pageIndex: number, lastId?: string) => {
  return requestHemusic<RecommendPageResponse>({
    url: "/v1/page/recommend",
    params: {
      platform,
      page_index: pageIndex,
      ...(lastId ? { last_id: lastId } : {}),
    },
  });
};

// 获取推荐歌曲集合，HTTP response_body 为 info，响应没有 info 包装。
export const getRecommendSongList = (platform: string, id: string) => {
  return requestHemusic<RecommendSongListInfo>({
    url: "/v1/page/recommend/song-list",
    params: { platform, id },
  });
};

// 获取发现页面
export const discoverPage = (platform: string) => {
  return requestHemusic<DiscoverPageResponse>({
    url: "/v1/page/discover",
    params: {
      platform,
    },
  });
};
