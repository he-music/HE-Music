<!-- 视频 -->
<template>
  <div
    ref="videoRoot"
    class="video"
    :class="{ immersive }"
    :role="immersive ? 'dialog' : undefined"
    :aria-modal="immersive ? true : undefined"
    :aria-label="immersive ? t('video_feed.immersive') : undefined"
    :style="immersive ? { position: 'fixed', height: '100dvh' } : undefined"
    tabindex="-1"
    @keydown="onVideoKeydown"
  >
    <div class="view-toolbar">
      <n-button ref="modeButton" @click="toggleImmersive">{{
        t(immersive ? "video_feed.exit_immersive" : "video_feed.immersive")
      }}</n-button>
    </div>
    <div class="video-layout" :class="{ 'with-feed': canLoadFeeds }">
      <!-- 视频信息 -->
      <Transition name="fade" mode="out-in">
        <div v-if="videoData" class="info">
          <n-h2 class="name">
            <n-ellipsis :line-clamp="1" :tooltip="{ placement: 'bottom' }">
              {{ videoData.name || t("common.unknown_video") }}
            </n-ellipsis>
          </n-h2>
          <n-flex class="meta" align="center">
            <div class="item">
              <SvgIcon name="Video" :depth="3" />
              <n-text>{{ n(Number(videoData.play_count) || 0, "number") }}</n-text>
            </div>
            <!--          <div class="item">-->
            <!--            <SvgIcon name="Chat" :depth="3" />-->
            <!--            <n-text>{{ formatNumber(videoData.commentCount || 0) }}</n-text>-->
            <!--          </div>-->
            <!--          <div class="item">-->
            <!--            <SvgIcon name="Time" :depth="3" />-->
            <!--            <n-text>{{ formatTimestamp(videoData.updateTime || videoData.createTime) }}</n-text>-->
            <!--          </div>-->
          </n-flex>
        </div>
        <div v-else class="info">
          <n-skeleton :repeat="2" text round />
        </div>
      </Transition>
      <!-- 视频播放器 -->
      <div ref="gestureSurface" class="player" :class="{ 'gesture-active': gesturesEnabled }">
        <div ref="playerHost" class="player-host" />
        <div v-if="videoLoading || videoFailed" class="player-state">
          <n-spin v-if="videoLoading" />
          <template v-else>
            <n-text>{{ t("message.get_video_data_fail") }}</n-text>
            <n-button @click="getVideoData(videoId, videoPlatform)">{{
              t("page_section.retry")
            }}</n-button>
          </template>
        </div>
      </div>
      <div v-if="immersive" class="video-actions">
        <n-button :disabled="!canPrevious || videoLoading" @click="changeVideo(-1)">{{
          t("video_feed.previous")
        }}</n-button>
        <n-button
          :disabled="!canNext || videoLoading || navigating"
          :loading="navigating"
          @click="changeVideo(1)"
          >{{ t("video_feed.next") }}</n-button
        >
        <n-button v-if="supportsComments" @click="commentsOpen = true">{{
          t("video_feed.view_comments")
        }}</n-button>
        <span class="navigation-hint" role="status">{{
          navigationMessage || t("video_feed.gesture_hint")
        }}</span>
      </div>
      <aside v-if="canLoadFeeds" class="feed-panel">
        <div class="feed-header">
          <n-h3>{{ t("video_feed.title") }}</n-h3>
          <n-text depth="3">{{ feedItems.length }}</n-text>
        </div>
        <div v-if="feedLoading && !feedItems.length" class="feed-loading">
          <n-skeleton v-for="item in 4" :key="item" height="64px" round />
        </div>
        <n-empty
          v-else-if="feedFailed && !feedItems.length"
          :description="t('page_section.load_failed')"
        >
          <template #extra>
            <n-button size="small" @click="loadMvFeeds()">{{ t("page_section.retry") }}</n-button>
          </template>
        </n-empty>
        <div v-else class="feed-list">
          <button
            v-for="item in feedItems"
            :key="`${item.platform}-${item.id}`"
            class="feed-item"
            :class="{ active: item.id === videoId && item.platform === videoPlatform }"
            type="button"
            @click="selectFeedItem(item)"
          >
            <s-image
              :src="item.cover"
              default-src="/images/video.jpg?asset"
              class="feed-cover"
              once
            />
            <span class="feed-item-content">
              <n-text class="feed-name" :depth="item.id === videoId ? 1 : 2">{{
                item.name
              }}</n-text>
              <n-text v-if="item.creator" class="feed-creator" depth="3">{{ item.creator }}</n-text>
            </span>
          </button>
          <n-button
            v-if="feedHasMore || feedLoading"
            class="feed-more"
            secondary
            strong
            :loading="feedLoading"
            @click="loadMvFeeds()"
          >
            {{ t("common.load_more") }}
          </n-button>
          <n-text v-if="feedFailed" class="feed-error" depth="3">
            {{ t("page_section.load_failed") }}
            <n-button text type="primary" @click="loadMvFeeds()">{{
              t("page_section.retry")
            }}</n-button>
          </n-text>
        </div>
      </aside>
      <!-- 菜单 -->
      <!--    <Transition name="fade" mode="out-in">-->
      <!--      <n-flex :key="videoData?.id" class="menu" justify="space-between" align="center">-->
      <!--        <n-flex class="control">-->
      <!--          &lt;!&ndash; 点赞 &ndash;&gt;-->
      <!--          <n-button :focusable="false" quaternary>-->
      <!--            <template #icon>-->
      <!--              <SvgIcon :name="videoData?.liked ? 'ThumbUp' : 'ThumbUpOff'" />-->
      <!--            </template>-->
      <!--            {{ formatNumber(videoData?.likedCount || 0) }}-->
      <!--          </n-button>-->
      <!--          &lt;!&ndash; 收藏 &ndash;&gt;-->
      <!--          <n-button :focusable="false" quaternary>-->
      <!--            <template #icon>-->
      <!--              <SvgIcon name="Favorite" />-->
      <!--              &lt;!&ndash; FavoriteBorder &ndash;&gt;-->
      <!--            </template>-->
      <!--            {{ formatNumber(videoData?.subCount || 0) }}-->
      <!--          </n-button>-->
      <!--          &lt;!&ndash; 分享 &ndash;&gt;-->
      <!--          <n-button :focusable="false" quaternary>-->
      <!--            <template #icon>-->
      <!--              <SvgIcon name="Share" />-->
      <!--              &lt;!&ndash; FavoriteBorder &ndash;&gt;-->
      <!--            </template>-->
      <!--            {{ formatNumber(videoData?.shareCount || 0) }}-->
      <!--          </n-button>-->
      <!--        </n-flex>-->
      <!--      </n-flex>-->
      <!--    </Transition>-->
      <!--     简介及标签-->
      <!-- 简介及标签 -->
      <Transition name="fade" mode="out-in">
        <div v-if="videoData" class="desc">
          <n-divider />
          <n-ellipsis :line-clamp="3" :tooltip="{ placement: 'bottom', width: 'trigger' }">
            {{ videoData?.description || t("common.no_description") }}
          </n-ellipsis>
          <!--          <n-flex v-if="videoData?.tags" class="tags">-->
          <!--            <n-tag v-for="(item, index) in videoData.tags" :key="index" :bordered="false" round>-->
          <!--              {{ item }}-->
          <!--            </n-tag>-->
          <!--          </n-flex>-->
          <n-divider />
        </div>
        <div v-else class="desc">
          <n-skeleton :repeat="3" text round />
        </div>
      </Transition>
      <!-- 评论 -->
      <VideoComments
        v-if="supportsComments && !immersive"
        class="comment"
        :data="commentData"
        :loading="commentLoading"
        :failed="commentFailed"
        :has-more="commentHasMore"
        :total="commentTotalCount"
        :sort="commentType"
        @sort="changeCommentType"
        @retry="retryComments"
        @more="loadMoreComment"
        @sub="loadSubMore"
      />
      <n-drawer
        v-model:show="commentsOpen"
        class="video-comments-drawer"
        :placement="narrowScreen ? 'bottom' : 'right'"
        :width="420"
        height="60dvh"
        :z-index="3100"
      >
        <n-drawer-content :title="t('common.comment')" closable>
          <VideoComments
            :data="commentData"
            :loading="commentLoading"
            :failed="commentFailed"
            :has-more="commentHasMore"
            :total="commentTotalCount"
            :sort="commentType"
            @sort="changeCommentType"
            @retry="retryComments"
            @more="loadMoreComment"
            @sub="loadSubMore"
          />
        </n-drawer-content>
      </n-drawer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useDataStore, usePlatformStore, useStatusStore } from "@/stores";
