import { emitHostEvent, mountProductionSfc } from "@/test/productionSfc";
import type { SongInfo } from "@/types/main.hemusic";
import { songEqual } from "@/utils/song";
import { isEmpty } from "lodash-es";
import { expect, it, vi } from "vitest";
import { defineComponent, ref } from "vue";

const song = (id: string): SongInfo => ({
  id,
  platform: "qq",
  name: id,
  subtitle: "",
  mv_id: "",
  album: "",
  artists: [],
  links: [],
  cover: "",
  duration: 180,
});

it.each([
  { mode: "play-list", entry: "list", singleClick: false, inserts: false },
  { mode: "keep-queue", entry: "list", singleClick: true, inserts: true },
  { mode: "play-list", entry: "single", singleClick: false, inserts: true },
])(
  "$entry in $mode mode: routes the song row activation",
  ({ mode, entry, singleClick, inserts }) => {
    const addNextSong = vi.fn();
    const updatePlayList = vi.fn();
    const songs = [song("first"), song("second")];
    const EmptyMenu = defineComponent({ render: () => null });
    const host = mountProductionSfc(
      new URL("./SongList.vue", import.meta.url),
      {
        "@/stores": {
          useSettingStore: () => ({ listSongPlayMode: mode }),
          useStatusStore: () => ({ listSortField: "default" }),
        },
        "@/stores/music": { useMusicStore: () => ({ playSong: songs[0] }) },
        "@/utils/meta": {},
        "@/utils/song": { songEqual },
        "@/utils/chapterSort": {},
        "@/core/playback/player": { usePlayer: () => ({ addNextSong, updatePlayList }) },
        "@/composables/useMobile": { useMobile: () => ({ isSmallScreen: ref(singleClick) }) },
        "@/components/Menu/SongListMenu.vue": { default: EmptyMenu },
        "@/components/Menu/MobileSongMenu.vue": { default: EmptyMenu },
        "@/components/UI/VirtualScroll.vue": {
          default: defineComponent({
            props: ["items"],
            setup:
              (props, { slots }) =>
              () =>
                slots.default?.({ item: props.items[1], index: 1 }),
          }),
        },
        "lodash-es": { isEmpty },
        "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
        fixture: {
          useElementSize: () => ({ height: ref(0), stop: () => {} }),
          onBeforeRouteLeave: () => {},
          vTouchContextMenu: {},
        },
      },
      ["SongCard"],
      'import { computed, nextTick, onActivated, onBeforeUnmount, ref } from "vue"; import { useElementSize, onBeforeRouteLeave, vTouchContextMenu } from "fixture";',
      { data: songs, songRowAction: entry, singleClickAction: singleClick, showHeader: false },
    );
    try {
      const row = host.all().find((node) => node.tag === "SongCard");
      if (!row) throw new Error("Missing song row");
      const event = { stopPropagation: () => {} };
      emitHostEvent(row, singleClick ? "onDblclick" : "onClick", event);
      expect(addNextSong).not.toHaveBeenCalled();
      expect(updatePlayList).not.toHaveBeenCalled();

      emitHostEvent(row, singleClick ? "onClick" : "onDblclick", event);
      if (inserts) {
        expect(addNextSong).toHaveBeenCalledExactlyOnceWith(songs[1], true);
        expect(updatePlayList).not.toHaveBeenCalled();
      } else {
        expect(updatePlayList).toHaveBeenCalledExactlyOnceWith(songs, songs[1], undefined);
        expect(addNextSong).not.toHaveBeenCalled();
      }
    } finally {
      host.close();
    }
  },
);
