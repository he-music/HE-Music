// @vitest-environment jsdom

import { NConfigProvider, NDropdown, NPopover, type GlobalThemeOverrides } from "naive-ui";
import { afterEach, expect, it, vi } from "vitest";
import { createApp, h, nextTick, reactive } from "vue";
import PlayerProvider from "./PlayerProvider.vue";

const { useStatusStore } = vi.hoisted(() => ({ useStatusStore: vi.fn() }));
vi.mock("@/stores", () => ({ useStatusStore }));

let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());

it("播放器的样式弹窗和播放模式菜单共用原有的半透明底色", async () => {
  const status = reactive({ playerMainColor: { r: 239, g: 239, b: 239 } });
  useStatusStore.mockReturnValue(status);
  const appTheme: GlobalThemeOverrides = {
    common: { popoverColor: "#fff" },
    Popover: { color: "#fff" },
  };
  const dropdown = (className: string) =>
    h(
      NDropdown,
      {
        class: className,
        show: true,
        animated: false,
        to: false,
        options: [{ label: "播放模式", key: "play-mode" }],
      },
      { default: () => h("button", "播放模式") },
    );
  const root = document.createElement("div");
  document.body.append(root);
  const app = createApp({
    render: () =>
      h(
        NConfigProvider,
        { themeOverrides: appTheme },
        {
          default: () => [
            dropdown("app-menu"),
            h(PlayerProvider, null, {
              default: () => [
                dropdown("player-menu"),
                h(
                  NPopover,
                  { class: "player-lyric-popover", show: true, animated: false, to: false },
                  {
                    trigger: () => h("button", "样式"),
                    default: () => "样式",
                  },
                ),
              ],
            }),
          ],
        },
      ),
  });
  app.component("NConfigProvider", NConfigProvider).mount(root);
  cleanup = () => {
    app.unmount();
    root.remove();
  };

  const cssVar = (selector: string, name: string) =>
    root.querySelector<HTMLElement>(selector)?.style.getPropertyValue(name);
  const expectPlayerMenuColors = (rgb: string) => {
    const background = `rgba(${rgb}, 0.2)`;
    const text = `rgba(${rgb}, 0.82)`;
    expect(cssVar(".app-menu", "--n-color")).toBe("#fff");
    expect(cssVar(".player-menu", "--n-color")).toBe(background);
    expect(cssVar(".player-lyric-popover", "--n-color")).toBe(background);
    expect(cssVar(".player-menu", "--n-option-text-color")).toBe(text);
    expect(cssVar(".player-lyric-popover", "--n-text-color")).toBe(text);
  };
  await nextTick();
  expectPlayerMenuColors("239,239,239");

  status.playerMainColor = { r: 20, g: 30, b: 40 };
  await nextTick();
  expectPlayerMenuColors("20,30,40");
});
