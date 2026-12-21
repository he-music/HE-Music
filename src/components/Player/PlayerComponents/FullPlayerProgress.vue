<template>
  <div class="full-player-progress" :data-song-map-progress="enabled ? '' : undefined">
    <slot name="before" />
    <div class="song-map-rail">
      <div v-if="enabled" class="song-map-track"><SongMapMode /></div>
      <slot v-else />
    </div>
    <slot name="after" />
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useSettingStore } from "@/stores/setting";
import SongMapMode from "./SongMapMode.vue";

const settingStore = useSettingStore();
const enabled = computed(() => settingStore.songMapEnabled);
</script>

<style scoped>
:slotted(.player-time) {
  flex: none;
  inline-size: 5ch;
  text-align: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

/* 只由总时长决定预留宽度，播放中跨小时也不会挤动轨道。 */
.full-player-progress:has(> .player-time[data-time-hours]) :slotted(.player-time) {
  inline-size: 8ch;
}

.song-map-rail {
  position: relative;
  width: 100%;
  min-width: 0;
  margin: var(--song-map-rail-margin, 0);
}

.song-map-track {
  height: var(--song-map-height);
}
</style>
