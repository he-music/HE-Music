<template>
  <svg class="song-map-landscape" :viewBox="viewBox" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <path :id="fillId" :d="terrain.fill" />
      <path :id="ridgeId" :d="terrain.ridge" vector-effect="non-scaling-stroke" />
      <linearGradient :id="fillId + '-shade'" x2="0" y2="1">
        <stop offset="0" stop-color="currentColor" stop-opacity=".27" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".08" />
      </linearGradient>
    </defs>
    <use :href="'#' + fillId" :fill="'url(#' + fillId + '-shade)'" />
    <use :href="'#' + ridgeId" fill="none" stroke="currentColor" opacity=".48" />
  </svg>
</template>

<script setup lang="ts">
import type { SongMapTerrain } from "./songMapTerrain";

defineProps<{ terrain: SongMapTerrain; viewBox: string; fillId: string; ridgeId: string }>();
</script>

<style scoped>
.song-map-landscape {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
