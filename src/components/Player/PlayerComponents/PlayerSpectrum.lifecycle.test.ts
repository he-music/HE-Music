import { afterEach, expect, it, vi } from "vitest";
import * as Vue from "vue";
import { createSfcHostNode, mountProductionSfc } from "@/test/productionSfc";
import * as spectrumBands from "./spectrumBands";
import * as spectrumEnvelope from "./spectrumEnvelope";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((close) => close()));

async function fixture() {
  const status = Vue.reactive({ showFullPlayer: true, playStatus: true, lyricIndex: 0 });
  const props = Vue.reactive({ show: true, height: 60, color: "#aaeeff" });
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
    const data = buffer ?? new Uint8Array(256);
    data[10] = 255;
    return data;
  });
  type Draw = (frame: { delta: number }) => void;
  let onFrame: Draw | undefined;
  const pause = vi.fn(() => {
    onFrame = undefined;
  });
  const useRafFn = vi.fn((draw: Draw) => {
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
        usePlayer: () => ({
          getSpectrumData: sample,
          setSpectrumDemand: demand,
          spectrumSampleRate: 48_000,
        }),
      },
      "./spectrumBands": spectrumBands,
      "./spectrumEnvelope": spectrumEnvelope,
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
    tick: (delta = 30) => onFrame?.({ delta }),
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

it("跳过直流频点，避免中心柱固定在最高", async () => {
  const { tick, context, sample } = await fixture();
  sample.mockImplementation(() => {
    const data = new Uint8Array(256);
    data[0] = 255;
    return data;
  });
  tick();
  expect(context.roundRect).not.toHaveBeenCalled();
});

it("将 12 kHz 画在外侧，同时略过 16 kHz 以上的频点", async () => {
  const { tick, context, sample } = await fixture();
  sample.mockImplementation(() => {
    const data = new Uint8Array(256);
    data[1] = 255; // 93.75 Hz
    data[128] = 102; // 12 kHz
    data[192] = 255; // 18 kHz
    return data;
  });

  tick();

  expect(context.roundRect).toHaveBeenCalledTimes(4);
  const [low, , high] = context.roundRect.mock.calls;
  expect(low[0]).toBe(450);
  expect(high[0]).toBeGreaterThan(800);
  expect(high[3]).toBeCloseTo(15.17);
});

it("鼓点后即使输入归零，柱形仍按时间平顺回落", async () => {
  const { tick, context, sample } = await fixture();
  tick();
  const peak = context.roundRect.mock.calls[0][3];
  expect(peak).toBeCloseTo(37.93);

  sample.mockImplementation((buffer) => (buffer ?? new Uint8Array(256)).fill(0));
  context.roundRect.mockClear();
  tick(180);
  expect(context.roundRect.mock.calls[0][3] / peak).toBeCloseTo(0.368);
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
