import { isMygo } from "@/utils/env";
import { API_URL } from "@/utils/request";

const shareRouteNames = ["song", "album", "playlist", "artist", "ranking"] as const;
type ShareRouteName = (typeof shareRouteNames)[number];

const getShareUrlBase = () => (isMygo ? API_URL : location.origin);

export function getShareUrl(name: ShareRouteName, id: string, platform: string) {
  const url = new URL(getShareUrlBase());
  const query = new URLSearchParams({ id, platform });
  url.hash = `#/${name}?${query.toString()}`;
  return url.toString();
}

export function parseShareUrl(input: string, baseUrl = getShareUrlBase()) {
  let url: URL;
  let base: URL;
  try {
    url = new URL(input.trim());
    base = new URL(baseUrl);
  } catch {
    return null;
  }

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.origin !== base.origin ||
    url.pathname !== base.pathname ||
    url.search !== base.search ||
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
