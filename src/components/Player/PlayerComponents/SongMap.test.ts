// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type App, createApp, h, nextTick, reactive, shallowRef } from "vue";
import { createI18n } from "vue-i18n";
import SongMap from "./SongMap.vue";
import SongMapLandscape from "./SongMapLandscape.vue";
import SongMapPosition from "./SongMapPosition.vue";
import { buildSongMapTerrain } from "./songMapTerrain";

const mocks = vi.hoisted(() => ({
  useStatus: vi.fn(),
  seek: vi.fn(),
  finish: vi.fn(),
  begin: vi.fn(),
}));
vi.mock("@/stores/status", () => ({ useStatusStore: mocks.useStatus }));
vi.mock("@/core/playback/player", () => ({
  usePlayer: () => ({ setSeek: mocks.seek, beginProgressDrag: mocks.begin }),
}));
vi.mock("naive-ui", async () => {
  const { ref } = await import("vue");
  return { useThemeVars: () => ref({ textColor1: "#eee", popoverColor: "#111" }) };
});

const status = reactive({ currentTime: 10_000, playStatus: true });
const relief = buildSongMapTerrain(100_000, [
  { start: 0, end: 60_000, kind: "verse", firstLine: "在山脚等待" },
  { start: 60_000, end: 100_000, kind: "chorus", firstLine: "翻过那座山" },
]);
const terrain = shallowRef(relief);
const track = shallowRef("first");
let app: App;
let host: HTMLElement;
let slider: HTMLElement;
let counts: { surface: number; landscape: number; position: number };
let captured: number | undefined;

function pointer(type: string, x: number, pointerType = "mouse", pointerId = 7) {
  const event = new MouseEvent(type, { clientX: x, bubbles: true });
  Object.assign(event, { isPrimary: true, pointerType, pointerId });
  slider.dispatchEvent(event);
}

function dot() {
  return host.querySelector<HTMLElement>(".song-map-dot")!;
}

beforeEach(async () => {
  vi.clearAllMocks();
  status.currentTime = 10_000;
  status.playStatus = true;
  mocks.useStatus.mockReturnValue(status);
  mocks.begin.mockReturnValue(mocks.finish);
  mocks.seek.mockImplementation((time: number) => {
    status.currentTime = time;
  });
  mocks.finish.mockImplementation((time?: number) => {
    if (time !== undefined) status.currentTime = time;
  });
  terrain.value = relief;
  track.value = "first";
  counts = { surface: 0, landscape: 0, position: 0 };
  host = document.createElement("div");
  document.body.append(host);
  app = createApp({ render: () => h(SongMap, { terrain: terrain.value, track: track.value }) });
  app.use(
    createI18n({
      legacy: false,
      locale: "zh",
      messages: { zh: { song_map: { title: "歌曲地图", verse: "主歌", chorus: "副歌" } } },
    }),
  );
  app.mixin({
    updated() {
      if (this.$.type === SongMap) counts.surface++;
      if (this.$.type === SongMapLandscape) counts.landscape++;
      if (this.$.type === SongMapPosition) counts.position++;
    },
  });
  app.mount(host);
  slider = host.querySelector<HTMLElement>("[role=slider]")!;
  slider.getBoundingClientRect = () => new DOMRect(40, 0, 320, 56);
  captured = undefined;
  slider.setPointerCapture = (id) => {
    captured = id;
  };
  slider.hasPointerCapture = (id) => captured === id;
  slider.releasePointerCapture = () => {
    captured = undefined;
  };
  await nextTick();
  await nextTick();
  counts = { surface: 0, landscape: 0, position: 0 };
});

afterEach(() => {
  app.unmount();
  host.remove();
});

