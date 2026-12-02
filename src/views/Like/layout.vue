<template>
  <div class="like">
    <div class="title">
      <n-text class="keyword">
        {{ t("nav.my_collection") }}
      </n-text>
      <n-flex class="status">
        <div
          v-for="(item, index) in likeData"
          :key="index"
          class="item"
          @click="router.push({ name: item.name })"
        >
          <SvgIcon :name="item.icon" :depth="3" />
          <n-number-animation :from="0" :to="item.length" />
        </div>
      </n-flex>
    </div>
    <!-- 标签页 -->
    <n-tabs
      v-model:value="likeType"
      class="tabs apricot-detail-tabs"
      :type="isSmall ? 'line' : 'segment'"
      justify-content="space-evenly"
      @update:value="(name: string) => router.push({ name })"
    >
      <n-tab name="like-playlists">
        {{ t("common.playlist") }}
      </n-tab>
      <n-tab name="like-albums">
        {{ t("common.album") }}
      </n-tab>
      <n-tab name="like-artists">
        {{ t("common.artist") }}
      </n-tab>
      <!--      <n-tab name="like-videos"> 视频 </n-tab>-->
    </n-tabs>
    <!-- 路由 -->
    <RouterView v-slot="{ Component }">
      <Transition :name="`router-${settingStore.routeAnimation}`" mode="out-in">
        <KeepAlive v-if="settingStore.useKeepAlive">
          <component :is="Component" class="router-view" />
        </KeepAlive>
        <component :is="Component" v-else class="router-view" />
      </Transition>
    </RouterView>
  </div>
</template>

<script setup lang="ts">
import { useDataStore, useSettingStore } from "@/stores";
import { useMobile } from "@/composables/useMobile";

const { isSmall } = useMobile();
import { useI18n } from "vue-i18n";
const { t } = useI18n();

const router = useRouter();
const dataStore = useDataStore();
const settingStore = useSettingStore();

const likeType = ref<string>((router.currentRoute.value?.name as string) || "like-playlists");

// 喜欢数据
const likeData = computed(() => [
  {
    icon: "MusicList",
    name: "like-playlists",
    length:
      (dataStore.userLikeData.playlists?.length || 0) + (dataStore.userCreatedPlaylist.length || 0),
  },
  {
    icon: "Album",
    name: "like-albums",
    length: dataStore.userLikeData.albums?.length || 0,
  },
  {
    icon: "Artist",
    name: "like-artists",
    length: dataStore.userLikeData.artists?.length || 0,
  },
  // {
  //   icon: "Video",
  //   name: "like-videos",
  //   length: dataStore.userLikeData.mvs?.length || 0,
  // }
]);

// 监听路由变化
watch(
  () => router.currentRoute.value.name,
  (val) => {
    if (val && (val as string).startsWith("like-")) {
      likeType.value = val as string;
    }
  },
);
</script>

<style lang="scss" scoped>
.like {
  display: flex;
  flex-direction: column;
  .tabs {
    position: sticky;
    top: 0;
    z-index: 2;
    flex: none;
    padding-block: 8px;
    background: var(--sticky-surface-background, rgb(var(--background)));
    backdrop-filter: var(--sticky-surface-filter, none);

    @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
      background: rgb(var(--background));
      backdrop-filter: none;
    }
  }
  .title {
    display: flex;
    flex-shrink: 0;
    align-items: flex-end;
    line-height: normal;
    margin-top: 12px;
    margin-bottom: 20px;
    height: 40px;
    .keyword {
      font-size: 30px;
      font-weight: bold;
      margin-right: 12px;
      line-height: normal;
    }
    .status {
      font-size: 15px;
      font-weight: normal;
      line-height: 30px;
      .item {
        display: flex;
        align-items: center;
        opacity: 0.9;
        cursor: pointer;
        .n-icon {
          margin-right: 4px;
        }
      }
    }
  }
  // 512px
  @media (max-width: 512px) {
    .status {
      display: none !important;
    }
  }
}
</style>
