<!-- 歌单列表 -->
<template>
  <div
    :ref="detailPageRef"
    :class="['playlist', { small: listScrolling, 'mobile-detail': isSmallScreen }]"
  >
    <AsyncContent
      :failed="detailFailed"
      :loading="loading"
      @retry="getPlaylistDetail(playlistId, platform)"
    >
      <Transition name="fade" mode="out-in">
        <MobileMusicDetailHeader
          v-if="isSmallScreen && playlistDetailData"
          :key="`${platform}:${playlistId}`"
          v-model:search="searchValue"
          :title="playlistDetailData.name || t('common.unknown_playlist')"
          :cover="playlistDetailData.cover"
          :subtitle="playlistDetailData.creator || t('common.unknown_user')"
          :description="playlistDetailData.description"
          :searchable="!!playlistData.length"
          :loading="songLoading"
          @play="playAllSongs"
        >
          <template #meta>
            <n-text depth="3">
              {{ t("common.songs") }} · {{ playlistDetailData.song_count || 0 }}
            </n-text>
            <n-text v-if="playlistDetailData.play_count" depth="3">
              <SvgIcon name="Play" :size="12" />
              {{ n(Number(playlistDetailData.play_count), "number") }}
            </n-text>
          </template>
          <template v-if="playlistDetailData.categories?.length" #tags>
            <n-button
              v-for="category in playlistDetailData.categories"
              :key="`${category.platform}-${category.id}`"
              size="small"
              round
              secondary
              @click="
                router.push({
                  name: 'playlist-square',
                  query: { platform: category.platform, category_id: category.id },
                })
              "
            >
              {{ category.name }}
            </n-button>
          </template>
          <template #actions>
            <n-button
              circle
              secondary
              :aria-label="isLikePlaylist ? t('common.cancel_collect') : t('common.collect')"
              @click="toLikePlaylist(playlistDetailData, !isLikePlaylist)"
            >
              <template #icon>
                <SvgIcon :name="isLikePlaylist ? 'Favorite' : 'FavoriteBorder'" />
              </template>
            </n-button>
            <n-dropdown :options="moreOptions" trigger="click" placement="bottom-end">
              <n-button circle secondary :aria-label="t('common.more')">
                <template #icon><SvgIcon name="More" /></template>
              </n-button>
            </n-dropdown>
          </template>
        </MobileMusicDetailHeader>
        <div v-else-if="playlistDetailData" class="detail">
          <div class="cover">
            <n-image
              :src="gatewayProxyUrl(playlistDetailData.cover || '')"
              :previewed-img-props="{ style: { borderRadius: '8px' } }"
              :preview-src="gatewayProxyUrl(playlistDetailData.cover || '')"
              :render-toolbar="renderToolbar"
              show-toolbar-tooltip
              class="cover-img"
              @load="coverLoaded"
            >
              <template #placeholder>
                <div class="cover-loading">
                  <img src="/images/album.jpg?asset" class="loading-img" alt="loading-img" />
                </div>
              </template>
            </n-image>
            <!-- 封面背板 -->
            <n-image
              class="cover-shadow"
              preview-disabled
              :src="gatewayProxyUrl(playlistDetailData.cover || '')"
            />
            <!-- 遮罩 -->
            <div class="cover-mask" />
            <!-- 播放量 -->
            <div class="play-count">
              <SvgIcon name="Play" />
              <span class="num">{{ n(Number(playlistDetailData.play_count) || 0, "number") }}</span>
            </div>
          </div>
          <div class="data">
            <n-h2 class="name text-hidden">
              {{ playlistDetailData.name || t("common.unknown_playlist") }}
              <!-- 隐私歌单 -->
              <!--            <n-popover-->
              <!--              v-if="playlistDetailData?.privacy === 10"-->
              <!--              :show-arrow="false"-->
              <!--              placement="right"-->
              <!--            >-->
              <!--              <template #trigger>-->
              <!--                <SvgIcon :depth="3" name="EyeLock" size="22" />-->
              <!--              </template>-->
              <!--              <n-text>隐私歌单</n-text>-->
              <!--            </n-popover>-->
            </n-h2>
            <n-collapse-transition :show="!listScrolling" class="collapse">
              <!-- 简介 -->
              <n-text
                v-if="playlistDetailData.description"
                class="description text-hidden"
                @click="openDescModal(playlistDetailData.description)"
              >
                {{ playlistDetailData.description }}
              </n-text>
              <!-- 信息 -->
              <n-flex class="meta">
                <div class="item">
                  <SvgIcon name="Person" :depth="3" />
                  <n-text>{{ playlistDetailData.creator || t("common.unknown_user") }}</n-text>
                </div>
                <div class="item">
                  <SvgIcon name="Music" :depth="3" />
                  <n-text>{{ playlistDetailData.song_count || 0 }}</n-text>
                </div>
                <!--              <div v-if="playlistDetailData.updateTime" class="item">-->
                <!--                <SvgIcon name="Update" :depth="3" />-->
                <!--                <n-text>{{ formatTimestamp(playlistDetailData.updateTime) }}</n-text>-->
                <!--              </div>-->
                <!--              <div v-else-if="playlistDetailData.createTime" class="item">-->
                <!--                <SvgIcon name="Time" :depth="3" />-->
                <!--                <n-text>{{ formatTimestamp(playlistDetailData.createTime) }}</n-text>-->
                <!--              </div>-->
                <div v-if="playlistDetailData.categories?.length" class="item">
                  <SvgIcon name="Tag" :depth="3" />
                  <n-flex class="tags">
                    <n-tag
                      v-for="item in playlistDetailData.categories"
                      :key="`${item.platform}-${item.id}`"
                      :bordered="false"
                      round
                      @click="
                        router.push({
                          name: 'playlist-square',
                          query: { platform: item.platform, category_id: item.id },
                        })
                      "
                    >
                      {{ item.name }}
                    </n-tag>
                  </n-flex>
                </div>
              </n-flex>
            </n-collapse-transition>
            <n-flex class="menu" justify="space-between">
              <n-flex class="left" align="flex-end">
                <n-button
                  :focusable="false"
                  :disabled="songLoading"
                  :loading="songLoading"
                  type="primary"
                  strong
                  secondary
                  round
                  @click="playAllSongs"
                >
                  <template #icon>
                    <SvgIcon name="Play" />
                  </template>
                  {{
                    songLoading
                      ? `${t("common.loading")}... (${
                          playlistData.length === Number(playlistDetailData.song_count)
                            ? 0
                            : playlistData.length
                        }/${playlistDetailData.song_count})`
                      : t("common.play")
                  }}
                </n-button>
                <n-button
                  :focusable="false"
                  strong
                  secondary
                  round
                  @click="toLikePlaylist(playlistDetailData, !isLikePlaylist)"
                >
                  <template #icon>
                    <SvgIcon :name="isLikePlaylist ? 'Favorite' : 'FavoriteBorder'" />
                  </template>
                  {{ isLikePlaylist ? t("common.cancel_collect") : t("common.collect") }}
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
              <n-flex class="right" align="center">
                <!-- 模糊搜索 -->
                <n-input
                  v-if="playlistData?.length"
                  v-model:value="searchValue"
                  :input-props="{ autocomplete: 'off' }"
                  class="search"
                  :placeholder="t('search.fuzzy_search')"
                  clearable
                  round
                >
                  <template #prefix>
                    <SvgIcon name="Search" />
                  </template>
                </n-input>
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
    <AsyncContent
      v-if="playlistDetailData"
      :failed="songFailed"
      :loading="songLoading"
      :has-data="!!playlistData.length"
      @retry="handleSongs(playlistId, platform)"
    >
      <Transition name="fade" mode="out-in">
        <SongList
          v-if="!searchValue || searchData?.length"
          :data="playlistDataShow"
          :loading="songLoading"
          :height="songListHeight"
          :single-click-action="isSmallScreen"
          :disabled-sort="songHasMore"
          :load-more="songHasMore && !songFailed"
          :show-footer="!songFailed"
          :playlist="{
            id: playlistId,
            platform: playlistDetailData?.platform,
            type: 'playlist',
          }"
          :double-click-action="searchData?.length ? 'add' : 'all'"
          @scroll="listScroll"
          @reach-bottom="reachBottom"
          :keep-offset="isSamePlaylist"
        />
        <n-empty
          v-else
          :description="t('search.no_song_result', { keyword: searchValue })"
          style="margin-top: 60px"
          size="large"
        >
          <template #icon>
            <SvgIcon name="SearchOff" />
          </template>
        </n-empty>
      </Transition>
    </AsyncContent>
  </div>