it("指针点击按整条地形线性跳转，hover 展示段落与首句", async () => {
  pointer("pointermove", 280);
  await nextTick();
  expect(host.querySelector(".song-map-inspector")?.textContent).toContain("01:15副歌翻过那座山");
  pointer("pointerdown", 280);
  pointer("pointerup", 280);
  await nextTick();
  expect(mocks.finish).toHaveBeenCalledExactlyOnceWith(75_000);
  expect(slider.getAttribute("aria-valuetext")).toBe("01:15");
});

it("低置信度的隆起在 hover 保留时间与首句，但不显示段落名称", async () => {
  terrain.value = buildSongMapTerrain(100_000, [
    { start: 0, end: 60_000, kind: "verse" },
    {
      start: 60_000,
      end: 100_000,
      kind: "verse",
      firstLine: "翻过那座山",
      chorusEvidence: {
        start: 60_000,
        end: 100_000,
        repeated: true,
        chorusStructure: false,
        conflictingStructure: false,
      },
    },
  ]);
  pointer("pointermove", 280);
  await nextTick();
  expect(host.querySelector(".song-map-inspector")?.textContent).toBe("01:15翻过那座山");
});

it("触屏拖动只预览，释放后才提交；取消后撤销预览不跳转", async () => {
  pointer("pointerdown", 72, "touch");
  pointer("pointermove", 200, "touch");
  await nextTick();
  expect(captured).toBe(7);
  expect(dot().style.left).toBe("50%");
  expect(mocks.finish).not.toHaveBeenCalled();
  expect(status.currentTime).toBe(10_000);
  pointer("pointerup", 400, "touch");
  await nextTick();
  expect(mocks.finish).toHaveBeenCalledExactlyOnceWith(100_000);
  expect(captured).toBeUndefined();
  expect(host.querySelector(".song-map-inspector")).toBeNull();
  pointer("pointerdown", 120, "touch");
  pointer("pointercancel", 120, "touch");
  await nextTick();
  expect(mocks.finish).toHaveBeenLastCalledWith(undefined);
  expect(dot().style.left).toBe("100%");
});

it("方向键微调，与全局组合键不冲突，未知时长禁用 seek", async () => {
  const key = (key: string, metaKey = false) =>
    slider.dispatchEvent(
      new KeyboardEvent("keydown", { key, metaKey, bubbles: true, cancelable: true }),
    );
  expect(key("ArrowRight")).toBe(false);
  expect(mocks.seek).toHaveBeenLastCalledWith(11_000);
  expect(key("ArrowLeft", true)).toBe(true);
  expect(mocks.seek).toHaveBeenCalledTimes(1);
  terrain.value = buildSongMapTerrain(0, []);
  await nextTick();
  expect(slider.tabIndex).toBe(-1);
  expect(slider.getAttribute("aria-disabled")).toBe("true");
  pointer("pointerdown", 200);
  expect(mocks.begin).not.toHaveBeenCalled();
  expect(key("ArrowLeft")).toBe(true);
});

it("120 次播放进度只更新光点层；暂停保持位置；切歌才重绘地形并取消旧拖动", async () => {
  const ridge = () =>
    host.querySelector(".song-map-landscape path[id$='-ridge']")?.getAttribute("d");
  const previous = ridge();
  for (let i = 1; i <= 120; i++) {
    status.currentTime = 10_000 + 16 * i;
    await nextTick();
  }
  expect(counts).toEqual({ surface: 0, landscape: 0, position: 120 });
  expect(ridge()).toBe(previous);
  expect(dot().style.left).not.toBe("10%");
  const pausedPosition = dot().style.left;
  status.playStatus = false;
  await nextTick();
  expect(dot().style.left).toBe(pausedPosition);
  expect(counts.position).toBe(120);

  pointer("pointerdown", 200);
  track.value = "second";
  terrain.value = buildSongMapTerrain(80_000, []);
  status.currentTime = 0;
  await nextTick();
  expect(mocks.finish).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(counts.landscape).toBe(1);
  expect(ridge()).not.toBe(previous);
  expect(dot().style.left).toBe("0%");
});
