<template>
  <div class="ranking-list platform-page">
    <PagePlatformTabs
      v-if="availablePlatforms.length"
      :value="platform"
      @update:value="platformChange"
    >
      <n-tab-pane
        v-for="platform in supportPlatforms"
        :key="`ranking-list-${platform.id}`"
        :name="platform.id"
        :tab="platform.shortname"
        :disabled="platform.status !== 1"
        display-directive="show:lazy"
      >
        <PagePlatformScroll>
          <RankingListResult :platform="platform.id" />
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
import { FeatureSupportFlag } from "@/api/platform";
import { computed, watch } from "vue";
import type { PlatformInfo } from "@/types/main.hemusic";
import RankingListResult from "@/views/RankingList/RankingListResult.vue";

const router = useRouter();
const platformStore = usePlatformStore();
const supportPlatforms = computed<PlatformInfo[]>(
  () => platformStore.featureSupportList(FeatureSupportFlag.GetTopList) || [],
);
const availablePlatforms = computed(() =>
  supportPlatforms.value.filter((platform) => platform.status === 1),
);

// 搜索分类
const platform = computed<string>(() => {
  // 只有当前路由是 ranking-list 时才返回 platform，否则返回空字符串
  const currentRoute = router.currentRoute.value;
  if (currentRoute.name !== "ranking-list") {
    return "";
  }
  return currentRoute.query.platform as string;
});

const platformChange = (value: string) => {
  router.replace({
    name: "ranking-list",
    query: {
      platform: value,
    },
  });
};

watch(
  [availablePlatforms, platform, () => router.currentRoute.value.name],
  ([platforms, currentPlatform, routeName]) => {
    const firstPlatform = platforms[0];
    if (routeName !== "ranking-list" || !firstPlatform) return;
    if (!platforms.some((item) => item.id === currentPlatform)) {
      platformChange(firstPlatform.id);
    }
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.ranking-list {
  display: flex;
  flex-direction: column;
  width: 100%;
}
</style>
