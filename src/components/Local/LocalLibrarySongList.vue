<template>
  <SongList :data="data">
    <template #details="{ song }">
      <n-ellipsis
        v-if="'localEncoding' in song && typeof song.localEncoding === 'string'"
        class="local-encoding"
      >
        {{ song.localEncoding }}
      </n-ellipsis>
    </template>
  </SongList>
</template>

<script setup lang="ts">
import type { SongInfo } from "@/types/main.hemusic";

defineProps<{ data: SongInfo[] }>();
</script>

<style lang="scss" scoped>
.local-encoding {
  font-size: 12px;
  opacity: 0.8;
}
</style>
