import { isMygo } from "@/utils/env";
import { API_URL } from "@/core/http/request";

const shareRouteNames = ["song", "album", "playlist", "artist", "ranking"] as const;
type ShareRouteName = (typeof shareRouteNames)[number];

function tryUrl(value: string) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function getConfiguredShareBase() {
  const url = tryUrl(API_URL);
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    return null;
  }
  url.pathname = url.pathname.replace(/\/+$/, "") + "/";
  return url;
}

export function getShareUrl(name: ShareRouteName, id: string, platform: string) {
  const url = getConfiguredShareBase() ?? new URL(isMygo ? API_URL : location.origin);
  const query = new URLSearchParams({ id, platform });
  url.hash = `#/${name}?${query.toString()}`;
  return url.toString();
}

export function parseShareUrl(input: string, baseUrl?: string) {
  const url = tryUrl(input.trim());
  if (!url) return null;

  // 保留旧版网页端生成的当前站点链接，以及旧版桌面端未补尾斜杠的链接。
  const bases =
    baseUrl === undefined
      ? [getConfiguredShareBase(), tryUrl(API_URL), isMygo ? null : tryUrl(location.origin)]
      : [tryUrl(baseUrl)];

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    !bases.some(
      (base) =>
        base &&
        url.origin === base.origin &&
        url.pathname === base.pathname &&
        url.search === base.search,
    ) ||
    url.username ||
    url.password
  ) {
    return null;
  }

  const queryStart = url.hash.indexOf("?");
  if (queryStart === -1 || !url.hash.startsWith("#/")) return null;
  const route = url.hash.slice(2, queryStart);
  const name = shareRouteNames.find((name) => name === route);
  if (!name) return null;

  const query = new URLSearchParams(url.hash.slice(queryStart + 1));
  const ids = query.getAll("id");
  const platforms = query.getAll("platform");
  if (ids.length !== 1 || platforms.length !== 1) return null;
  const [id] = ids;
  const [platform] = platforms;
  if (!id?.trim() || id === "0" || !platform?.trim()) return null;

  return { name, query: { id, platform } };
}
