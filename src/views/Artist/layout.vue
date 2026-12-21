<template>
  <div
    :key="`${platform}:${artistId}`"
    :ref="detailPageRef"
    :class="['artist', { small: isHeaderCompact, 'mobile-detail': isSmallScreen }]"
  >
    <AsyncContent
      class="artist-header"
      :failed="detailFailed"
      :loading="detailLoading"
      @retry="retryDetail"
    >
      <Transition name="fade" mode="out-in">
        <MobileMusicDetailHeader
          v-if="isSmallScreen && artistDetailData"
          :key="`${platform}:${artistId}`"
          :title="artistDetailData.name || t('common.unknown_artist')"
          :cover="artistDetailData.cover"
          :subtitle="artistDetailData.alias"
          :description="artistDetailData.description"
          :show-play="artistType === 'artist-songs'"
          round-cover
          fallback-cover="/images/artist.jpg?asset"
          @play="playAllSongs"
        >
          <template #meta>
            <n-text depth="3">
              {{ t("common.songs") }} · {{ artistDetailData.song_count || 0 }}
            </n-text>
            <n-text depth="3">
              {{ t("common.albums") }} · {{ artistDetailData.album_count || 0 }}
            </n-text>
            <n-text depth="3">
              {{ t("common.videos") }} · {{ artistDetailData.mv_count || 0 }}
            </n-text>
          </template>
          <template #actions>
            <n-button
              circle
              secondary
              :aria-label="isLikeArtist ? t('common.cancel_collect') : t('common.collect')"
              @click="toLikeArtist(artistDetailData, !isLikeArtist)"
            >
              <template #icon>
                <SvgIcon :name="isLikeArtist ? 'Favorite' : 'FavoriteBorder'" />
              </template>
            </n-button>
            <n-dropdown :options="moreOptions" trigger="click" placement="bottom-end">
              <n-button circle secondary :aria-label="t('common.more')">
                <template #icon><SvgIcon name="More" /></template>
              </n-button>
            </n-dropdown>
          </template>
        </MobileMusicDetailHeader>
        <div v-else-if="artistDetailData" class="detail">
          <div class="cover">
            <n-image
              :src="gatewayProxyUrl(artistDetailData.cover || '')"
              :previewed-img-props="{ style: { borderRadius: '8px' } }"
              :preview-src="gatewayProxyUrl(artistDetailData.cover || '')"
              :render-toolbar="renderToolbar"
              show-toolbar-tooltip
              class="cover-img"
              @load="coverLoaded"
            >
              <template #placeholder>
                <div class="cover-loading">
                  <img src="/images/artist.jpg?asset" class="loading-img" alt="loading-img" />
                </div>
              </template>
            </n-image>
            <!-- 封面背板 -->
            <n-image
              class="cover-shadow"
              preview-disabled
              :src="gatewayProxyUrl(artistDetailData.cover || '')"
            />
          </div>
          <div class="data">
            <div class="name text-hidden">
              <button
                v-if="isHeaderCompact"
                type="button"
                class="expand-artist"
                :aria-label="t('common.expand_artist_details', { name: artistName })"
                @click="isHeaderCompact = false"
              >
                <n-text class="name-text text-hidden">{{ artistName }}</n-text>
                <SvgIcon name="Down" :size="14" aria-hidden="true" />
              </button>
              <n-text v-else class="name-text">
                {{ artistName }}
              </n-text>
              <n-text v-if="artistDetailData?.alias" class="name-alias" depth="3">
                {{ artistDetailData.alias || t("common.unknown_artist") }}
              </n-text>
            </div>
            <n-collapse-transition :show="!isHeaderCompact" class="collapse">
              <!-- 信息 -->
              <n-flex class="meta">
                <div
                  class="item"
                  @click="router.push({ name: 'artist-songs', query: { id: artistId, platform } })"
                >
                  <SvgIcon name="Music" :depth="3" />
                  <n-text>{{ artistDetailData.song_count || 0 }}</n-text>
                </div>
                <div
                  class="item"
                  @click="router.push({ name: 'artist-albums', query: { id: artistId, platform } })"
                >
                  <SvgIcon name="Album" :depth="3" />
                  <n-text>{{ artistDetailData.album_count || 0 }}</n-text>
                </div>
                <div
                  class="item"
                  @click="router.push({ name: 'artist-videos', query: { id: artistId, platform } })"
                >
                  <SvgIcon name="Video" :depth="3" />
                  <n-text>{{ artistDetailData.mv_count || 0 }}</n-text>
                </div>
              </n-flex>
              <!-- 简介 -->
              <n-text
                v-if="artistDetailData.description"
                class="description text-hidden"
                @click="openDescModal(artistDetailData.description)"
              >
                {{ artistDetailData.description }}
              </n-text>
            </n-collapse-transition>
            <n-flex class="menu" justify="space-between">
              <n-flex class="left" align="flex-end">
                <n-button
                  :focusable="false"
                  type="primary"
                  strong
                  secondary
                  round
                  @click="playAllSongs"
                >
                  <template #icon>
                    <SvgIcon name="Play" />
                  </template>
                  {{ t("common.play") }}
                </n-button>
                <n-button
                  :focusable="false"
                  strong
                  secondary
                  round
                  @click="toLikeArtist(artistDetailData, !isLikeArtist)"
                >
                  <template #icon>
                    <SvgIcon :name="isLikeArtist ? 'Favorite' : 'FavoriteBorder'" />
                  </template>
                  {{ isLikeArtist ? t("common.cancel_collect") : t("common.collect") }}
                </n-button>
                <!-- 更多 -->
                <n-dropdown :options="moreOptions" trigger="click" placement="bottom-start">
                  <n-button :focusable="false" class="more" circle strong secondary>
                    <template #icon>
                      <SvgIcon name="List" />
                    </template>
                  </n-button>
                </n-dropdown>
              </n-flex>
            </n-flex>
          </div>
        </div>
        <div v-else class="detail">
          <n-skeleton class="cover" />
          <div class="data">
            <n-skeleton :repeat="4" text />
          </div>
        </div>
      </Transition>
    </AsyncContent>
    <!-- 标签页 -->
    <PageTabs v-model:value="artistType" class="tabs" @update:value="tabChange">
      <n-tab name="artist-songs">
        {{ t("common.songs") }}
      </n-tab>
      <n-tab name="artist-albums">
        {{ t("common.albums") }}
      </n-tab>
      <n-tab name="artist-videos">
        {{ t("common.videos") }}
      </n-tab>
    </PageTabs>
    <!-- 路由 -->
    <RouterView v-slot="{ Component, route }">
      <Transition :name="`router-${settingStore.routeAnimation}`" mode="out-in">
        <KeepAlive v-if="settingStore.useKeepAlive">
          <component
            :is="Component"
            :id="artistId"
            ref="componentRef"
            :platform="platform"
            :data-artist-tab="route.name"
            class="router-view"
            @scroll="handleTabScroll"
          />
        </KeepAlive>
        <component
          :is="Component"
          v-else
          :id="artistId"
          ref="componentRef"
          :platform="platform"
          :data-artist-tab="route.name"
          class="router-view"
          @scroll="handleTabScroll"
        />
      </Transition>
    </RouterView>
  </div>