import { getMVUrlStr, mvFeeds, videoDetail } from "@/api/video";
import { useComments } from "@/composables/useComments";
import { usePlayer } from "@/core/playback/player";
import type { MVInfo } from "@/types/main.hemusic";
import { FeatureSupportFlag } from "@/api/platform";
import { useI18n } from "vue-i18n";
import { useVideoFeed } from "@/composables/useVideoFeed";
import { createVideoPlayback, type VideoSource } from "@/utils/videoPlayback";
import { createVideoDetailCache } from "@/utils/videoDetailCache";
import { useVideoGestures } from "@/composables/useVideoGestures";
import VideoComments from "@/components/Video/VideoComments.vue";
import { useMediaQuery } from "@vueuse/core";
import { useOverlayBack } from "@/composables/useOverlayBack";

const { t, n, locale } = useI18n();

const player = usePlayer();
const router = useRouter();
const statusStore = useStatusStore();
const dataStore = useDataStore();
const platformStore = usePlatformStore();

// 视频参数
const videoId = computed<string>(() => router.currentRoute.value.query.id as string);
const videoPlatform = computed<string>(() => router.currentRoute.value.query.platform as string);

// 视频数据
const playerHost = ref<HTMLDivElement | null>(null);
const videoData = ref<MVInfo | null>(null);