</template>

<script setup lang="ts">
import { gatewayProxyUrl } from "@/platform/gateway";
import AsyncContent from "@/components/Page/AsyncContent.vue";
import MobileMusicDetailHeader from "@/components/Page/MobileMusicDetailHeader.vue";
import { useMusicDetailLayout } from "@/composables/useMusicDetailLayout";
import type { DropdownOption, MessageReactive } from "naive-ui";
import { playlistDetail, playlistSongs } from "@/api/playlist";
import { copyData, coverLoaded, renderIcon } from "@/utils/helper";
import { getShareUrl } from "@/utils/shareUrl";
import { useSongSearch } from "@/composables/useSongSearch";
import { renderToolbar } from "@/utils/meta";
import { toLikePlaylist } from "@/utils/auth";
import { debounce } from "lodash-es";
import { useDataStore, usePlatformStore, useStatusStore } from "@/stores";
import { openBatchList, openDescModal } from "@/utils/modal";
import { usePlayer } from "@/utils/player";
import type { PlaylistInfo, SongInfo } from "@/types/main.hemusic";
import { computed } from "vue";
import SongList from "@/components/List/SongList.vue";
import { buildSourceUrl } from "@/api/source";
import { FeatureSupportFlag } from "@/api/platform";
import { useI18n } from "vue-i18n";

