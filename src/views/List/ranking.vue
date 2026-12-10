<!-- 歌单列表 -->
<template>
  <AsyncContent
    :ref="detailPageRef"
    :class="['toplist', { small: listScrolling, 'mobile-detail': isSmallScreen }]"
    :failed="failed"
    :loading="songLoading"
    :has-data="!!playlistDetailData"
    @retry="handleOnlinePlaylist(playlistId, platform)"
  >
    <Transition name="fade" mode="out-in">
      <MobileMusicDetailHeader
        v-if="isSmallScreen && playlistDetailData"
        :key="`${platform}:${playlistId}`"
        v-model:search="searchValue"
        :title="playlistDetailData.name || t('common.unknown_playlist')"
        :cover="playlistDetailData.cover"
        :description="playlistDetailData.description"
        :searchable="!!playlistData.length"
        :loading="loading"
        @play="playAllSongs"
      >
        <template #meta>
          <n-text depth="3">
            {{ t("common.songs") }} · {{ playlistDetailData.total_count || 0 }}
          </n-text>
          <n-text v-if="playlistDetailData.play_count" depth="3">
            <SvgIcon name="Play" :size="12" />
            {{ n(Number(playlistDetailData.play_count), "number") }}
          </n-text>
        </template>
        <template #actions>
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
            <n-ellipsis
              v-if="playlistDetailData.description"
              :line-clamp="1"
              :tooltip="{
                trigger: 'click',
                placement: 'bottom',
                width: 'trigger',
                scrollable: true,
                contentStyle: 'white-space: pre-line; max-height:400px',
              }"
            >
              {{ playlistDetailData.description }}
            </n-ellipsis>
            <!-- 信息 -->
            <n-flex class="meta">
              <!--              <div class="item">-->
              <!--                <SvgIcon name="Person" :depth="3" />-->
              <!--                <n-text>{{ playlistDetailData.creator || "未知用户名" }}</n-text>-->
              <!--              </div>-->
              <div class="item">
                <SvgIcon name="Music" :depth="3" />
                <n-text>{{ playlistDetailData.total_count || 0 }}</n-text>
              </div>
            </n-flex>
          </n-collapse-transition>
          <n-flex class="menu" justify="space-between">
            <n-flex class="left" align="flex-end">
              <n-button
                :focusable="false"
                :disabled="loading"
                :loading="loading"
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
                  loading
                    ? isSamePlaylist
                      ? t("common.updating") + "..."
                      : `${t("common.loading")}... (${
                          playlistData.length === Number(playlistDetailData.total_count)
                            ? 0
                            : playlistData.length
                        }/${playlistDetailData.total_count})`
                    : t("common.play")
                }}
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
            <n-flex class="right">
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
    <Transition name="fade" mode="out-in">
      <SongList
        v-if="!searchValue || searchData?.length"
        :data="playlistDataShow"
        :loading="songLoading"
        :height="songListHeight"
        :single-click-action="isSmallScreen"
        :load-more="songHasMore && !failed"
        :show-footer="!failed"
        disabled-sort
        @scroll="listScroll"
        @reach-bottom="reachBottom"
        :song-row-action="searchData?.length ? 'single' : 'list'"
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
</template>

<script setup lang="ts">
import { gatewayProxyUrl } from "@/platform/gateway";
import type { DropdownOption, MessageReactive } from "naive-ui";
import { getRanking } from "@/api/playlist";
import { copyData, coverLoaded, renderIcon } from "@/utils/helper";
import { getShareUrl } from "@/utils/shareUrl";
import { useSongSearch } from "@/composables/useSongSearch";
import { renderToolbar } from "@/utils/meta";
import { debounce } from "lodash-es";
import AsyncContent from "@/components/Page/AsyncContent.vue";
import MobileMusicDetailHeader from "@/components/Page/MobileMusicDetailHeader.vue";
import { useMusicDetailLayout } from "@/composables/useMusicDetailLayout";
import { useStatusStore } from "@/stores";
import { openBatchList } from "@/utils/modal";
import { usePlayer } from "@/utils/player";
import type { SongInfo, RankingInfo } from "@/types/main.hemusic";
import { computed } from "vue";
import SongList from "@/components/List/SongList.vue";
import { useI18n } from "vue-i18n";
const { t, n } = useI18n();
const { isSmallScreen, detailPageRef } = useMusicDetailLayout();

