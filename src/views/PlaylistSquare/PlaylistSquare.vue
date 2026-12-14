<template>
  <div class="playlist-square platform-page">
    <PagePlatformTabs
      v-if="availablePlatforms.length"
      :value="activePlatform"
      @update:value="platformChange"
    >
      <n-tab-pane
        v-for="platform in supportPlatforms"
        :key="`playlist-square-${platform.id}`"
        :name="platform.id"
        :tab="platform.shortname"
        :disabled="platform.status !== 1"
        display-directive="show:lazy"
      >
        <PlaylistSquareResult
          :platform="platform.id"
          :category_id="
            platform.id === activePlatform ? categoryId : selectedCategories.get(platform.id)
          "
          @change="tagChange"
        />
      </n-tab-pane>
    </PagePlatformTabs>
    <PagePlatformFallback v-else />
  </div>
</template>

<script setup lang="ts">
import PagePlatformFallback from "@/components/Page/PagePlatformFallback.vue";
import PagePlatformTabs from "@/components/Page/PagePlatformTabs.vue";
import { usePlatformStore } from "@/stores";
import PlaylistSquareResult from "@/views/PlaylistSquare/PlaylistSquareResult.vue";
import { computed, watch } from "vue";
import { FeatureSupportFlag } from "@/api/platform";
import type { PlatformInfo } from "@/types/main.hemusic";

const router = useRouter();
const platformStore = usePlatformStore();
const supportPlatforms = computed<PlatformInfo[]>(
  () => platformStore.featureSupportList(FeatureSupportFlag.GetTagList) || [],
);
const availablePlatforms = computed(() =>
  supportPlatforms.value.filter((platform) => platform.status === 1),
);
const selectedCategories = reactive(new Map<string, string>());
const playlistQuery = computed(() => {
  const route = router.currentRoute.value;
  return route.name === "playlist-square" ? route.query : {};
});
const activePlatform = computed(() => {
  const value = playlistQuery.value.platform;
  return typeof value === "string" ? value : undefined;
});
const categoryId = computed(() => {
  const value = playlistQuery.value.category_id;
  return typeof value === "string" ? value : undefined;
});

watch(
  [activePlatform, categoryId],
  ([platform, category]) => {
    if (!platform) return;
    if (category) selectedCategories.set(platform, category);
    else selectedCategories.delete(platform);
  },
  { immediate: true },
);

const platformChange = (value: string) => {
  if (value === activePlatform.value) return;
  router.replace({
    name: "playlist-square",
    query: {
      platform: value,
      category_id: selectedCategories.get(value),
    },
  });
};

const tagChange = (categoryId: string) => {
  router.replace({
    name: "playlist-square",
    query: {
      platform: activePlatform.value,
      category_id: categoryId,
    },
  });
};

watch(
  [availablePlatforms, activePlatform, () => router.currentRoute.value.name],
  ([platforms, currentPlatform, routeName]) => {
    const firstPlatform = platforms[0];
    if (routeName !== "playlist-square" || !firstPlatform) return;
    if (!platforms.some((item) => item.id === currentPlatform)) {
      platformChange(firstPlatform.id);
    }
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.playlist-square {
  display: flex;
  flex-direction: column;
  width: 100%;

  :deep(.page-platform-tabs > .n-tabs > .n-tab-pane) {
    padding-top: 0;
  }
}
</style>
