<template>
  <div class="song-map">
    <div
      ref="surface"
      class="song-map-surface"
      role="slider"
      :tabindex="seekable ? 0 : -1"
      :aria-label="t('song_map.title')"
      :aria-disabled="!seekable"
      aria-orientation="horizontal"
      :aria-valuemin="0"
      :aria-valuemax="terrain.duration"
      @keydown="onKeyDown"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="cancel"
      @lostpointercapture="cancel"
      @pointerleave="onPointerLeave"
      @touchstart.stop
      @touchmove.stop
      @touchend.stop
      @touchcancel.stop
    >
      <SongMapLandscape
        :terrain="terrain"
        :view-box="viewBox"
        :fill-id="fillId"
        :ridge-id="ridgeId"
      />
      <SongMapPosition
        :terrain="terrain"
        :view-box="viewBox"
        :clip-id="clipId"
        :fill-id="fillId"
        :ridge-id="ridgeId"
        :preview="preview"
      />
      <div
        v-if="inspector"
        class="song-map-inspector"
        :style="{ left: inspector.left }"
        aria-hidden="true"
      >
        <div class="song-map-inspector-meta">
          <time>{{ inspector.time }}</time>
          <span v-if="inspector.section">{{ inspector.section }}</span>
        </div>
        <div v-if="inspector.firstLine" class="song-map-inspector-lyric">
          {{ inspector.firstLine }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import { useThemeVars } from "naive-ui";
import { computed, onBeforeUnmount, ref, useId, watch, watchEffect } from "vue";
import { useI18n } from "vue-i18n";
import { useStatusStore } from "@/stores/status";
import { usePlayer } from "@/core/playback/player";
import { msToTime } from "@/utils/time";
import SongMapLandscape from "./SongMapLandscape.vue";
import SongMapPosition from "./SongMapPosition.vue";
import {
  SONG_MAP_HEIGHT,
  SONG_MAP_WIDTH,
  pixelToTime,
  sectionAt,
  timeToPixel,
  type SongMapSection,
  type SongMapTerrain,
} from "./songMapTerrain";

const props = defineProps<{ terrain: SongMapTerrain; track: string }>();
const status = useStatusStore();
const player = usePlayer();
const { t } = useI18n();
const theme = useThemeVars();
const id = useId();
const fillId = id + "-song-map-fill";
const ridgeId = id + "-song-map-ridge";
const clipId = id + "-song-map-played";
const viewBox = "0 0 " + SONG_MAP_WIDTH + " " + SONG_MAP_HEIGHT;
const surface = ref<HTMLElement>();
const { width } = useElementSize(surface);
const hover = ref<number | null>(null);
const preview = ref<number | null>(null);
let drag: { pointer: number; finish: (time?: number) => void } | undefined;
const seekable = computed(() => props.terrain.duration > 0);
const sectionName = (kind: SongMapSection["kind"]) =>
  t("song_map." + (kind === "lift" ? "verse" : kind));
const inspector = computed(() => {
  const time = preview.value ?? hover.value;
  if (time === null || !seekable.value) return;
  const section = sectionAt(props.terrain.sections, time);
  const panelHalf = Math.min(width.value / 2, 102);
  const x = timeToPixel(time, props.terrain.duration, width.value);
  return {
    left: Math.max(panelHalf, Math.min(width.value - panelHalf, x)) + "px",
    time: msToTime(time),
    section: section && section.showLabel !== false ? sectionName(section.kind) : undefined,
    firstLine: section?.firstLine,
  };
});

// 无障碍时间按秒发布，避免播放进度让交互容器参与 Vue 渲染。
const accessibleTime = computed(
  () =>
    Math.floor(
      timeToPixel(
        preview.value ?? status.currentTime,
        props.terrain.duration,
        props.terrain.duration,
      ) / 1000,
    ) * 1000,
);
watchEffect(
  () => {
    surface.value?.setAttribute("aria-valuenow", String(accessibleTime.value));
    surface.value?.setAttribute("aria-valuetext", msToTime(accessibleTime.value));
  },
  { flush: "post" },
);

function position(event: PointerEvent) {
  const rect = surface.value?.getBoundingClientRect();
  if (!rect?.width || !seekable.value) return null;
  return pixelToTime(event.clientX - rect.left, rect.width, props.terrain.duration);
}

function onPointerDown(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || drag) return;
  const time = position(event);
  if (time === null) return;
  surface.value?.setPointerCapture(event.pointerId);
  drag = { pointer: event.pointerId, finish: player.beginProgressDrag() };
  preview.value = time;
}

function onPointerMove(event: PointerEvent) {
  if (drag) {
    if (drag.pointer === event.pointerId) preview.value = position(event) ?? preview.value;
  } else if (event.pointerType !== "touch") {
    hover.value = position(event);
  }
}

function finish(time?: number) {
  const active = drag;
  drag = undefined;
  preview.value = null;
  active?.finish(time);
  if (active && surface.value?.hasPointerCapture(active.pointer)) {
    surface.value.releasePointerCapture(active.pointer);
  }
}

function onPointerUp(event: PointerEvent) {
  if (drag?.pointer !== event.pointerId) return;
  const time = position(event) ?? preview.value;
  hover.value = event.pointerType === "touch" ? null : time;
  finish(time ?? undefined);
}

function cancel(event: PointerEvent) {
  if (drag?.pointer === event.pointerId) {
    hover.value = null;
    finish();
  }
}

function onPointerLeave() {
  hover.value = null;
}

function onKeyDown(event: KeyboardEvent) {
  if (!seekable.value || drag || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return;
  const { key } = event;
  if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End") return;
  event.preventDefault();
  event.stopPropagation();
  const duration = props.terrain.duration;
  const next =
    key === "Home"
      ? 0
      : key === "End"
        ? duration
        : status.currentTime + (key === "ArrowLeft" ? -1000 : 1000);
  player.setSeek(timeToPixel(next, duration, duration));
}

watch(
  [() => props.track, () => props.terrain.duration],
  () => {
    hover.value = null;
    finish();
  },
  { flush: "sync" },
);
onBeforeUnmount(() => finish());
</script>

<style scoped lang="scss">
.song-map {
  color: rgb(var(--main-cover-color, 180, 180, 180));
  min-width: 0;
  height: 100%;
}

.song-map-surface {
  position: relative;
  height: 100%;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;

  &[aria-disabled="true"] {
    cursor: default;
  }
  &:focus-visible {
    outline: 1px solid currentColor;
    outline-offset: 3px;
    border-radius: 4px;
  }
}

.song-map-inspector {
  position: absolute;
  z-index: 1;
  bottom: calc(100% + 6px);
  transform: translateX(-50%);
  box-sizing: border-box;
  width: max-content;
  max-width: min(200px, 100%);
  padding: 6px 9px;
  color: v-bind("theme.textColor1");
  background: v-bind("theme.popoverColor");
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  border-radius: 7px;
  font-size: 12px;
  line-height: 1.4;
  pointer-events: none;
}
.song-map-inspector-meta {
  display: flex;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}
.song-map-inspector-lyric {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
