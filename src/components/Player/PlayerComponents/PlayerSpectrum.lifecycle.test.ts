import { afterEach, expect, it, vi } from "vitest";
import * as Vue from "vue";
import { createSfcHostNode, mountProductionSfc } from "@/test/productionSfc";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((close) => close()));

async function fixture(nativeBands = false) {
  const status = Vue.reactive({ showFullPlayer: true, playStatus: true, lyricIndex: 0 });
  const props = Vue.reactive({ show: true, height: 60, color: "#aaeeff", nativeBands });
  const width = Vue.ref(900);
  const visibility = Vue.ref("visible");
  const context = {
    canvas: { width: 900, height: 60 },
    fillStyle: "",
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
  };
  const getContext = vi.fn(() => context);
  const demand = vi.fn();
  const sample = vi.fn((buffer?: Uint8Array<ArrayBuffer>) => {
    const data = buffer ?? new Uint8Array(nativeBands ? 32 : 256);
    data[nativeBands ? 0 : 10] = 255;
    return data;
  });
  let onFrame: (() => void) | undefined;
  const pause = vi.fn(() => {
    onFrame = undefined;
  });
  const useRafFn = vi.fn((draw: () => void) => {
    Vue.onScopeDispose(pause);
    return {
      pause,
      resume: vi.fn(() => {
        onFrame = draw;
      }),
    };
  });
  const host = mountProductionSfc(
    new URL("./PlayerSpectrum.vue", import.meta.url),
    {
      "@/stores/status": { useStatusStore: () => status },
      "@/core/playback/player": {
        usePlayer: () => ({ getSpectrumData: sample, setSpectrumDemand: demand }),
      },
      "@vueuse/core": {
        useDocumentVisibility: () => visibility,
        useElementSize: () => ({ width }),
        useRafFn,
      },
    },
    [],
    "",
    () => ({ ...props }),
    (tag) => Object.assign(createSfcHostNode(tag), tag === "canvas" ? { getContext } : {}),
  );
  cleanups.push(host.close);
  await Vue.nextTick();
  return {
    demand,
    tick: () => onFrame?.(),
    canvas: () => host.all().find((node) => node.tag === "canvas"),
    context,
    getContext,
    host,
    props,
    sample,
    status,
    useRafFn,
    visibility,
    width,
  };
}

it("每帧复用频谱缓冲和绘制上下文，一次填充所有柱形", async () => {
  const { tick, context, getContext, sample, useRafFn } = await fixture();
  expect(useRafFn).toHaveBeenCalledWith(expect.any(Function), { immediate: false, fpsLimit: 30 });
  tick();
  tick();

  expect(sample).toHaveBeenCalledTimes(2);
  expect(sample.mock.calls[1][0]).toBe(sample.mock.results[0].value);
  expect(getContext).toHaveBeenCalledExactlyOnceWith("2d");
  expect(context.roundRect).toHaveBeenCalledTimes(4);
  expect(context.fill).toHaveBeenCalledTimes(2);
  expect(context.fillStyle).toBe("#aaeeff");
});

it("绘制 mpv 的第一个频带，不跳过 Web Audio 的起始频点", async () => {
  const { tick, context } = await fixture(true);
  tick();
  expect(context.roundRect).toHaveBeenCalledTimes(2);
  expect(context.roundRect.mock.calls[0]?.slice(1, 4)).toEqual([0, expect.any(Number), 60]);
});

it("不可见或暂停时停止采样，恢复后继续绘制并在卸载时停止", async () => {
  const { host, tick, context, sample, demand, status, visibility } = await fixture();
  expect(demand).toHaveBeenLastCalledWith(true);
  for (const state of [
    { stop: () => (visibility.value = "hidden"), start: () => (visibility.value = "visible") },
    { stop: () => (status.playStatus = false), start: () => (status.playStatus = true) },
    { stop: () => (status.showFullPlayer = false), start: () => (status.showFullPlayer = true) },
  ]) {
    const calls = sample.mock.calls.length;
    const clears = context.clearRect.mock.calls.length;
    state.stop();
    await Vue.nextTick();
    expect(demand).toHaveBeenLastCalledWith(false);
    tick();
    tick();
    expect(sample).toHaveBeenCalledTimes(calls);
    expect(context.clearRect).toHaveBeenCalledTimes(clears + 1);

    state.start();
    await Vue.nextTick();
    expect(demand).toHaveBeenLastCalledWith(true);
    tick();
    expect(sample).toHaveBeenCalledTimes(calls + 1);
  }
  host.close();
  expect(demand).toHaveBeenLastCalledWith(false);
  tick();
  expect(sample).toHaveBeenCalledTimes(3);
});

it("画布响应容器宽度和高度变化，无关歌词更新不重挂载，淡化状态仍绘制", async () => {
  const { canvas, tick, getContext, host, props, sample, status, width } = await fixture();
  const originalCanvas = canvas();
  expect(originalCanvas?.props).toMatchObject({ width: 900, height: 60 });
  for (let i = 1; i <= 120; i++) status.lyricIndex = i;
  props.show = false;
  width.value = 1800;
  props.height = 70;
  await Vue.nextTick();

  expect(canvas()).toBe(originalCanvas);
  expect(canvas()?.props).toMatchObject({ width: 1600, height: 70 });
  expect(host.all().find((node) => node.tag === "div")?.props.style).toEqual({ opacity: "0.1" });
  tick();
  expect(getContext).toHaveBeenCalledOnce();
  expect(sample).toHaveBeenCalledOnce();

  width.value = 0;
  await Vue.nextTick();
  tick();
  expect(sample).toHaveBeenCalledOnce();
});
