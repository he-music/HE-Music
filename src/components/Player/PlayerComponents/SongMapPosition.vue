<template>
  <svg class="song-map-played" :viewBox="viewBox" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <clipPath :id="clipId">
        <rect :width="x" :height="SONG_MAP_HEIGHT" />
      </clipPath>
    </defs>
    <g :clip-path="'url(#' + clipId + ')'">
      <use :href="'#' + fillId" fill="currentColor" opacity=".32" />
      <use :href="'#' + ridgeId" fill="none" stroke="currentColor" stroke-width="1.6" />
    </g>
  </svg>
  <i v-if="terrain.duration > 0" class="song-map-dot" :style="dotStyle" aria-hidden="true" />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useStatusStore } from "@/stores/status";
import {
  SONG_MAP_HEIGHT,
  SONG_MAP_WIDTH,
  songMapY,
  timeToPixel,
  type SongMapTerrain,
} from "./songMapTerrain";

const props = defineProps<{
  terrain: SongMapTerrain;
  viewBox: string;
  fillId: string;
  ridgeId: string;
  clipId: string;
  preview: number | null;
}>();
const status = useStatusStore();
const time = computed(() => props.preview ?? status.currentTime);
const x = computed(() => timeToPixel(time.value, props.terrain.duration, SONG_MAP_WIDTH));
const dotStyle = computed(() => ({
  left: (x.value / SONG_MAP_WIDTH) * 100 + "%",
  top: (songMapY(props.terrain, time.value) / SONG_MAP_HEIGHT) * 100 + "%",
}));
</script>

<style scoped>
.song-map-played {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.song-map-dot {
  position: absolute;
  width: 8px;
  height: 8px;
  color: inherit;
  background: currentColor;
  border-radius: 50%;
  box-shadow:
    0 0 0 2px color-mix(in srgb, currentColor 30%, transparent),
    0 0 12px currentColor;
  transform: translate(-50%, -50%);
  pointer-events: none;
  animation: appear 160ms ease-out;
}
@keyframes appear {
  from {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .song-map-dot {
    animation: none;
  }
}
</style>
