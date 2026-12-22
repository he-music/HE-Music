import { afterEach, expect, it, vi } from "vitest";
import { h, ref } from "vue";
import { flushSfcHost, mountProductionSfc } from "@/test/productionSfc";
import { isPVLyricRenderer } from "@/utils/lyric/renderer";

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((close) => close()));

it.each(["amll", "52hz"])(
  "keeps %s mounted when switching between mobile controls and desktop layout",
  async (renderer) => {
    const compact = ref(true);
    const time = ref(0);
    const lrc = ref(false);
    const yrc = ref(false);
    const status = { playStatus: true, pureLyricMode: true, getSongOffset: () => 0 };
    const host = mountProductionSfc(
      new URL("./index.vue", import.meta.url),
      {
        "@/composables/useOverlayBack": { useOverlayBack: vi.fn() },
        "@/composables/useMobile": {
          useMobile: () => ({ isMobilePlayer: compact }),
        },
        "@/stores": {
          useMusicStore: () => ({
            playSong: { id: 1, platform: "test" },
            get isHasLrc() {
              return lrc.value;
            },
            get isHasYrc() {
              return yrc.value;
            },
          }),
          useSettingStore: () => ({ lyricRenderer: renderer, showYrc: true }),
          useStatusStore: () => status,
        },
        "@/core/playback/player": { usePlayer: () => ({}) },
        "@/utils/lyric/renderer": { isPVLyricRenderer },
        "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
        "./AMLyric.vue": { __esModule: true, default: { render: () => h("am-lyric") } },
        "./PVLyric.vue": { __esModule: true, default: { render: () => h("pv-lyric") } },
        "./LyricToolbar.vue": { default: { render: () => h("lyric-toolbar") } },
        "./LyricEmptyActions.vue": { default: { render: () => h("empty-actions") } },
        "@/composables/useManualLyricActions": {
          useManualLyricActions: () => ({ canSearch: true, hasManual: false }),
        },
        "../PlayerStylePanel.vue": { default: { render: () => null } },
        "../PlayerComponents/MobilePlayButton.vue": {
          default: { render: () => h("mobile-play-button") },
        },
        "@/core/playback/audioManager": { default: { on: vi.fn(), off: vi.fn() } },
        "@/components/LyricStage/useLyricPlaybackClock": { useLyricPlaybackClock: () => time },
        "@vueuse/core": {
          useMediaQuery: () => compact,
          useDocumentVisibility: () => ref("visible"),
        },
      },
      ["AMLyric", "DefaultLyric", "NPopover", "NButton", "SvgIcon"],
      'import { computed, ref, watch, defineAsyncComponent } from "vue"; import { useMediaQuery, useDocumentVisibility } from "@vueuse/core";',
    );
    cleanups.push(host.close);
    await flushSfcHost();
    const find = (tag: string) => host.all().find((node) => node.tag === tag);
    const pv = host.all().find((node) => node.tag === "pv-lyric");
    const body = host.all().find((node) => node.props.class === "lyric-body");
    expect(find("empty-actions")?.parent).toBe(body);
    expect(find("am-lyric")).toBeUndefined();
    if (renderer === "52hz") {
      expect(pv?.props.mode).toBe("52hz");
      expect(pv?.props["full-bleed"]).toBe(false);
    }
    // 普通歌词和仅有逐字歌词的歌曲都应进入有词状态。
    if (renderer === "amll") yrc.value = true;
    else lrc.value = true;
    await flushSfcHost();
    expect(find("empty-actions")).toBeUndefined();
    expect(find(renderer === "amll" ? "am-lyric" : "pv-lyric")).toBeDefined();
    const findPlay = () => host.all().find((node) => node.props.class === "lyric-play-button");
    const stage = host.all().find((node) => node.props.class === "lyric-stage");
    expect(host.all().some((node) => node.props.class === "mobile-lyric-controls")).toBe(true);
    expect(findPlay()?.tag).toBe("mobile-play-button");
    expect(findPlay()?.props.compact).toBe("");

    compact.value = false;
    await flushSfcHost();
    expect(findPlay()).toBeUndefined();
    expect(host.all().some((node) => node.props.class === "mobile-lyric-controls")).toBe(false);
    expect(host.all().find((node) => node.props.class === "lyric-stage")).toBe(stage);
    expect(find("lyric-toolbar")?.props["can-search"]).toBe(true);
    if (renderer === "52hz") {
      expect(host.all().find((node) => node.tag === "pv-lyric")).toBe(pv);
      expect(pv?.props["full-bleed"]).toBe(true);
    }
    lrc.value = false;
    yrc.value = false;
    await flushSfcHost();
    expect(find("empty-actions")?.parent).toBe(body);
    expect(find("lyric-toolbar")?.props["can-search"]).toBe(false);
    expect(find("pv-lyric")).toBe(pv);
  },
);
