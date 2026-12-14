<template>
  <div
    :class="[
      'player-lyric',
      {
        compact: compactToolbar,
        monet: settingStore.lyricRenderer === 'monet',
        partita: settingStore.lyricRenderer === 'partita',
        kinetic: settingStore.lyricRenderer === 'kinetic',
        classic: settingStore.lyricRenderer === 'classic',
        pv: isPV,
      },
    ]"
  >
    <!-- 歌词内容 -->
    <div class="lyric-body">
      <div v-if="hasLyrics || isPV" class="lyric-stage">
        <AMLyric v-if="settingStore.lyricRenderer === 'amll'" :clock="lyricClock" />
        <MonetLyric v-else-if="settingStore.lyricRenderer === 'monet'" :clock="lyricClock" />
        <PartitaLyric v-else-if="settingStore.lyricRenderer === 'partita'" :clock="lyricClock" />
        <ClassicLyric v-else-if="settingStore.lyricRenderer === 'classic'" :clock="lyricClock" />
        <KineticLyric v-else-if="settingStore.lyricRenderer === 'kinetic'" :clock="lyricClock" />
        <PVLyric
          v-else-if="isPVLyricRenderer(settingStore.lyricRenderer)"
          :mode="settingStore.lyricRenderer"
          :clock="lyricClock"
          :full-bleed="statusStore.pureLyricMode && !compactToolbar"
        />
        <DefaultLyric v-else :clock="lyricClock" />
      </div>
      <LyricEmptyActions v-if="!hasLyrics" class="stage-empty-actions" :show-fallback="!isPV" />
    </div>
    <!-- 歌词菜单 -->
    <div v-if="compactToolbar" class="mobile-lyric-controls" @touchstart.stop>
      <n-popover
        raw
        v-model:show="toolbarShow"
        trigger="click"
        placement="top-start"
        :show-arrow="false"
        style="padding: 0; border-radius: 12px"
      >
        <template #trigger>
          <button
            type="button"
            ref="toolbarTrigger"
            class="lyric-tools-button"
            :aria-label="t('lyricToolbar.label')"
            :aria-expanded="toolbarShow"
            aria-haspopup="dialog"
            @click.stop
            @touchstart.stop
            @keydown.esc.stop="closeToolbar"
          >
            <span>{{ t("lyricToolbar.shortLabel") }}</span>
          </button>
        </template>
        <div
          role="dialog"
          :class="{ 'lyric-style-options': toolbarView === 'style' }"
          :aria-label="t(toolbarView === 'style' ? 'setting.play.style' : 'lyricToolbar.label')"
          @keydown.esc.stop="closeToolbar"
        >
          <template v-if="toolbarView === 'style'">
            <button type="button" class="options-back" @click="toolbarView = 'tools'">
              <span aria-hidden="true">←</span>
              {{ t("lyricToolbar.label") }}
            </button>
            <PlayerStylePanel />
          </template>
          <LyricToolbar
            v-else
            compact
            :has-lyrics="hasLyrics"
            :can-search="hasLyrics && canSearch"
            :has-manual="hasLyrics && hasManual"
            :restoring="restoring"
            @close="toolbarShow = false"
            @style="toolbarView = 'style'"
            @search="search"
            @restore="restore"
          />
        </div>
      </n-popover>
      <MobilePlayButton compact class="lyric-play-button" />
    </div>
    <LyricToolbar
      v-else
      class="lyric-menu"
      :has-lyrics="hasLyrics"
      :can-search="hasLyrics && canSearch"
      :has-manual="hasLyrics && hasManual"
      :restoring="restoring"
      @search="search"
      @restore="restore"
    />
  </div>
</template>

<script setup lang="ts">
import { useMobile } from "@/composables/useMobile";
import { useMusicStore, useSettingStore, useStatusStore } from "@/stores";
import { usePlayer } from "@/utils/player";
import { isPVLyricRenderer } from "@/utils/lyric/renderer";
import { useI18n } from "vue-i18n";
import LyricToolbar from "./LyricToolbar.vue";
import LyricEmptyActions from "./LyricEmptyActions.vue";
import MobilePlayButton from "../PlayerComponents/MobilePlayButton.vue";
import PlayerStylePanel from "../PlayerStylePanel.vue";
import audioManager from "@/utils/audioManager";
import { useLyricPlaybackClock } from "@/components/LyricStage/useLyricPlaybackClock";
import { useOverlayBack } from "@/composables/useOverlayBack";
import { useManualLyricActions } from "@/composables/useManualLyricActions";