// 评论数据
const commentType = ref<"hot" | "new">("hot");
const commentReady = ref("");

const canLoadFeeds = computed(() =>
  platformStore.isFeatureSupport(videoPlatform.value, FeatureSupportFlag.ListMVFeeds),
);
const {
  items: feedItems,
  loading: feedLoading,
  failed: feedFailed,
  hasMore: feedHasMore,
  loadMore: loadMvFeeds,
} = useVideoFeed(canLoadFeeds, videoData, mvFeeds);

const selectFeedItem = (item: MVInfo) => {
  if (item.id === videoId.value && item.platform === videoPlatform.value) return;
  router.push({ name: "video", query: { id: item.id, platform: item.platform } });
};

let playback: ReturnType<typeof createVideoPlayback> | undefined;
let videoRequest = 0;
const videoLoading = ref(false);
const videoFailed = ref(false);
watch(locale, (language) => playback?.setLocale(language));

const detailCache = createVideoDetailCache(videoDetail);
const immersive = ref(false);
const commentsOpen = ref(false);
useOverlayBack(commentsOpen, () => {
  commentsOpen.value = false;
});
const narrowScreen = useMediaQuery("(max-width: 760px)");
const videoRoot = ref<HTMLElement | null>(null);
const gestureSurface = ref<HTMLElement | null>(null);
const modeButton = ref<{ $el: HTMLButtonElement } | null>(null);
const supportsComments = computed(() =>
  platformStore.isFeatureSupport(videoPlatform.value, FeatureSupportFlag.GetCommentList),
);
const {
  data: commentData,
  loading: commentLoading,
  failed: commentFailed,
  hasMore: commentHasMore,
  total: commentTotalCount,
  loadMore: loadMoreComment,
  retry: retryComments,
  loadSubMore,
} = useComments(() => ({
  id: videoId.value,
  platform: videoPlatform.value,
  resourceType: "mv",
  hot: commentType.value === "hot",
  enabled:
    supportsComments.value &&
    commentReady.value === JSON.stringify([videoId.value, videoPlatform.value]),
}));
const navigating = ref(false);
const navigationMessage = ref("");
const currentIndex = computed(() =>
  feedItems.value.findIndex(
    (item) => item.id === videoId.value && item.platform === videoPlatform.value,
  ),
);
const canPrevious = computed(() => currentIndex.value > 0);
const canNext = computed(
  () =>
    currentIndex.value >= 0 &&
    (currentIndex.value + 1 < feedItems.value.length ||
      feedHasMore.value ||
      feedFailed.value ||
      feedLoading.value),
);
const gesturesEnabled = computed(
  () => immersive.value && !commentsOpen.value && canLoadFeeds.value,
);
useVideoGestures(gestureSurface, gesturesEnabled, (direction) => {
  void changeVideo(direction);
});