const { t, n } = useI18n();
const { isSmallScreen, detailPageRef } = useMusicDetailLayout();

const router = useRouter();
const player = usePlayer();
const dataStore = useDataStore();
const statusStore = useStatusStore();
const platformStore = usePlatformStore();
// 歌单数据
const playlistData = shallowRef<SongInfo[]>([]);
const playlistDetailData = ref<PlaylistInfo | null>(null);

// 模糊搜索数据
const searchValue = ref<string>("");
const searchData = useSongSearch(() => playlistData.value, searchValue);

// 歌单 ID
const oldPlaylistId = ref<string>("");
const playlistId = computed<string>(() => router.currentRoute.value.query.id as string);

const oldPlatform = ref<string>("");
const platform = computed<string>(() => router.currentRoute.value.query.platform as string);

// 加载提示
const loading = ref<boolean>(true);
const loadingMsg = ref<MessageReactive | null>(null);

// 搜索数据
const songHasMore = ref<boolean>(false);
const songLoading = ref<boolean>(false);
const songPageIndex = ref<number>(0);
const detailFailed = ref(false);
const songFailed = ref(false);
let requestGeneration = 0;

// 列表是否滚动
const listScrolling = ref<boolean>(false);

// 列表应该展示数据
const playlistDataShow = computed(() =>
  searchValue.value ? searchData.value : playlistData.value,
);

// 列表高度
const songListHeight = computed<number | "auto">(() => {
  if (isSmallScreen.value) return "auto";
  return statusStore.mainContentHeight - (listScrolling.value ? 120 : 240);
});

// 是否处于收藏歌单
const isLikePlaylist = computed(() => {
  return dataStore.userLikeData.playlists.some(
    (playlist) =>
      playlist.id === playlistDetailData.value?.id &&
      playlist.platform === playlistDetailData.value?.platform,
  );
});

// 是否为相同歌单
const isSamePlaylist = computed<boolean>(
  () => oldPlaylistId.value === playlistId.value && oldPlatform.value === platform.value,
);