const AMLyric = defineAsyncComponent(() => import("./AMLyric.vue"));
const MonetLyric = defineAsyncComponent(() => import("./MonetLyric.vue"));
const PartitaLyric = defineAsyncComponent(() => import("./PartitaLyric.vue"));
const KineticLyric = defineAsyncComponent(() => import("./KineticLyric.vue"));
const ClassicLyric = defineAsyncComponent(() => import("./ClassicLyric.vue"));
const PVLyric = defineAsyncComponent(() => import("./PVLyric.vue"));

const musicStore = useMusicStore();
const settingStore = useSettingStore();
const statusStore = useStatusStore();
const player = usePlayer();
const { t } = useI18n();
const { isMobilePlayer: compactToolbar } = useMobile();
const { canSearch, hasManual, restoring, search, restore } = useManualLyricActions();
const hasLyrics = computed(
  () => musicStore.isHasLrc || (musicStore.isHasYrc && settingStore.showYrc),
);
const isPV = computed(() => isPVLyricRenderer(settingStore.lyricRenderer));
const toolbarShow = ref(false);
const toolbarView = ref<"tools" | "style">("tools");
watch(toolbarShow, (show) => {
  if (!show) toolbarView.value = "tools";
});
const toolbarTrigger = ref<HTMLButtonElement>();
const closeToolbar = () => {
  toolbarShow.value = false;
  toolbarTrigger.value?.focus();
};
useOverlayBack(toolbarShow, closeToolbar);

/**
 * 当前歌曲 id
 */
const currentSong = computed(() => musicStore.playSong);

watch([() => currentSong.value.id, () => currentSong.value.platform, compactToolbar], () => {
  toolbarShow.value = false;
});
const documentVisibility = useDocumentVisibility();
const playSeek = useLyricPlaybackClock({
  playing: () => statusStore.playStatus,
  visible: () => documentVisibility.value === "visible" && (hasLyrics.value || isPV.value),
  identity: () => `${currentSong.value.platform}-${currentSong.value.id}`,
  offset: () => statusStore.getSongOffset(currentSong.value),
  readTime: () => player.getSeek(),
  subscribeSeek: (sample) => {
    audioManager.on("seeked", sample);
    audioManager.on("loadedmetadata", sample);
    return () => {
      audioManager.off("seeked", sample);
      audioManager.off("loadedmetadata", sample);
    };
  },
});
const lyricClock = { time: playSeek };
</script>

<style lang="scss" scoped>
.player-lyric {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  .lyric-body {
    position: relative;
    height: 100%;
    min-height: 0;
  }
  .stage-empty-actions {
    position: absolute;
    top: 50%;
    left: 50%;
    width: max-content;
    max-width: 100%;
    transform: translate(-50%, -50%);
  }
  .lyric-stage {
    width: 100%;
    height: 100%;
    min-height: 0;
    filter: drop-shadow(0px 4px 6px rgba(0, 0, 0, 0.2));
    mask: linear-gradient(
      180deg,
      hsla(0, 0%, 100%, 0) 0,
      hsla(0, 0%, 100%, 0.6) 5%,
      #fff 10%,
      #fff 75%,
      hsla(0, 0%, 100%, 0.6) 85%,
      hsla(0, 0%, 100%, 0)
    );
  }
  &.monet,
  &.partita,
  &.kinetic,
  &.pv,
  &.classic {
    .lyric-stage {
      mask: none;
      filter: none;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    &:hover {
      :deep(.lyric-menu) {
        pointer-events: auto;
        &.show {
          opacity: 0.6;
        }
      }
    }
  }
}
.mobile-lyric-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  padding: 12px 4px max(16px, env(safe-area-inset-bottom, 0px));
  .lyric-tools-button {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    height: 44px;
    padding: 0;
    border: 0;
    color: rgb(var(--main-cover-color));
    background: transparent;
    cursor: pointer;
    span {
      display: flex;
      align-items: center;
      justify-content: center;
      min-width: 30px;
      height: 30px;
      padding: 0 6px;
      border: 1.5px solid currentColor;
      border-radius: 11px;
      font-size: 16px;
      line-height: 1;
    }
    &:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 2px;
      border-radius: 12px;
    }
  }
}
.lyric-style-options {
  --main-cover-color: 239, 239, 239;
  width: min(280px, calc(100vw - 32px));
  color: rgb(var(--main-cover-color));
  background: rgba(28, 28, 30, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 12px;
  .options-back {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 44px;
    padding: 8px 12px;
    border: 0;
    border-radius: 12px;
    color: inherit;
    background: transparent;
    font: inherit;
    cursor: pointer;
    &:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: -2px;
    }
  }
  :deep(.player-style-panel) {
    width: 100%;
    padding-top: 0;
  }
}
.player-lyric.compact {
  --lyric-toolbar-space: 0px;
  display: flex;
  flex-direction: column;
  .lyric-body {
    flex: 1;
    height: auto;
  }
}
</style>
