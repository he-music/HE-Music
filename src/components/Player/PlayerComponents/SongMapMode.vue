<template>
  <SongMap :terrain="terrain" :track="track" />
</template>

<script setup lang="ts">
import SongMap from "./SongMap.vue";
import { useSongMap } from "./useSongMap";

const { terrain, track } = useSongMap();
</script>