// 更多操作
const moreOptions = computed<DropdownOption[]>(() => [
  {
    label: t("common.batch_operation"),
    key: "batch",
    props: {
      onClick: () => openBatchList(playlistDataShow.value, false),
    },
    icon: renderIcon("Batch"),
  },
  {
    label: t("menu.copy_share_link"),
    key: "copy",
    props: {
      onClick: async () => {
        const url = getShareUrl("playlist", playlistId.value, platform.value);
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
        const { url } = await buildSourceUrl(platform.value, playlistId.value, "playlist");
        window.open(url);
      },
    },
    icon: renderIcon("Link"),
  },
  {
    label: t("menu.view_comment"),
    key: "view_comment",
    show: platformStore.isFeatureSupport(platform.value, FeatureSupportFlag.GetCommentList),
    props: {
      onClick: () => {
        statusStore.commentConfig = {
          id: playlistId.value,
          name: playlistDetailData.value?.name || "",
          creator: playlistDetailData.value?.creator || "",
          platform: platform.value,
          cover: playlistDetailData.value?.cover || "",
          resource_type: "playlist",
        };
        router.push({ name: "comment" });
      },
    },
    icon: renderIcon("Message"),
  },
]);

// Detail and songs fail independently; pagination advances only after success.
const getPlaylistDetail = async (id: string, platform: string, refresh: boolean = false) => {
  if (!id || !platform) return;
  const generation = ++requestGeneration;
  loading.value = true;
  songLoading.value = true;
  detailFailed.value = false;
  songFailed.value = false;
  clearInput();
  if (!refresh) {
    playlistDetailData.value = null;
    playlistData.value = [];
    listScrolling.value = false;
  }
  songPageIndex.value = 0;
  songHasMore.value = false;
  try {
    const detail = await playlistDetail(id, platform);
    if (generation !== requestGeneration) return;
    playlistDetailData.value = detail;
  } catch {
    if (generation === requestGeneration) detailFailed.value = true;
  } finally {
    if (generation === requestGeneration) {
      loading.value = false;
      songLoading.value = false;
    }
  }
  if (generation === requestGeneration && !detailFailed.value) await handleSongs(id, platform);
};

const handleSongs = async (id: string, platform: string) => {
  if (songLoading.value) return;
  const generation = requestGeneration;
  const targetPage = songPageIndex.value + 1;
  songLoading.value = true;
  songFailed.value = false;
  try {
    const { list, has_more } = await playlistSongs(id, platform, targetPage, 1000);
    if (generation !== requestGeneration) return;
    playlistData.value = targetPage === 1 ? list : [...playlistData.value, ...list];
    songPageIndex.value = targetPage;
    songHasMore.value = has_more;
  } catch {
    if (generation === requestGeneration) songFailed.value = true;
  } finally {
    if (generation === requestGeneration) songLoading.value = false;
  }
};

// 列表滚动
const listScroll = (e: Event) => {
  if (isSmallScreen.value) return;
  // 滚动高度
  const scrollTop = (e.target as HTMLElement).scrollTop;
  listScrolling.value = scrollTop > 10;
};

// 清除输入
const clearInput = () => {
  searchValue.value = "";
};

// 加载提示
const loadingMsgShow = (show: boolean = true, count?: number) => {
  if (show) {
    if (count && count <= 800) return;
    loadingMsg.value?.destroy();
    loadingMsg.value = window.$message.loading(t("message.playlist_too_many_songs"), {
      duration: 0,
      closable: true,
    });
  } else {
    loading.value = false;
    loadingMsg.value?.destroy();
    loadingMsg.value = null;
  }
};

// 播放全部歌曲
const playAllSongs = debounce(async () => {
  await loadAllSongs();
  if (songFailed.value || songLoading.value) return;
  if (!playlistDetailData.value || !playlistData.value?.length) return;
  await player.updatePlayList(playlistData.value, undefined, {
    id: playlistDetailData.value.id,
    platform: playlistDetailData.value.platform,
    type: "playlist",
  });
}, 300);

const loadAllSongs = async () => {
  for (; songHasMore.value && !songFailed.value && !songLoading.value;) {
    await reachBottom();
  }
};

// 列表触底
const reachBottom = async () => {
  if (songHasMore.value && !songFailed.value) await handleSongs(playlistId.value, platform.value);
};

onBeforeRouteUpdate((to) => {
  const id = to.query.id as string;
  const platform = to.query.platform as string;
  if (id && platform) {
    oldPlaylistId.value = id;
    oldPlatform.value = platform;
    getPlaylistDetail(id, platform);
  }
});