const toggleImmersive = async () => {
  immersive.value = !immersive.value;
  commentsOpen.value = false;
  await nextTick();
  if (immersive.value) videoRoot.value?.focus();
  else modeButton.value?.$el?.focus();
};
const changeVideo = async (direction: -1 | 1) => {
  if (videoLoading.value || navigating.value || commentsOpen.value) return;
  if ((direction === -1 && !canPrevious.value) || (direction === 1 && !canNext.value)) return;
  navigating.value = true;
  navigationMessage.value = "";
  const index = currentIndex.value;
  const identity = `${videoPlatform.value}:${videoId.value}`;
  try {
    if (direction === 1 && index + 1 >= feedItems.value.length) await loadMvFeeds();
    if (identity !== `${videoPlatform.value}:${videoId.value}`) return;
    const next = feedItems.value[index + direction];
    if (next)
      await router.replace({ name: "video", query: { id: next.id, platform: next.platform } });
    else
      navigationMessage.value = t(
        feedFailed.value ? "page_section.load_failed" : "video_feed.no_next",
      );
  } finally {
    navigating.value = false;
  }
};
const onVideoKeydown = (event: KeyboardEvent) => {
  if (
    event.defaultPrevented ||
    !immersive.value ||
    commentsOpen.value ||
    document.fullscreenElement
  )
    return;
  if (event.key === "Tab") {
    const targets = Array.from(
      videoRoot.value?.querySelectorAll<HTMLElement>(
        'button:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex="0"]',
      ) || [],
    ).filter((element) => element.getClientRects().length > 0);
    const first = targets[0];
    const last = targets[targets.length - 1];
    if (
      event.shiftKey &&
      (document.activeElement === first || document.activeElement === videoRoot.value)
    ) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    void toggleImmersive();
    return;
  }
  if (
    event
      .composedPath()
      .some(
        (target) =>
          target instanceof Element &&
          target.matches(
            "input,button,select,textarea,[contenteditable],[role=slider],[role^=menuitem]",
          ),
      )
  )
    return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    event.stopPropagation();
    void changeVideo(event.key === "ArrowDown" ? 1 : -1);
  }
};
watch([immersive, currentIndex, () => feedItems.value.length], () => {
  if (!immersive.value || currentIndex.value < 0) return;
  const next = feedItems.value[currentIndex.value + 1];
  if (next) void detailCache.get(next.id, next.platform).catch(() => {});
  if (currentIndex.value >= feedItems.value.length - 2 && feedHasMore.value && !feedFailed.value)
    void loadMvFeeds();
});