</template>

<script setup lang="ts">
import { gatewayProxyUrl } from "@/platform/gateway";
import AsyncContent from "@/components/Page/AsyncContent.vue";
import MobileMusicDetailHeader from "@/components/Page/MobileMusicDetailHeader.vue";
import PageTabs from "@/components/Page/PageTabs.vue";
import { useMusicDetailLayout } from "@/composables/useMusicDetailLayout";
import { useAsyncRequest } from "@/composables/useAsyncRequest";
import { copyData, coverLoaded, renderIcon } from "@/utils/helper";
import { getShareUrl } from "@/utils/shareUrl";
import { renderToolbar } from "@/utils/meta";
import { artistDetail } from "@/api/artist";
import { useDataStore, usePlatformStore, useSettingStore } from "@/stores";
import { toLikeArtist } from "@/utils/auth";
import ArtistSongs from "./songs.vue";
import type { ArtistInfo } from "@/types/main.hemusic";
import { buildSourceUrl } from "@/api/source";
import { FeatureSupportFlag } from "@/api/platform";
import { DropdownOption } from "naive-ui";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { openDescModal } from "@/utils/modal";
const { t } = useI18n();
const { isSmallScreen, detailPageRef } = useMusicDetailLayout();

const router = useRouter();
const dataStore = useDataStore();
const settingStore = useSettingStore();
const platformStore = usePlatformStore();

