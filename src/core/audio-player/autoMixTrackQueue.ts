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
const sessionEnergy = new Map<string, MixTrackAnalysis | undefined>();
const workers = new Map<
  string,
  {
    controller: AbortController;
    result: Promise<MixTrackAnalysis | undefined>;
    mapOnly: boolean;
    subscribers: number;
  }
>();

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

function runWorker(url: string, signal: AbortSignal, mapOnly: boolean) {
  const worker = new Worker(new URL("./autoMixTrack.worker.ts", import.meta.url), {
    type: "module",
  });
  return new Promise<MixTrackAnalysis | undefined>((resolve) => {
    const finish = (result?: MixTrackAnalysis) => {
      signal.removeEventListener("abort", abort);
      resolve(result);
    };
    const abort = () => finish();
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = abort;
    worker.onmessage = (event: MessageEvent<MixTrackAnalysis | undefined>) => finish(event.data);
    worker.postMessage(mapOnly ? { url, mapOnly: true } : url);
  }).finally(() => worker.terminate());
}

async function analyze(url: string, signal: AbortSignal, mapOnly = false) {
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
    if (hit && (!mapOnly || hit.energy)) return hit;
  }
  const identity = key ?? url;
  if (mapOnly && sessionEnergy.has(identity)) return sessionEnergy.get(identity);
  signal.throwIfAborted();
  // 地图与自动混音共享同一个解码。若地图的时长上限拒绝了文件，混音按原策略重试。
  let task = workers.get(identity);
  if (!task || task.controller.signal.aborted) {
    const controller = new AbortController();
    const result = runWorker(url, controller.signal, mapOnly).finally(() => {
      if (workers.get(identity)?.controller === controller) workers.delete(identity);
    });
    task = { controller, result, mapOnly, subscribers: 0 };
    workers.set(identity, task);
  }
  const active = task;
  const result = await new Promise<MixTrackAnalysis | undefined>((resolve, reject) => {
    active.subscribers++;
    const abort = () => resolve(undefined);
    signal.addEventListener("abort", abort, { once: true });
    void active.result
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  }).finally(() => {
    if (--active.subscribers === 0) active.controller.abort();
  });
  signal.throwIfAborted();
  if (!result && !mapOnly && active.mapOnly) return analyze(url, signal);
  if (result && key && entries) {
    if ((await fileIdentity(url, signal)) !== key || signal.aborted) return;
    if (entries.get(key) !== result) {
      entries.set(key, result);
      const oldest = entries.keys().next().value;
      if (entries.size > 64 && oldest) entries.delete(oldest);
      void database.setItem(cacheKey, [...entries]).catch(() => undefined);
    }
  }
  if (mapOnly || result?.energy) {
    sessionEnergy.set(identity, result);
    const oldest = sessionEnergy.keys().next().value;
    if (sessionEnergy.size > 64 && oldest) sessionEnergy.delete(oldest);
  }
  return result;
}

/** 仅分析本地字节；在线 URL（包括网关代理）在任何读写之前就被拒绝。 */
export async function readSongMapEnergy(url: string, signal: AbortSignal) {
  if (!isLocalMixSource(url) || typeof Worker === "undefined") return;
  return (await analyze(url, signal, true).catch(() => undefined))?.energy;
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