const getVideoData = async (id: string, platform: string) => {
  if (!id || !platform || !playerHost.value) return;
  const request = ++videoRequest;
  commentReady.value = "";
  navigationMessage.value = "";
  playback?.pause();
  videoLoading.value = true;
  videoFailed.value = false;
  try {
    const result = await detailCache.get(id, platform);
    if (request !== videoRequest) return;
    videoData.value = { ...result, id, platform };
    const sources = (result.links || []).map<VideoSource>((item) => ({
      src: item.url || getMVUrlStr(platform, id, item.quality, item.format, true, dataStore.token),
      type: item.format === "hls" ? "application/x-mpegURL" : "video/mp4",
      size: item.quality,
    }));
    if (!sources.length) throw new Error("No video sources");
    playback ??= createVideoPlayback(
      playerHost.value,
      { autoplay: true, locale: locale.value },
      () => player.pause(),
      () => {
        videoFailed.value = true;
        detailCache.clear();
      },
    );
    await playback.setSource(sources, result.name, result.cover);
    if (request !== videoRequest) return;
    commentReady.value = JSON.stringify([id, platform]);
  } catch (error) {
    if (request !== videoRequest) return;
    videoFailed.value = true;
    detailCache.clear();
    console.error("Error getting video data:", error);
  } finally {
    if (request === videoRequest) videoLoading.value = false;
  }
};

// 关闭音乐播放
const closeMusic = (close: boolean = true) => {
  statusStore.showPlayBar = !close;
  if (close) player.pause();
};

const changeCommentType = (type: "hot" | "new") => {
  if (type === commentType.value) return;
  commentType.value = type;
};

watch([videoId, videoPlatform], ([id, platform], previous) => {
  if (previous && (id !== previous[0] || platform !== previous[1])) {
    getVideoData(id, platform);
  }
});

onUnmounted(() => {
  closeMusic(false);
  videoRequest++;
  detailCache.clear();
  playback?.destroy();
});

onMounted(() => {
  closeMusic();
  // 获取视频数据
  getVideoData(videoId.value, videoPlatform.value);
});
</script>