onActivated(() => {
  // 是否为首次进入
  if (!oldPlaylistId.value) {
    oldPlaylistId.value = playlistId.value;
    oldPlatform.value = platform.value;
  } else {
    // 是否不相同
    const isSame = oldPlaylistId.value === playlistId.value && oldPlatform.value == platform.value;
    oldPlaylistId.value = playlistId.value;
    oldPlatform.value = platform.value;
    // 刷新歌单
    getPlaylistDetail(playlistId.value, platform.value, isSame);
  }
});

onDeactivated(() => loadingMsgShow(false));
onUnmounted(() => {
  requestGeneration++;
  loadingMsgShow(false);
});
onMounted(() => getPlaylistDetail(playlistId.value, platform.value));
</script>

<style lang="scss" scoped>
.playlist:not(.mobile-detail) {
  display: flex;
  flex-direction: column;
  .detail {
    position: absolute;
    display: flex;
    height: 240px;
    width: 100%;
    padding: 12px 0 30px 0;
    will-change: height, opacity;
    z-index: 1;
    transition:
      height 0.3s,
      opacity 0.3s;
    .cover {
      position: relative;
      display: flex;
      width: auto;
      height: 100%;
      aspect-ratio: 1/1;
      margin-right: 20px;
      border-radius: 8px;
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
        border-radius: 8px;
        overflow: hidden;
        z-index: 1;
        transition:
          opacity 0.3s,
          filter 0.3s,
          transform 0.3s;
      }
      .cover-shadow {
        position: absolute;
        top: 6px;
        height: 100%;
        width: 100%;
        filter: blur(12px) opacity(0.6);
        transform: scale(0.92, 0.96);
        z-index: 0;
        background-size: cover;
        aspect-ratio: 1/1;
        :deep(img) {
          opacity: 1;
        }
      }
      .cover-mask {
        position: absolute;
        top: 0;
        left: 0;
        height: 30%;
        width: 100%;
        border-radius: 8px;
        overflow: hidden;
        z-index: 1;
        background: linear-gradient(rgba(0, 0, 0, 0.3), rgba(0, 0, 0, 0));
        transition: opacity 0.3s;
      }
      .play-count {
        position: absolute;
        display: flex;
        align-items: center;
        top: 10px;
        right: 12px;
        color: #fff;
        font-weight: bold;
        z-index: 2;
        transition: opacity 0.3s;
        .n-icon {
          color: #fff;
          font-size: 16px;
          margin-right: 4px;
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
        margin-bottom: 12px;
        border-radius: 8px;
        height: 32px;
      }
      :deep(.n-ellipsis),
      .description {
        margin-bottom: 8px;
        cursor: pointer;
      }
      .name {
        font-size: 30px;
        font-weight: bold;
        margin-bottom: 12px;
        transition:
          font-size 0.3s var(--n-bezier),
          color 0.3s var(--n-bezier);
        .n-icon {
          cursor: pointer;
          transform: translateY(2px);
        }
      }
      .collapse {
        position: absolute;
        left: 0;
        right: 60px;
        top: 60px;
        margin-bottom: 12px;
      }
      .meta {
        .item {
          display: flex;
          align-items: center;
          .n-icon {
            font-size: 20px;
            margin-right: 4px;
          }
          .tags {
            margin-left: 4px;
            .n-tag {
              font-size: 13px;
              line-height: 0;
              cursor: pointer;
              transition:
                transform 0.3s,
                background-color 0.3s,
                color 0.3s;
              &:hover {
                background-color: rgba(var(--primary), 0.14);
              }
              &:active {
                transform: scale(0.95);
              }
            }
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
        .search {
          height: 40px;
          width: 130px;
          display: flex;
          align-items: center;
          border-radius: 25px;
          transition: all 0.3s var(--n-bezier);
          &.n-input--focus {
            width: 200px;
          }
        }
      }
    }
  }
  .song-list,
  .loading,
  .n-empty {
    padding-top: 240px;
    transition:
      padding 0.3s,
      opacity 0.3s;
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
    .song-list,
    .loading,
    .n-empty {
      padding-top: 120px;
    }
  }
}
</style>
