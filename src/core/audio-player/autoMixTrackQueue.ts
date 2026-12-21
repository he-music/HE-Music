import { createApplicationDatabase } from "@/platform/applicationStorage";
import { isLocalMixSource } from "./autoMixEdge";
import type { MixTrackAnalysis } from "./autoMixTrackDecode";

const database = createApplicationDatabase({
  name: "local-data",
  storeName: "local",
  retryFailedWrites: false,
});
const cacheKey = "auto-mix-tracks-v1";
type CacheEntry = [string, MixTrackAnalysis];
let cache: Promise<Map<string, MixTrackAnalysis>> | undefined;

// 网关前缀和 URL 的 v 每次启动都会改变。只以文件路径、长度和 ServeContent
// 返回的修改时间复用画像；拖放票据、blob 和会话 URL 不落盘。
async function fileIdentity(url: string, signal: AbortSignal) {
  if (url.startsWith("blob:")) return;
  const path = new URL(url).searchParams.get("path");
  if (!path) return;
  const response = await fetch(url, {
    method: "HEAD",
    signal,
    credentials: "omit",
    redirect: "error",
  });
  const size = Number(response.headers.get("content-length"));
  const modified = response.headers.get("last-modified");
  if (!response.ok || !(size > 0) || !modified) return;
  return JSON.stringify([path, size, modified]);
}

function runWorker(url: string, signal: AbortSignal) {
  const worker = new Worker(new URL("./autoMixTrack.worker.ts", import.meta.url), {
    type: "module",
  });
  return new Promise<MixTrackAnalysis | undefined>((resolve) => {
    const abort = () => resolve(undefined);
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = abort;
    worker.onmessage = (event: MessageEvent<MixTrackAnalysis | undefined>) => {
      signal.removeEventListener("abort", abort);
      resolve(event.data);
    };
    worker.postMessage(url);
  }).finally(() => worker.terminate());
}

async function analyze(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const key = await fileIdentity(url, signal);
  let entries: Map<string, MixTrackAnalysis> | undefined;
  if (key) {
    cache ??= database
      .getItem<CacheEntry[]>(cacheKey)
      .then((rows) => new Map(rows))
      .catch(() => new Map());
    entries = await cache;
    const hit = entries.get(key);
    if (hit) return hit;
  }
  signal.throwIfAborted();
  const result = await runWorker(url, signal);
  if (!result || !entries || !key) return result;
  if ((await fileIdentity(url, signal)) !== key || signal.aborted) return;
  entries.set(key, result);
  const oldest = entries.keys().next().value;
  if (entries.size > 64 && oldest) entries.delete(oldest);
  void database.setItem(cacheKey, [...entries]).catch(() => undefined);
  return result;
}

// 只排当前曲和候选曲。规划时仅读取已就绪的快照，不等待后台任务。
export class MixTrackQueue {
  private readonly controller = new AbortController();
  private readonly results = new Map<string, MixTrackAnalysis | undefined>();
  private pending = Promise.resolve();

  enqueue(url: string) {
    if (this.results.has(url) || !isLocalMixSource(url) || typeof Worker === "undefined") return;
    this.results.set(url, undefined);
    const { signal } = this.controller;
    this.pending = this.pending.then(async () => {
      const result = await analyze(url, signal).catch(() => undefined);
      if (!signal.aborted && result) this.results.set(url, result);
    });
  }

  get(url: string) {
    return this.results.get(url);
  }

  cancel() {
    this.controller.abort();
    this.results.clear();
  }
}
