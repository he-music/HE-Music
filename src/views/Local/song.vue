<template>
  <div class="local-songs">
    <LocalLibrarySongList
      :data="data"
      song-row-action="single"
      :loading="loading"
      :hidden-cover="!settingStore.showLocalCover"
      :hidden-size="false"
    />
  </div>
</template>

<script setup lang="ts">
import LocalLibrarySongList from "@/components/Local/LocalLibrarySongList.vue";
import { useSettingStore } from "@/stores";
import type { SongInfo } from "@/types/main.hemusic";

const settingStore = useSettingStore();

defineProps<{
  data: SongInfo[];
  loading: boolean;
}>();
</script>
