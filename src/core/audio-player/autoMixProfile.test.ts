import { afterEach, describe, expect, it, vi } from "vitest";
import * as analysis from "./autoMix";
import { mixProfile, untilMixAbort } from "./autoMixProfile";

function deferredEdge() {
  let resolve!: (edge: analysis.AutoMixEdge) => void;
  const result = new Promise<analysis.AutoMixEdge>((done) => (resolve = done));
  return { resolve, result };
}
const edge = { duration: 200, trim: 1, power: [] };
afterEach(() => vi.restoreAllMocks());

describe("mixProfile", () => {
  it("同资源同方向共享任务，取消一个消费者保留其他消费者", async () => {
    const task = deferredEdge();
    const read = vi.spyOn(analysis, "analyzeAutoMixEdge").mockReturnValue(task.result);
    const a = new AbortController(),
      b = new AbortController();
    const first = mixProfile("shared", "head", a.signal);
    const second = mixProfile("shared", "head", b.signal);
    expect(read).toHaveBeenCalledOnce();
    a.abort();
    expect(await first).toBeUndefined();
    expect(read.mock.calls[0][2].aborted).toBe(false);
    task.resolve(edge);
    expect(await second).toBe(edge);
    expect(await mixProfile("shared", "head", b.signal)).toBe(edge);
    expect(read).toHaveBeenCalledOnce();
  });
  it("最后一个消费者退出时中止分析，旧结果不覆盖重试", async () => {
    const old = deferredEdge(),
      fresh = deferredEdge();
    const read = vi
      .spyOn(analysis, "analyzeAutoMixEdge")
      .mockReturnValueOnce(old.result)
      .mockReturnValue(fresh.result);
    const a = new AbortController(),
      b = new AbortController();
    const first = mixProfile("retry", "tail", a.signal);
    const second = mixProfile("retry", "tail", b.signal);
    a.abort();
    b.abort();
    expect(read.mock.calls[0][2].aborted).toBe(true);
    expect(await Promise.all([first, second])).toEqual([undefined, undefined]);
    const signal = new AbortController().signal;
    const retry = mixProfile("retry", "tail", signal);
    old.resolve({ ...edge, trim: 0 });
    await old.result;
    await Promise.resolve();
    const shared = mixProfile("retry", "tail", signal);
    fresh.resolve(edge);
    expect(await retry).toBe(edge);
    expect(await shared).toBe(edge);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("工作结束时立即移除截止监听", async () => {
    const signal = new AbortController().signal;
    const remove = vi.spyOn(signal, "removeEventListener");
    await untilMixAbort(Promise.resolve(1), signal);
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  });
});