// 路由元素
const componentRef = ref<InstanceType<typeof ArtistSongs> | null>(null);

// 歌手 ID
const artistId = computed<string>((previous) =>
  router.currentRoute.value.matched.some((record) => record.name === "artist")
    ? (router.currentRoute.value.query.id as string)
    : previous || "",
);
const platform = computed<string>((previous) =>
  router.currentRoute.value.matched.some((record) => record.name === "artist")
    ? (router.currentRoute.value.query.platform as string)
    : previous || "",
);

// 歌手分类
const artistType = ref<string>((router.currentRoute.value?.name as string) || "artist-songs");

// 歌手数据
const {
  data: artistDetailData,
  loading: detailLoading,
  failed: detailFailed,
  retry: retryDetail,
  reset: resetDetail,
} = useAsyncRequest<ArtistInfo>(() => artistDetail(artistId.value, platform.value));
const artistName = computed(() => artistDetailData.value?.name || t("common.unknown_artist"));

// 列表是否滚动
const isHeaderCompact = ref(false);

// 更多操作
// 更多操作
const moreOptions = computed<DropdownOption[]>(() => [
  {
    label: t("menu.copy_share_link"),
    key: "copy",
    props: {
      onClick: () => {
        const url = getShareUrl("artist", artistId.value, platform.value);
        copyData(url, t("menu.share_link_copied"));
      },
    },
    icon: renderIcon("Share"),
  },
  {
    label: t("common.open_source_page"),
    key: "open",
    show: platformStore.isFeatureSupport(platform.value, FeatureSupportFlag.BuildSourceUrl),
    props: {
      onClick: async () => {
        const { url } = await buildSourceUrl(platform.value, artistId.value, "artist");
        window.open(url);
      },
    },
    icon: renderIcon("Link"),
  },
]);

// 是否处于收藏歌手
const isLikeArtist = computed(() => {
  return dataStore.userLikeData.artists.some(
    (ar) =>
      ar.id === artistDetailData.value?.id && ar.platform === artistDetailData.value?.platform,
  );
});

// Tabs 改变
const tabChange = (value: string) => {
  router.push({
    name: value,
    query: { id: artistId.value, platform: platform.value },
  });
};

// 播放全部歌曲
const playAllSongs = async () => {
  await router.push({
    name: "artist-songs",
    query: { id: artistId.value, platform: platform.value },
  });
  if (componentRef.value) componentRef.value.playAllSongs();
};

// 列表滚动
const scrollPositions = new WeakMap<HTMLElement, number>();
const handleTabScroll = (e: Event) => {
  const pane = e.target;
  if (isSmallScreen.value || !(pane instanceof HTMLElement)) return;
  if (pane.closest("[data-artist-tab]")?.getAttribute("data-artist-tab") !== artistType.value)
    return;

  const previousTop = scrollPositions.get(pane) ?? 0;
  const top = pane.scrollTop;
  scrollPositions.set(pane, top);
  if (top > previousTop && top > 10) isHeaderCompact.value = true;
  if (previousTop > 10 && top <= 10) isHeaderCompact.value = false;
};

// 歌曲列表自行恢复虚拟滚动位置；专辑和视频恢复缓存节点的原生滚动位置。
watch(
  componentRef,
  (component) => {
    if (isSmallScreen.value || artistType.value === "artist-songs") return;
    const pane: unknown = component?.$el;
    if (pane instanceof HTMLElement) pane.scrollTop = scrollPositions.get(pane) ?? 0;
  },
  { flush: "post" },
);

onBeforeRouteUpdate((to) => {
  if (to.matched[1]?.name !== "artist") return;
  artistType.value = to.name as string;
});

watch(
  () => [artistId.value, platform.value],
  () => {
    isHeaderCompact.value = false;
    if (artistId.value && platform.value) resetDetail();
  },
  { immediate: true },
);
</script>

