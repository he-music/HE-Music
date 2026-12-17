import type { SongLyric } from "@/types/lyric";
import { analyzeAutoMixEdge, type AutoMixEdge, type AutoMixSide } from "./autoMix";

// 只保留测量结果。地址包含音源、音质和本地资源版本，不跨地址复用签名链接。
const edges = new Map<string, AutoMixEdge>();
function startProfile(key: string, url: string, side: AutoMixSide) {
  const controller = new AbortController();
  const result = analyzeAutoMixEdge(url, side, controller.signal)
    .catch(() => undefined)
    .then((edge) => {
      if (controller.signal.aborted) return;
      pending.delete(key);
      if (!edge) return;
      edges.set(key, edge);
      if (edges.size > 128) {
        const oldest = edges.keys().next().value;
        if (oldest) edges.delete(oldest);
      }
      return edge;
    });
  return { controller, result, consumers: 0 };
}

const pending = new Map<string, ReturnType<typeof startProfile>>();

export function untilMixAbort<T>(work: Promise<T>, signal: AbortSignal, release?: () => void) {
  return new Promise<T | undefined>((resolve) => {
    const abort = () => {
      release?.();
      resolve(undefined);
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    const finish = (value?: T) => {
      signal.removeEventListener("abort", abort);
      resolve(value);
    };
    work.then(finish, () => finish());
  });
}

export async function mixProfile(url: string, side: AutoMixSide, signal: AbortSignal) {
  if (signal.aborted) return;
  const key = side + ":" + url;
  const hit = edges.get(key);
  if (hit) {
    edges.delete(key);
    edges.set(key, hit);
    return hit;
  }
  const task = pending.get(key) ?? startProfile(key, url, side);
  pending.set(key, task);
  task.consumers++;
  return untilMixAbort(task.result, signal, () => {
    if (--task.consumers === 0 && pending.get(key) === task) {
      pending.delete(key);
      task.controller.abort();
    }
  });
}

export function vocalBounds(lyrics?: SongLyric, offsetMs = 0) {
  if (!lyrics) return;
  const timed = lyrics.yrcData?.length;
  const lines = timed ? lyrics.yrcData : lyrics.lrcData;
  let first = Infinity;
  let last = 0;
  for (const line of lines ?? []) {
    const text = line.words
      .map((w) => w.word)
      .join("")
      .trim();
    if (
      !/[\p{L}\p{N}]/u.test(text) ||
      /^(纯音乐|此歌曲为没有填词的纯音乐|instrumental)$/i.test(text) ||
      /^(作词|作曲|演唱|编曲|制作人|混音|录音|发行|母带|出品|监制|和声|词|曲|lyrics|music|producer|composer|arranger)\s*[:：]/i.test(
        text,
      )
    )
      continue;
    const start = line.startTime / 1000;
    if (!Number.isFinite(start) || start < 0) continue;
    first = Math.min(first, start);
    // 普通 LRC 的 endTime 可能是下一行的起点或占位值，限制尾句估算。
    const end = (timed ? (line.words.at(-1)?.endTime ?? line.endTime) : line.endTime) / 1000;
    last = Math.max(last, end > start && end <= start + (timed ? 20 : 8) ? end : start + 4);
  }
  if (!Number.isFinite(first)) return;
  return { first: Math.max(0, first - offsetMs / 1000), last: Math.max(0, last - offsetMs / 1000) };
}
