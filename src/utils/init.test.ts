import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { effectScope } from "vue";
import type { PlatformFullscreen } from "@/platform/types";
import init from "./init";

const { platform, status, exitIfActive } = vi.hoisted(() => {
  const exitIfActive = vi.fn<PlatformFullscreen["exitIfActive"]>();
  return {
    platform: { fullscreen: null as Pick<PlatformFullscreen, "exitIfActive"> | null },
    status: { showFullPlayer: true, autoClose: { enable: false } },
    exitIfActive,
  };
});

vi.mock("@/platform", () => ({ platform }));
vi.mock("@/stores", () => ({
  useDataStore: () => ({ loadData: async () => {} }),
  useSettingStore: () => ({ language: "zh-CN" }),
  useStatusStore: () => status,
  useShortcutStore: () => ({ shortcutList: { closePlayer: { shortcut: "Escape" } } }),
}));
vi.mock("vue-i18n", () => ({ useI18n: () => ({ locale: {}, t: (key: string) => key }) }));
vi.mock("@/platform/shortcutSession", () => ({ shortcutSession: () => null }));
vi.mock("@/platform/droppedAudio", () => ({ toDroppedSong: vi.fn() }));
vi.mock("@/core/playback/player", () => ({ usePlayer: () => ({ initPlayer: vi.fn() }) }));
vi.mock("@/core/playback/audioManager", () => ({
  default: { setReplayGainEnabled: async () => {} },
}));
vi.mock("./log", () => ({ default: { success: vi.fn(), info: vi.fn() } }));

const messageError = vi.fn();
const target = Object.assign(new EventTarget(), {
  closest: () => null,
  $message: { error: messageError },
});
let scope: ReturnType<typeof effectScope>;

beforeEach(async () => {
  vi.stubGlobal("window", target);
  status.showFullPlayer = true;
  platform.fullscreen = { exitIfActive };
  exitIfActive.mockReset();
  messageError.mockClear();
  scope = effectScope();
  await scope.run(init);
});

afterEach(() => {
  scope.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function pressEscape() {
  target.dispatchEvent(
    Object.assign(new Event("keydown", { cancelable: true }), { code: "Escape" }),
  );
  await Promise.resolve();
}

it("Esc 先退出全屏并保持播放器展开，再按才收起播放器", async () => {
  exitIfActive.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

  await pressEscape();
  expect(exitIfActive).toHaveBeenCalledOnce();
  expect(status.showFullPlayer).toBe(true);

  await pressEscape();
  expect(status.showFullPlayer).toBe(false);

  await pressEscape();
  expect(exitIfActive).toHaveBeenCalledTimes(2);
});

it("退出全屏失败时保留播放器并提示重试", async () => {
  const failure = new Error("退出失败");
  vi.spyOn(console, "error").mockImplementation(() => {});
  exitIfActive.mockRejectedValueOnce(failure);

  await pressEscape();
  expect(status.showFullPlayer).toBe(true);
  expect(messageError).toHaveBeenCalledWith("common.fullscreen_failed");
});

it("不支持全屏的平台仍可按 Esc 收起播放器", async () => {
  platform.fullscreen = null;
  await pressEscape();
  expect(status.showFullPlayer).toBe(false);
});