<style lang="scss" scoped>
.artist:not(.mobile-detail) {
  display: flex;
  flex-direction: column;
  height: 100%;
  // 避免专辑和视频撑高外层布局，让列表在页面内滚动。
  max-height: calc(var(--layout-height) * 1px);
  .artist-header {
    flex-shrink: 0;
    z-index: 1;
  }
  .detail {
    display: flex;
    height: 240px;
    width: 100%;
    padding: 12px 0 30px 0;
    will-change: height, opacity;
    transition:
      height 0.3s,
      opacity 0.3s;
    .cover {
      position: relative;
      display: flex;
      width: auto;
      height: 100%;
      aspect-ratio: 1 / 1;
      margin-right: 20px;
      border-radius: 50%;
      transition:
        opacity 0.3s,
        margin 0.3s,
        transform 0.3s;
      :deep(img) {
        width: 100%;
        height: 100%;
        opacity: 0;
        transition: opacity 0.35s ease-in-out;
      }
      .cover-img {
        border-radius: 50%;
        overflow: hidden;
        z-index: 1;
        transition:
          opacity 0.3s,
          filter 0.3s,
          transform 0.3s;
      }
      .cover-shadow {
        position: absolute;
        top: 8px;
        height: 100%;
        width: 100%;
        border-radius: 50%;
        filter: blur(12px) opacity(0.6);
        transform: scale(0.92, 0.96);
        z-index: 0;
        background-size: cover;
        aspect-ratio: 1/1;
        :deep(img) {
          opacity: 1;
        }
      }
      &:active {
        transform: scale(0.98);
      }
    }
    .data {
      position: relative;
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 0;
      padding-right: 60px;
      :deep(.n-skeleton) {
        height: 30px;
        margin-top: 12px;
        border-radius: 8px;
        &:first-child {
          width: 60%;
          margin-top: 0;
          height: 40px;
        }
      }
      .description {
        margin-bottom: 8px;
        padding-left: 4px;
        cursor: pointer;
      }
      .name {
        font-size: 30px;
        font-weight: bold;
        height: 48px;
        transition:
          font-size 0.3s var(--n-bezier),
          color 0.3s var(--n-bezier);
        .name-alias {
          &::before {
            content: "（";
            margin-right: 6px;
          }
          &::after {
            content: "）";
            margin-left: 6px;
          }
        }
      }
      .expand-artist {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        max-width: 100%;
        padding: 0;
        border: 0;
        border-radius: 4px;
        background: none;
        color: inherit;
        font: inherit;
        cursor: pointer;
        .n-icon {
          flex: none;
        }
      }
      .identify {
        font-size: 16px;
        margin-bottom: 8px;
        padding-left: 4px;
      }
      .collapse {
        position: absolute;
        top: 48px;
        left: 0;
        right: 60px;
        margin: 8px 0;
      }
      .meta {
        margin-bottom: 8px;
        .item {
          display: flex;
          align-items: center;
          cursor: pointer;
          .n-icon {
            font-size: 20px;
            margin-right: 4px;
          }
        }
      }
      .menu {
        position: absolute;
        left: 0;
        bottom: 0;
        width: 100%;
        .n-button {
          height: 40px;
          transition: all 0.3s var(--n-bezier);
        }
        .more {
          width: 40px;
        }
      }
    }
  }
  .tabs {
    height: 40px;
    z-index: 1;
  }
  .router-view {
    flex: 1;
    overflow: hidden;
    &:not(.artist-songs) {
      min-height: 0;
      overflow-y: auto;
    }
    &.artist-songs {
      position: absolute;
      width: 100%;
      height: 100%;
      padding-top: 280px;
      transition:
        padding 0.3s,
        transform 0.3s,
        opacity 0.3s;
    }
  }
  &.small {
    .detail {
      height: 120px;
      .cover {
        margin-right: 12px;
        .cover-mask,
        .play-count {
          opacity: 0;
        }
      }
      .data {
        .name {
          font-size: 22px;
        }
        .menu {
          .n-button,
          .search {
            height: 32px;
            --n-font-size: 13px;
            --n-padding: 0 14px;
            --n-icon-size: 16px;
          }
        }
      }
    }
    .router-view {
      &.artist-songs {
        padding-top: 160px;
      }
    }
  }
}
</style>
