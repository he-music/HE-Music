<template>
  <div class="local-folders">
    <n-select
      v-if="folderOptions.length"
      class="folder-picker"
      :value="selectedFolder"
      :options="folderOptions"
      :title="selectedPath"
      :input-props="{ 'aria-label': t('local.folders') }"
      filterable
      @update:value="emit('update:selectedFolder', $event)"
    />
    <div class="folder-songs">
      <LocalLibrarySongList
        :data="data"
        :loading="loading"
        :hidden-cover="!settingStore.showLocalCover"
        :hidden-size="false"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import LocalLibrarySongList from "@/components/Local/LocalLibrarySongList.vue";
import { useSettingStore } from "@/stores";
import type { SongInfo } from "@/types/main.hemusic";

defineProps<{
  data: SongInfo[];
  loading: boolean;
  folderOptions: { value: string; label: string }[];
  selectedFolder?: string;
  selectedPath?: string;
}>();
const emit = defineEmits<{ "update:selectedFolder": [key: string] }>();
const { t } = useI18n();
const settingStore = useSettingStore();
</script>

<style lang="scss" scoped>
.local-folders {
  display: flex;
  flex-direction: column;
  height: calc((var(--layout-height) - 80) * 1px);
  gap: 12px;
  .folder-picker {
    width: min(100%, 480px);
  }
  .folder-songs {
    flex: 1;
    min-height: 0;
  }
}
</style>
