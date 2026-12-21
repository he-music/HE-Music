import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MixTrackAnalysis } from "./autoMixTrackDecode";

const db = vi.hoisted(() => ({ getItem: vi.fn(), setItem: vi.fn() }));
vi.mock("@/platform/applicationStorage", () => ({ createApplicationDatabase: () => db }));

const gateway = "http://127.0.0.1:1234/session";
const file = `${gateway}/__local/audio?path=%2FMusic%2F1.flac&v=page-1`;
const result: MixTrackAnalysis = { profile: { period: 0.5, intro: 16, outro: 24 } };
const workers: TrackWorker[] = [];
class TrackWorker {
  onmessage!: (event: { data?: MixTrackAnalysis }) => void;
  onerror!: () => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() {
    workers.push(this);
  }
}
let modified: string;
const request = vi.fn(
  () => new Response(null, { headers: { "Content-Length": "1024", "Last-Modified": modified } }),
);
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  workers.length = 0;
  modified = "Wed, 21 Oct 2015 07:28:00 GMT";
  db.getItem.mockResolvedValue(null);
  db.setItem.mockResolvedValue(undefined);
  vi.stubGlobal("Worker", TrackWorker);
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("window", { __HE_MUSIC_GATEWAY_ORIGIN__: gateway });
});
afterEach(() => vi.unstubAllGlobals());

it("不探测网络、代理、解密与其他会话的伪本地地址", async () => {
  const { MixTrackQueue } = await import("./autoMixTrackQueue");
  const queue = new MixTrackQueue();
  for (const url of [
    "https://host/__local/audio?path=x",
    file.replace("session", "old"),
    `${gateway}/__proxy/https://host/song.mp3`,
    `${gateway}/__audio?url=online`,
    "https://host/song.mp3?token=secret",
  ])
    queue.enqueue(url);
  await flush();
  expect(request).not.toHaveBeenCalled();
  expect(workers).toHaveLength(0);
});

it("同地址去重，单并发，失败后继续分析；blob 和拖放票据不持久化", async () => {
  const { MixTrackQueue } = await import("./autoMixTrackQueue");
  const queue = new MixTrackQueue();
  const drop = `${gateway}/__local/audio?drop=ticket`;
  queue.enqueue("blob:current");
  queue.enqueue("blob:current");
  queue.enqueue(drop);
  await flush();
  expect(workers).toHaveLength(1);
  expect(workers[0].postMessage).toHaveBeenCalledWith("blob:current");
  workers[0].onerror();
  await flush();
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(workers[1].postMessage).toHaveBeenCalledWith(drop);
  workers[1].onmessage({ data: result });
  await flush();
  expect(queue.get(drop)).toEqual(result);
  expect(request).not.toHaveBeenCalled();
  expect(db.setItem).not.toHaveBeenCalled();
});

it("取消终止 Worker，忽略迟到结果且不启动排队任务", async () => {
  const { MixTrackQueue } = await import("./autoMixTrackQueue");
  const queue = new MixTrackQueue();
  queue.enqueue(file);
  queue.enqueue("blob:next");
  await flush();
  queue.cancel();
  workers[0].onmessage({ data: result });
  await flush();
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  expect(workers).toHaveLength(1);
  expect(queue.get(file)).toBeUndefined();
  expect(db.setItem).not.toHaveBeenCalled();
});

it("仅持久化完整结果，重启后按文件复用，修改时间变化失效，容量有界", async () => {
  const { MixTrackQueue } = await import("./autoMixTrackQueue");
  db.getItem.mockResolvedValue(Array.from({ length: 64 }, (_, i) => [`old-${i}`, result]));
  const queue = new MixTrackQueue();
  queue.enqueue(file);
  await flush();
  expect(request).toHaveBeenCalledWith(file, expect.objectContaining({ method: "HEAD" }));
  workers[0].onmessage({ data: result });
  await flush();
  const [key, rows] = db.setItem.mock.calls[0];
  expect(key).toBe("auto-mix-tracks-v1");
  expect(rows).toHaveLength(64);
  expect(JSON.stringify(rows)).not.toMatch(/session|page-1|127\.0\.0\.1|old-0/);
  db.getItem.mockResolvedValue(rows);
  vi.resetModules();
  const { MixTrackQueue: ReloadedQueue } = await import("./autoMixTrackQueue");
  const next = new ReloadedQueue();
  const url = file.replace("page-1", "page-2");
  next.enqueue(url);
  await flush();
  expect(next.get(url)).toEqual(result);
  expect(workers).toHaveLength(1);
  modified = "Thu, 22 Oct 2015 07:28:00 GMT";
  const changed = new ReloadedQueue();
  changed.enqueue(url);
  await flush();
  expect(workers).toHaveLength(2);
  modified = "Fri, 23 Oct 2015 07:28:00 GMT";
  workers[1].onmessage({ data: result });
  await flush();
  expect(changed.get(url)).toBeUndefined();
  expect(db.setItem).toHaveBeenCalledOnce();
});

it("地图拒绝在线和代理音源，不发送任何请求；本地完成后按文件版本复用", async () => {
  const { readSongMapEnergy } = await import("./autoMixTrackQueue");
  const { signal } = new AbortController();
  for (const url of ["https://host/song.mp3", gateway + "/__proxy/https://host/song.mp3"]) {
    expect(await readSongMapEnergy(url, signal)).toBeUndefined();
  }
  expect(request).not.toHaveBeenCalled();
  expect(workers).toHaveLength(0);

  const energy = { durationMs: 60_000, power: [0.05, 0.11] };
  const pending = readSongMapEnergy(file, signal);
  await flush();
  expect(workers).toHaveLength(1);
  expect(workers[0].postMessage).toHaveBeenCalledWith({ url: file, mapOnly: true });
  workers[0].onmessage({ data: { ...result, energy } });
  expect(await pending).toEqual(energy);
  expect(await readSongMapEnergy(file.replace("page-1", "page-2"), signal)).toEqual(energy);
  expect(workers).toHaveLength(1);
});

it("地图与自动混音共享进行中的本地分析，切歌取消地图订阅不终止混音", async () => {
  const { MixTrackQueue, readSongMapEnergy } = await import("./autoMixTrackQueue");
  const queue = new MixTrackQueue();
  const controller = new AbortController();
  const pending = readSongMapEnergy(file, controller.signal);
  await flush();
  queue.enqueue(file);
  await flush();
  expect(workers).toHaveLength(1);
  controller.abort();
  expect(await pending).toBeUndefined();
  expect(workers[0].terminate).not.toHaveBeenCalled();
  const withEnergy = { ...result, energy: { durationMs: 60_000, power: [0.05, 0.11] } };
  workers[0].onmessage({ data: withEnergy });
  await flush();
  expect(queue.get(file)).toEqual(withEnergy);
  expect(workers[0].terminate).toHaveBeenCalledOnce();
});
