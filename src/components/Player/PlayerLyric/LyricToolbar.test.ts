import { afterEach, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { emitHostEvent, flushSfcHost, mountProductionSfc } from "@/test/productionSfc";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((close) => close()));

function mount(compact: boolean, options: { canSearch?: boolean; hasManual?: boolean } = {}) {
  const push = vi.fn();
  const openSetting = vi.fn();
  const close = vi.fn();
  const style = vi.fn();
  const search = vi.fn();
  const restore = vi.fn();
  const status = { showFullPlayer: true, getSongOffset: () => 0 };
  const host = mountProductionSfc(
    new URL("./LyricToolbar.vue", import.meta.url),
    {
      "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
      "@/stores": {
        useMusicStore: () => ({ playSong: { id: 1, platform: "test" } }),
        useStatusStore: () => status,
      },
      "@/utils/modal": { openSetting, openCopyLyrics: vi.fn() },
      "@/router": { default: { push } },
      "../PlayerStylePanel.vue": { default: { render: () => null } },
      "naive-ui": {
        NDropdown: defineComponent({
          inheritAttrs: false,
          setup(_props, { attrs, slots }) {
            return () => h("NDropdown", attrs, slots.default?.());
          },
        }),
      },
    },
    ["SvgIcon", "NPopover", "NFlex", "NInputNumber", "NButton"],
    'import { NDropdown } from "naive-ui";',
    { compact, ...options, onClose: close, onStyle: style, onSearch: search, onRestore: restore },
  );
  cleanups.push(host.close);
  const click = (label: string) => {
    const button = host.all().find((node) => node.props["aria-label"] === label);
    if (!button) throw new Error(`Missing lyric toolbar button: ${label}`);
    emitHostEvent(button, "onClick");
  };
  return { ...host, click, status, push, openSetting, close, style, search, restore };
}

it("closes the phone/tablet player and routes directly to lyric settings", async () => {
  const host = mount(true);
  host.click("lyricToolbar.settings");
  await flushSfcHost();
  expect(host.close).toHaveBeenCalledOnce();
  expect(host.status.showFullPlayer).toBe(false);
  expect(host.push).toHaveBeenCalledExactlyOnceWith({
    path: "/setting",
    query: { type: "lyrics" },
  });
  expect(host.openSetting).not.toHaveBeenCalled();
});

it("keeps the desktop settings dialog", async () => {
  const host = mount(false);
  host.click("lyricToolbar.settings");
  await flushSfcHost();
  expect(host.status.showFullPlayer).toBe(true);
  expect(host.openSetting).toHaveBeenCalledExactlyOnceWith("lyrics");
  expect(host.push).not.toHaveBeenCalled();
});

it("opens mobile style options in the existing lyric options surface", async () => {
  const host = mount(true);
  host.click("setting.play.style");
  await flushSfcHost();
  expect(host.style).toHaveBeenCalledOnce();
  expect(host.close).not.toHaveBeenCalled();
  expect(host.push).not.toHaveBeenCalled();
  expect(host.all().filter((node) => node.tag === "NPopover")).toHaveLength(1);
});

it.each([
  { options: { canSearch: true }, label: "lyricSearch.title", action: "search", icon: "Search" },
  {
    options: { hasManual: true },
    label: "lyricSearch.restore",
    action: "restore",
    icon: "Refresh",
  },
] as const)(
  "opens the only desktop version action directly from its icon: $action",
  ({ options, label, action, icon }) => {
    const host = mount(false, options);
    expect(host.all().some((node) => node.tag === "NDropdown")).toBe(false);
    const button = host.all().find((node) => node.props["aria-label"] === label)!;
    expect(button.text).toBe("");
    expect(button.children.some((node) => node.tag === "text" && node.text.trim())).toBe(false);
    expect(button.children.some((node) => node.props.name === icon)).toBe(true);
    host.click(label);
    expect(host[action]).toHaveBeenCalledOnce();
  },
);

it("hides desktop version actions when neither is available", () => {
  const host = mount(false);
  expect(host.all().some((node) => node.props.class === "version-actions")).toBe(false);
});

it("groups both desktop version actions under a menu icon", async () => {
  const host = mount(false, { canSearch: true, hasManual: true });
  const dropdown = host.all().find((node) => node.tag === "NDropdown")!;
  expect(dropdown.props.options).toEqual([
    { key: "search", label: "lyricSearch.title" },
    { key: "restore", label: "lyricSearch.restore" },
  ]);
  const triggers = host.all().filter((node) => node.props["aria-haspopup"] === "menu");
  expect(triggers).toHaveLength(1);
  expect(triggers[0].props["aria-label"]).toBe("lyricToolbar.versions");
  expect(triggers[0].text).toBe("");
  expect(triggers[0].children.map((child) => child.props.name)).toEqual(["Search", "Down"]);
  const focus = vi.fn();
  const trigger = Object.assign(triggers[0], { focus });
  emitHostEvent(dropdown, "onUpdate:show", true);
  await flushSfcHost();
  expect(focus).toHaveBeenCalledOnce();
  expect(trigger.props["aria-expanded"]).toBe(true);
  const stopPropagation = vi.fn();
  emitHostEvent(trigger, "onKeydown", { key: "Escape", stopPropagation });
  await flushSfcHost();
  expect(trigger.props["aria-expanded"]).toBe(false);
  expect(stopPropagation).toHaveBeenCalledOnce();
  emitHostEvent(dropdown, "onSelect", "restore");
  expect(host.restore).toHaveBeenCalledOnce();
  expect(host.search).not.toHaveBeenCalled();
});

it("lists version actions directly in the compact lyric tools", () => {
  const host = mount(true, { canSearch: true, hasManual: true });
  expect(host.all().some((node) => node.tag === "NDropdown")).toBe(false);
  const actions = host.all().find((node) => node.props.class === "version-actions")!;
  const buttons = actions.children.filter((node) => node.tag === "button");
  expect(
    buttons.map((button) =>
      button.children
        .filter((child) => child.tag === "text")
        .map((child) => child.text)
        .join("")
        .trim(),
    ),
  ).toEqual(["lyricSearch.title", "lyricSearch.restore"]);
  emitHostEvent(buttons[0], "onClick");
  expect(host.search).toHaveBeenCalledOnce();
  expect(host.close).toHaveBeenCalledOnce();
});
