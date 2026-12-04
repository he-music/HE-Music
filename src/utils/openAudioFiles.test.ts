import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformAdapter } from "@/platform/types";
import { handleOpenAudioShortcut, openAudioFiles } from "./openAudioFiles";

const { platform, open } = vi.hoisted(() => {
  const open = vi.fn<() => Promise<void>>();
  const platform: { os: PlatformAdapter["os"]; audioDrop?: { open: typeof open } } = {
    os: "linux",
    audioDrop: { open },
  };
  return { platform, open };
});
vi.mock("@/platform", () => ({ platform }));

beforeEach(() => {
  platform.os = "linux";
  platform.audioDrop = { open };
});

afterEach(() => {
  vi.unstubAllGlobals();
  open.mockReset();
});

function ctrlO(overrides: Partial<Parameters<typeof handleOpenAudioShortcut>[0]> = {}) {
  return {
    key: "o",
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    repeat: false,
    defaultPrevented: false,
    isComposing: false,
    preventDefault: vi.fn(),
    ...overrides,
  };
}

describe("打开音频文件", () => {
  it.each(["win32", "linux"] as const)("%s 拦截 Ctrl+O 并忽略长按", (os) => {
    platform.os = os;
    const start = vi.fn();
    const event = ctrlO();
    expect(handleOpenAudioShortcut(event, start)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(handleOpenAudioShortcut(ctrlO({ repeat: true }), start)).toBe(true);
    expect(start).toHaveBeenCalledOnce();
  });

  it("macOS 和网页端由各自的原生快捷键处理", () => {
    const start = vi.fn();
    const event = ctrlO();
    platform.os = "darwin";
    expect(handleOpenAudioShortcut(event, start)).toBe(false);
    platform.os = "win32";
    platform.audioDrop = undefined;
    expect(handleOpenAudioShortcut(event, start)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("不处理其他修饰键、组合输入或已处理的事件", () => {
    platform.os = "linux";
    const start = vi.fn();
    for (const overrides of [{ altKey: true }, { isComposing: true }, { defaultPrevented: true }]) {
      expect(handleOpenAudioShortcut(ctrlO(overrides), start)).toBe(false);
    }
    expect(start).not.toHaveBeenCalled();
  });

  it("取消时无提示，打开失败时提示一次", async () => {
    const error = vi.fn();
    vi.stubGlobal("window", { $message: { error } });
    open.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error());
    await openAudioFiles("打开失败");
    expect(error).not.toHaveBeenCalled();
    await openAudioFiles("打开失败");
    expect(open).toHaveBeenCalledTimes(2);
    expect(error).toHaveBeenCalledExactlyOnceWith("打开失败");
  });
});
