<template>
  <template v-if="platformStore.loading">
    <PageTabSkeleton />
    <PagePlatformScroll loading class="initial-content">
      <PageSectionSkeleton />
    </PagePlatformScroll>
  </template>
  <PlatformAccessEmpty v-else class="platform-empty" />
</template>

<script setup lang="ts">
import { usePlatformStore } from "@/stores/platform";
import PagePlatformScroll from "./PagePlatformScroll.vue";
import PageSectionSkeleton from "./PageSectionSkeleton.vue";
import PageTabSkeleton from "./PageTabSkeleton.vue";
import PlatformAccessEmpty from "./PlatformAccessEmpty.vue";

const platformStore = usePlatformStore();
</script>

<style scoped>
.initial-content {
  margin-top: 12px;
}

.platform-empty {
  margin-top: 72px;
}
</style>