<style lang="scss" scoped>
.video {
  min-width: 0;
  width: 100%;
  container-type: inline-size;
  --media-accent-color: var(--primary-hex);
  .info {
    display: flex;
    flex-direction: column;
    justify-content: space-around;
    height: 60px;
    margin: 20px 0;
    .name {
      font-size: 28px;
      font-weight: bold;
      line-height: 30px;
      margin-bottom: 8px;
    }
    .meta {
      width: 100%;
      .item {
        display: flex;
        align-items: center;
        .n-icon {
          font-size: 18px;
          margin-right: 6px;
        }
      }
    }
  }
  .view-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 12px 0;
  }
  .video-actions {
    grid-area: actions;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 12px;
  }
  .navigation-hint {
    font-size: 12px;
    opacity: 0.7;
  }
  &.immersive {
    position: fixed;
    inset: 0;
    z-index: 3000;
    width: 100%;
    height: 100dvh;
    box-sizing: border-box;
    background: var(--background-hex);
    padding: max(12px, env(safe-area-inset-top)) 20px max(12px, env(safe-area-inset-bottom));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    container-type: normal;
    .view-toolbar {
      flex: 0 0 auto;
    }
    .video-layout,
    .video-layout.with-feed {
      flex: 1;
      min-height: 0;
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: "player" "actions" "info";
      grid-template-rows: minmax(0, 1fr) auto auto;
    }
    .feed-panel,
    .desc {
      display: none;
    }
    .info {
      height: auto;
      margin: 12px 0 0;
      .name {
        font-size: 20px;
      }
    }
    .player {
      height: 100%;
      min-height: 0;
      max-width: none;
      background: #000;
      .player-host {
        height: 100%;
        min-height: 0;
        aspect-ratio: auto;
      }
      &.gesture-active {
        touch-action: pan-x;
      }
      :deep(:is(video, hlsjs-video)) {
        transform: translateY(var(--swipe-y, 0px));
      }
    }
    @media (max-width: 760px) {
      padding-left: 8px;
      padding-right: 8px;
      .navigation-hint {
        flex-basis: 100%;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .player :deep(:is(video, hlsjs-video)) {
        transform: none;
      }
    }
  }
  .video-layout {
    display: grid;
    min-width: 0;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: "info" "player" "desc" "comment";
    grid-template-rows: auto auto auto 1fr;
    &.with-feed {
      grid-template-columns: minmax(0, 1fr) minmax(220px, 300px);
      grid-template-areas:
        "info feed"
        "player feed"
        "desc feed"
        "comment feed";
    }
    column-gap: 20px;
    align-items: start;
    > .info {
      grid-area: info;
      min-width: 0;
    }
    > .player {
      grid-area: player;
    }
    > .desc {
      grid-area: desc;
      min-width: 0;
    }
    > .comment {
      grid-area: comment;
      min-width: 0;
    }
  }
  .player-state {
    position: absolute;
    inset: 0;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    background: var(--background-hex);
  }
  .player {
    min-width: 0;
    position: relative;
    width: 100%;
    max-width: calc(580px * 16 / 9);
    justify-self: center;
    border-radius: 12px;
    overflow: hidden;
    min-height: 200px;
    .player-host {
      width: 100%;
      min-height: 200px;
      aspect-ratio: 16 / 9;
      background: var(--video-player-background, #000);
    }
    :deep(:is(media-i18n, video-player, video-neutral-skin, video, hlsjs-video)) {
      display: block;
      width: 100%;
      height: 100%;
    }
    :deep(:is(video, hlsjs-video)) {
      background: var(--video-player-background, #000);
    }
    :deep(video) {
      object-fit: contain;
    }
  }
  .feed-panel {
    grid-area: feed;
    align-self: start;
    min-width: 0;
    box-sizing: border-box;
    margin-top: 20px;
    padding: 12px;
    border: 1px solid var(--n-border-color);
    border-radius: 12px;
    background: var(--n-color);
  }
  .feed-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    .n-h3 {
      margin: 0;
    }
  }
  .feed-loading {
    display: grid;
    gap: 8px;
  }
  .feed-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }
  .feed-item {
    display: flex;
    gap: 10px;
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    padding: 6px;
    border: 0;
    border-radius: 8px;
    color: inherit;
    background: transparent;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.2s ease;
    &:hover,
    &.active {
      background: rgba(var(--primary), 0.12);
    }
  }
  .feed-cover {
    flex: 0 0 96px;
    width: 96px;
    height: 54px;
    border-radius: 6px;
    overflow: hidden;
  }
  .feed-item-content {
    display: flex;
    min-width: 0;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
  }
  .feed-name,
  .feed-creator {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .feed-more {
    width: 100%;
    margin-top: 4px;
  }
  .feed-error {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 8px 0;
  }
  @container (max-width: 760px) {
    .video-layout.with-feed {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: "info" "player" "desc" "feed" "comment";
      grid-template-rows: auto;
    }
    .feed-panel {
      margin: 0 0 20px;
    }
  }
  .menu {
    height: 40px;
    margin: 20px 0;
    .artist {
      display: flex;
      align-items: center;
      margin-left: 8px;
      cursor: pointer;
      .cover {
        margin-right: 12px;
        width: 40px;
        height: 40px;
      }
      .name {
        display: inline-flex;
        flex-direction: column;
        font-size: 16px;
        font-weight: bold;
        &::after {
          content: "查看详情";
          font-size: 12px;
          font-weight: normal;
          opacity: 0.6;
        }
      }
    }
    .n-button {
      border-radius: 8px;
    }
  }
  .desc {
    padding: 0 6px;
    margin-bottom: 20px;
    .n-divider {
      margin: 12px 0;
    }
    :deep(.n-ellipsis) {
      cursor: pointer;
    }
    .tags {
      margin-top: 4px;
    }
  }
  .comment {
    .title {
      margin-bottom: 20px;
      .n-h {
        display: inline-flex;
        align-items: center;
        margin-bottom: 0;
        .num {
          margin-left: 6px;
          font-size: 14px;
          line-height: 18px;
        }
      }
    }
  }
}
</style>