const router = useRouter();
const player = usePlayer();
const statusStore = useStatusStore();

// 搜索数据
const songHasMore = ref<boolean>(false);
const songLoading = ref<boolean>(false);
const songPageIndex = ref<number>(0);
const failed = ref(false);
let requestGeneration = 0;
let lastId = "";

// 歌单数据
const playlistData = shallowRef<SongInfo[]>([]);
const playlistDetailData = ref<RankingInfo | null>(null);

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

// 是否为相同歌单
const isSamePlaylist = computed<boolean>(
  () => oldPlaylistId.value === playlistId.value && oldPlatform.value === platform.value,
);

// 更多操作
const moreOptions = computed<DropdownOption[]>(() => [
  {
    label: t("menu.copy_share_link"),
    key: "copy",
    props: {
      onClick: () => {
        const url = getShareUrl("ranking", playlistId.value, platform.value);
        copyData(url, t("menu.share_link_copied"));
      },
    },
    icon: renderIcon("Share"),
  },
  {
    label: t("common.batch_operation"),
    key: "batch",
    props: {
      onClick: () => openBatchList(playlistDataShow.value, false),
    },
    icon: renderIcon("Batch"),
  },
]);

// 获取歌单基础信息
const getTopDetail = async (id: string, platform: string, refresh: boolean = false) => {
  if (!id || !platform) return;
  requestGeneration++;
  songLoading.value = false;
  songPageIndex.value = 0;
  lastId = "";
  failed.value = false;
  // 设置加载状态
  loading.value = true;
  // 清空数据
  clearInput();
  if (!refresh) resetPlaylistData();
  // 在线歌单
  await handleOnlinePlaylist(id, platform);
};

// 重置歌单数据
const resetPlaylistData = () => {
  playlistDetailData.value = null;
  playlistData.value = [];
  listScrolling.value = false;
  songPageIndex.value = 0;
  songLoading.value = false;
  songHasMore.value = false;
};

// 获取在线歌单
const handleOnlinePlaylist = async (id: string, platform: string) => {
  if (songLoading.value) return;
  const generation = requestGeneration;
  const targetPage = songPageIndex.value + 1;
  songLoading.value = true;
  failed.value = false;
  try {
    const detail = await getRanking(id, platform, targetPage, 100, lastId);
    if (generation !== requestGeneration) return;
    if (targetPage === 1) playlistDetailData.value = detail;
    playlistData.value = targetPage === 1 ? detail.songs : [...playlistData.value, ...detail.songs];
    songPageIndex.value = targetPage;
    lastId = detail.last_id || "";
    songHasMore.value = detail.has_more;
  } catch {
    if (generation === requestGeneration) failed.value = true;
  } finally {
    if (generation === requestGeneration) {
      loading.value = false;
      songLoading.value = false;
    }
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
const playAllSongs = debounce(() => {
  if (!playlistDetailData.value || !playlistData.value?.length) return;
  player.updatePlayList(playlistData.value, undefined, {
    id: playlistDetailData.value?.id,
    platform: playlistDetailData.value?.platform,
    type: "top",
  });
}, 300);

// 列表触底
const reachBottom = () => {
  if (songHasMore.value && !failed.value) handleOnlinePlaylist(playlistId.value, platform.value);
};

onBeforeRouteUpdate((to) => {
  const id = to.query.id as string;
  const platform = to.query.platform as string;
  if (id && platform) {
    oldPlaylistId.value = id;
    oldPlatform.value = platform;
    getTopDetail(id, platform);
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
    getTopDetail(playlistId.value, platform.value, isSame);
  }
});

onDeactivated(() => loadingMsgShow(false));
onUnmounted(() => {
  requestGeneration++;
  loadingMsgShow(false);
});
onMounted(() => getTopDetail(playlistId.value, platform.value));
</script>

<style lang="scss" scoped>
.toplist:not(.mobile-detail) {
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
      padding-right: 60px;
      :deep(.n-skeleton) {
        margin-bottom: 12px;
        border-radius: 8px;
        height: 32px;
      }
      :deep(.n-ellipsis) {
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
