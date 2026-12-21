// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { type App, createApp, h, nextTick, reactive } from "vue";
import FullPlayerProgress from "./FullPlayerProgress.vue";

const mocks = vi.hoisted(() => ({ settings: vi.fn() }));
vi.mock("@/stores/setting", () => ({ useSettingStore: mocks.settings }));
vi.mock("./SongMapMode.vue", () => ({
  default: { render: () => h("div", { role: "slider", class: "song-map-surface", tabindex: 0 }) },
}));

let app: App;
let host: HTMLElement;

afterEach(() => {
  app.unmount();
  host.remove();
});

function mountProgress(enabled: boolean) {
  const settings = reactive({ songMapEnabled: enabled });
  mocks.settings.mockReturnValue(settings);
  host = document.createElement("div");
  document.body.append(host);
  app = createApp({
    render: () =>
      h(FullPlayerProgress, null, {
        before: () => h("time", "0:00"),
        after: () => h("time", "3:30"),
        default: () => h("div", { role: "slider", class: "player-slider" }),
      }),
  });
  app.mount(host);
  return settings;
}

it("仅设置决定使用普通进度条或地图，切换时复用两侧时间", async () => {
  const settings = mountProgress(false);
  const times = Array.from(host.querySelectorAll("time"));
  expect(host.querySelector('[role="slider"]')?.className).toBe("player-slider");
  expect(host.querySelector(".song-map-surface")).toBeNull();

  settings.songMapEnabled = true;
  await nextTick();
  expect(host.querySelector(".player-slider")).toBeNull();
  expect(host.querySelector('[role="slider"]')?.className).toBe("song-map-surface");
  expect(Array.from(host.querySelectorAll("time"))).toEqual(times);

  settings.songMapEnabled = false;
  await nextTick();
  expect(host.querySelector(".song-map-surface")).toBeNull();
  expect(host.querySelector('[role="slider"]')?.className).toBe("player-slider");
});

it("启用时直接显示地图，点按、移开或按 Escape 都不会切换进度条", async () => {
  mountProgress(true);
  const surface = host.querySelector(".song-map-surface")!;
  expect(surface).not.toBeNull();
  expect(host.querySelector(".player-slider, button")).toBeNull();
  for (const type of ["pointerdown", "pointerup", "pointerleave"]) {
    surface.dispatchEvent(new Event(type, { bubbles: true }));
  }
  surface.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await nextTick();
  expect(host.querySelector(".song-map-surface")).toBe(surface);
});
