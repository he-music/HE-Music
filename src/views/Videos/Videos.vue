<template>
  <div class="videos platform-page">
    <PagePlatformTabs
      v-if="availablePlatforms.length"
      :value="platform"
      @update:value="platformChange"
    >
      <n-tab-pane
        v-for="platform in supportPlatforms"
        :key="`artists-${platform.id}`"
        :name="platform.id"
        :tab="platform.shortname"
        :disabled="platform.status !== 1"
        display-directive="show:lazy"
      >
        <PagePlatformScroll>
          <VideosResult :platform="platform.id" />
        </PagePlatformScroll>
      </n-tab-pane>
    </PagePlatformTabs>
    <PagePlatformFallback v-else />
  </div>
</template>

<script setup lang="ts">
import PagePlatformFallback from "@/components/Page/PagePlatformFallback.vue";
import PagePlatformTabs from "@/components/Page/PagePlatformTabs.vue";
import PagePlatformScroll from "@/components/Page/PagePlatformScroll.vue";
import { usePlatformStore } from "@/stores";
import { computed, watch } from "vue";
import { FeatureSupportFlag } from "@/api/platform";
import type { PlatformInfo } from "@/types/main.hemusic";
import VideosResult from "@/views/Videos/VideosResult.vue";

const router = useRouter();
const platformStore = usePlatformStore();
const supportPlatforms = computed<PlatformInfo[]>(
  () => platformStore.featureSupportList(FeatureSupportFlag.FeatureSupportListMVFilters) || [],
);
const availablePlatforms = computed(() =>
  supportPlatforms.value.filter((platform) => platform.status === 1),
);
const platform = computed<string>(() => {
  // 只有当前路由是 ranking-list 时才返回 platform，否则返回空字符串
  const currentRoute = router.currentRoute.value;
  if (currentRoute.name !== "videos") {
    return "";
  }
  return currentRoute.query.platform as string;
});

const platformChange = (value: string) => {
  router.replace({
    name: "videos",
    query: {
      platform: value,
    },
  });
};

watch(
  [availablePlatforms, platform, () => router.currentRoute.value.name],
  ([platforms, currentPlatform, routeName]) => {
    const firstPlatform = platforms[0];
    if (routeName !== "videos" || !firstPlatform) return;
    if (!platforms.some((item) => item.id === currentPlatform)) {
      platformChange(firstPlatform.id);
    }
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.videos {
  display: flex;
  flex-direction: column;
}
</style>
