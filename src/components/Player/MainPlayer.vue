<template>
  <div
    :class="[
      'main-player',
      {
        show: musicStore.isHasPlayer && statusStore.showPlayBar,
        'mobile-layout': isMobilePlayBar,
        compact: !isDesktop,
        playing: statusStore.playStatus,
      },
    ]"
  >
    <!-- 进度条 -->
    <PlayerSlider>
      <template
        v-if="showProgressDecoration && settingStore.immersiveSkin === 'tidal-specimen'"
        #thumbDecoration="{ dragging, hasProgress }"
      >
        <TidalProgressParticles v-if="hasProgress" :active="dragging || statusStore.playStatus" />
      </template>
      <template
        v-if="showProgressDecoration && settingStore.immersiveSkin === 'paper-kite-sky'"
        #dragDecoration="{ active, direction }"
      >
        <Transition name="paper-kite-tail">
          <svg
            v-if="active"
            class="paper-kite-progress-tail"
            :data-direction="direction"
            viewBox="0 0 14 12"
            aria-hidden="true"
          >
            <path d="M 2 0 H 12 L 14 12 L 7 8 L 0 12 Z" />
            <path class="paper-kite-tail-fold" d="M 7 0 H 12 L 14 12 L 7 8 Z" />
          </svg>
        </Transition>
      </template>
    </PlayerSlider>
    <!-- 信息 -->
    <div class="play-data">
      <!-- 封面 -->
      <Transition name="fade" mode="out-in">
        <div
          :key="musicStore.playSong.cover"
          class="cover"
          @click.stop="statusStore.showFullPlayer = true"
        >
          <n-image
            :src="gatewayProxyUrl(musicStore.songCover)"
            :alt="musicStore.songCover"
            fallback-src="/images/song.jpg?asset"
            class="cover-img"
            preview-disabled
            @load="coverLoaded"
          >
            <template #placeholder>
              <div class="cover-loading">
                <img src="/images/song.jpg?asset" class="loading-img" alt="loading-img" />
              </div>
            </template>
          </n-image>
          <!-- 打开播放器 -->
          <SvgIcon name="Expand" :size="30" />
        </div>
      </Transition>
      <!-- 信息 -->
      <Transition name="left-sm" mode="out-in">
        <div :key="musicStore.playSong.id" class="info">
          <div class="data">
            <!-- 名称 -->
            <TextContainer
              :key="musicStore.playSong.name"
              :text="musicStore.playSong.name"
              :speed="0.2"
              class="name"
            />
            <!-- 倍速 -->
            <n-tag
              v-if="statusStore.playRate !== 1"
              type="primary"
              size="small"
              round
              @click="openChangeRate"
            >
              {{ statusStore.playRate }}x
            </n-tag>
            <!-- 电台模式入口：点击回到当前电台所在列表 -->
            <n-tooltip v-if="statusStore.radioMode" trigger="hover" placement="top">
              <template #trigger>
                <SvgIcon name="Radio" :size="20" class="radio-mode" @click.stop="jumpRadioList" />
              </template>
              {{ radioModeTip }}
            </n-tooltip>
            <!-- 喜欢 -->
            <SvgIcon
              :name="dataStore.isLikeSong(musicStore.playSong) ? 'Favorite' : 'FavoriteBorder'"
              :size="20"
              class="like"
              @click="toLikeSong(musicStore.playSong, !dataStore.isLikeSong(musicStore.playSong))"
            />
            <!-- 更多操作 -->
            <n-dropdown :options="songMoreOptions" trigger="click" placement="top-start">
              <SvgIcon name="FormatList" :size="20" :depth="2" class="more" />
            </n-dropdown>
          </div>
          <Transition name="fade" mode="out-in">
            <!-- 歌词 -->
            <TextContainer
              v-if="isShowLyrics && instantLyrics"
              :key="instantLyrics"
              :text="instantLyrics"
              :speed="0.2"
              :delay="500"
              class="lyric"
            />
            <!-- 歌手 -->
            <div v-else class="artists">
              <template v-if="Array.isArray(musicStore.playSong.artists)">
                <n-text
                  v-for="(item, index) in musicStore.playSong.artists"
                  :key="index"
                  class="ar-item"
                  @click="openJumpArtist(musicStore.playSong.platform, musicStore.playSong.artists)"
                >
                  {{ item.name }}
                </n-text>
              </template>
              <n-text
                v-else
                class="ar-item"
                @click="openJumpArtist(musicStore.playSong.platform, musicStore.playSong.artists)"
              >
                {{ musicStore.playSong.artists || t("common.unknown_artist") }}
              </n-text>
            </div>
          </Transition>
        </div>
      </Transition>
    </div>
    <!-- 控制 -->
    <div class="play-control">
      <!-- 上一曲 -->
      <div
        v-if="!statusStore.radioMode"
        v-debounce="() => player.nextOrPrev('prev')"
        class="play-icon play-control-prev"
      >
        <SvgIcon :size="26" name="SkipPrev" />
      </div>
      <!-- 播放暂停 -->
      <n-button
        :loading="statusStore.playLoading"
        :focusable="false"
        :keyboard="false"
        class="play-pause"
        type="primary"
        strong
        secondary
        circle
        @click.stop="player.playOrPause()"
      >
        <template #icon>
          <Transition name="fade" mode="out-in">
            <SvgIcon
              :key="statusStore.playStatus ? 'Pause' : 'Play'"
              :name="statusStore.playStatus ? 'Pause' : 'Play'"
              :size="28"
            />
          </Transition>
        </template>
      </n-button>
      <!-- 下一曲 -->
      <div v-debounce="() => player.nextOrPrev('next')" class="play-icon play-control-next">
        <SvgIcon :size="26" name="SkipNext" />
      </div>
    </div>
    <!-- 功能 -->
    <Transition name="fade" mode="out-in">
      <n-flex
        :key="statusStore.radioMode ? 'fm' : 'normal'"
        :size="[8, 0]"
        class="play-menu"
        justify="end"
      >
        <!-- 时间相关 -->
        <Transition name="fade" mode="out-in">
          <n-flex
            :key="statusStore.autoClose.enable ? 'autoClose' : 'time'"
            :size="4"
            justify="center"
            class="time-container"
            vertical
          >
            <div class="time">
              <n-text depth="2"><PlayerTime /></n-text>
              <n-text depth="2"><PlayerTime duration /></n-text>
            </div>
            <!-- 定时关闭 -->
            <n-tag
              v-if="statusStore.autoClose.enable"
              size="small"
              type="primary"
              round
              @click="openAutoClose"
            >
              {{ convertSecondsToTime(statusStore.autoClose.remainTime) }}
              <template #icon>
                <SvgIcon name="TimeAuto" />
              </template>
            </n-tag>
          </n-flex>
        </Transition>
        <!-- 功能区 -->
        <PlayerRightMenu />
      </n-flex>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { gatewayProxyUrl } from "@/platform/gateway";
import type { DropdownOption } from "naive-ui";
import {
  useDataStore,
  useMusicStore,
  usePlatformStore,
  useSettingStore,
  useStatusStore,
} from "@/stores";
import { convertSecondsToTime } from "@/utils/time";
import PlayerTime from "./PlayerComponents/PlayerTime.vue";
import { renderIcon, coverLoaded } from "@/utils/helper";
import { toLikeSong } from "@/utils/auth";
import {
  openAutoClose,
  openChangeRate,
  openDownloadSong,
  openJumpArtist,
  openPlaylistAdd,
} from "@/utils/modal";
import { usePlayer } from "@/utils/player";
import { FeatureSupportFlag } from "@/api/platform";
import { useI18n } from "vue-i18n";
import { computed, defineAsyncComponent } from "vue";
import { useMobile } from "@/composables/useMobile";

const TidalProgressParticles = defineAsyncComponent(
  () => import("@/components/Theme/TidalProgressParticles.vue"),
);

const { t } = useI18n();
const player = usePlayer();
const router = useRouter();
const dataStore = useDataStore();
const musicStore = useMusicStore();
const statusStore = useStatusStore();
const settingStore = useSettingStore();
const platformStore = usePlatformStore();

const showProgressDecoration = computed(
  () => musicStore.isHasPlayer && statusStore.showPlayBar && !statusStore.showFullPlayer,
);

const playerRef = ref<HTMLElement | null>(null);
const { isSmallScreen, isMobilePlayBar, isDesktop } = useMobile();

// 触摸滑动切换歌曲
const { direction } = useSwipe(playerRef, {
  threshold: 50,
  onSwipeEnd: () => {
    if (direction.value === "left") {
      // 左滑
      player.nextOrPrev("next");
    } else if (direction.value === "right") {
      // 右滑
      player.nextOrPrev("prev");
    }
  },
});

// 歌曲更多操作
const songMoreOptions = computed<DropdownOption[]>(() => {
  // 当前状态
  const song = musicStore.playSong;
  const isHasMv = !!song?.mv_id;
  const isLocal = !!song?.path;
  return [
    {
      key: "search",
      label: t("menu.same_name_search"),
      props: {
        onClick: () => router.push({ name: "search", query: { keyword: song.name } }),
      },
      icon: renderIcon("Search"),
    },
    {
      key: "playlist-add",
      label: t("menu.add_to_playlist"),
      show: !isLocal,
      props: {
        onClick: () => openPlaylistAdd([song], isLocal),
      },
      icon: renderIcon("AddList"),
    },
    {
      key: "mv",
      label: t("menu.watch_mv"),
      show: isHasMv,
      props: {
        onClick: () =>
          router.push({
            name: "video",
            query: { id: musicStore.playSong.mv_id, platform: song.platform, type: "mv" },
          }),
      },
      icon: renderIcon("Video", { size: 18 }),
    },
    {
      key: "detail",
      label: t("common.view_detail"),
      show:
        !isLocal &&
        !!song?.id &&
        platformStore.isFeatureSupport(song.platform, FeatureSupportFlag.GetSongDetail),
      props: {
        onClick: () =>
          router.push({ name: "song", query: { id: song.id, platform: song.platform } }),
      },
      icon: renderIcon("Eye", { size: 18 }),
    },
    {
      key: "download",
      label: t("common.download_song"),
      show: !isLocal,
      props: { onClick: () => openDownloadSong(musicStore.playSong) },
      icon: renderIcon("Download"),
    },
    {
      key: "comment",
      label: t("menu.view_comment"),
      show:
        !isLocal &&
        !isSmallScreen.value &&
        platformStore.isFeatureSupport(song.platform, FeatureSupportFlag.GetCommentList),
      props: {
        onClick: () => {
          statusStore.$patch({
            showFullPlayer: true,
            showPlayerComment: true,
            pureLyricMode: false,
          });
        },
      },
      icon: renderIcon("Message"),
    },
  ];
});

// 是否展示歌词
const isShowLyrics = computed(() => {
  const isHasLrc = musicStore.isHasLrc;
  return (
    isHasLrc &&
    !statusStore.lyricLoading &&
    settingStore.barLyricShow &&
    statusStore.playStatus &&
    statusStore.lyricIndex !== -1
  );
});

// 当前实时歌词
const instantLyrics = computed(() => {
  const isYrc = musicStore.songLyric.yrcData?.length && settingStore.showYrc;
  const content = isYrc
    ? musicStore.songLyric.yrcData[statusStore.lyricIndex]
    : musicStore.songLyric.lrcData[statusStore.lyricIndex];
  const contentStr = content?.words?.map((v) => v.word).join("") || "";
  return content?.translatedLyric && settingStore.showTran
    ? `${contentStr}（ ${content?.translatedLyric} ）`
    : contentStr || "";
});

const radioModeTip = computed(() => musicStore.radio.name || t("common.radios"));

const jumpRadioList = () => {
  router.push({
    name: "radios",
    query: {
      platform: musicStore.radio.platform || musicStore.playSong.platform,
      radio_id: musicStore.radio.id,
    },
  });
};
</script>

<style lang="scss" scoped>
.main-player {
  position: fixed;
  left: 0;
  bottom: -90px;
  height: 80px;
  padding: 0 15px;
  width: 100%;
  background-color: var(--surface-container-hex);
  // background-color: rgba(var(--surface-container), 0.28);
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  z-index: 10;
  transition: bottom 0.3s;
  &.show {
    bottom: 0;
  }
  .player-slider {
    position: absolute;
    width: 100%;
    height: 16px;
    top: -8px;
    left: 0;
    margin: 0;
    --n-rail-height: 3px;
    --n-handle-size: 14px;
  }
  .play-data {
    display: flex;
    flex-direction: row;
    max-width: 640px;
    overflow: hidden;
    .cover {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 55px;
      height: 55px;
      min-width: 55px;
      border-radius: 8px;
      overflow: hidden;
      margin-right: 12px;
      transition: opacity 0.2s;
      cursor: pointer;
      :deep(img) {
        width: 55px;
        height: 55px;
        opacity: 0;
        transition:
          transform 0.3s,
          opacity 0.3s,
          filter 0.3s;
      }
      .n-icon {
        position: absolute;
        color: #eee;
        opacity: 0;
        transform: scale(0.6);
        transition:
          opacity 0.3s,
          transform 0.3s;
      }
      &:hover {
        :deep(img) {
          transform: scale(1.2);
          filter: brightness(0.6) blur(2px);
        }
        .n-icon {
          opacity: 1;
          transform: scale(1);
        }
      }
      &:active {
        .n-icon {
          transform: scale(1.2);
        }
      }
    }
    .info {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 0;
      .data {
        display: flex;
        align-items: center;
        margin-top: 2px;
        .name {
          font-weight: bold;
          font-size: 16px;
          flex: 0 1 auto;
          width: auto;
          min-width: 0;
          transition: color 0.3s;
        }
        .n-tag {
          margin-left: 4px;
          flex-shrink: 0;
        }
        .radio-mode {
          margin-left: 4px;
          cursor: pointer;
          flex-shrink: 0;
          color: var(--primary-hex);
          transition:
            background-color 0.3s,
            transform 0.3s;
          &:hover {
            transform: translateY(-1px);
          }
        }
        .like {
          color: var(--primary-hex);
          margin-left: 8px;
          transition: transform 0.3s;
          cursor: pointer;
          flex-shrink: 0;
          &:hover {
            transform: scale(1.15);
          }
          &:active {
            transform: scale(1);
          }
        }
        .more {
          margin-left: 4px;
          cursor: pointer;
          flex-shrink: 0;
        }
      }
      .artists {
        margin-top: 2px;
        display: -webkit-box;
        line-clamp: 1;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 1;
        overflow: hidden;
        word-break: break-all;
        .ar-item {
          display: inline;
          transition: color 0.3s;
          cursor: pointer;
          &::after {
            content: "/";
            margin: 0 6px;
            opacity: 0.6;
            transition: none;
          }
          &:last-child {
            &::after {
              display: none;
            }
          }
          &:hover {
            color: var(--primary-hex);
            &::after {
              color: var(--n-close-icon-color);
            }
          }
        }
      }
      .lyric {
        margin-top: 2px;
      }
    }
  }
  .play-control {
    display: flex;
    flex-direction: row;
    justify-content: center;
    align-items: center;
    .play-pause {
      --n-width: 44px;
      --n-height: 44px;
      margin: 0 12px;
      transition:
        background-color 0.3s,
        transform 0.3s;
      .n-icon {
        transition: opacity 0.1s ease-in-out;
      }
      &:hover {
        transform: scale(1.1);
      }
      &:active {
        transform: scale(1);
      }
    }
    .play-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 38px;
      height: 38px;
      border-radius: 50%;
      will-change: transform;
      transition:
        background-color 0.3s,
        transform 0.3s;
      cursor: pointer;
      .n-icon {
        color: var(--primary-hex);
      }
      &:hover {
        transform: scale(1.1);
        background-color: rgba(var(--primary), 0.16);
      }
      &:active {
        transform: scale(1);
      }
    }
  }
  .play-menu {
    margin-left: auto;
    max-width: 640px;
    flex-wrap: nowrap !important;
    .time-container {
      margin-right: 8px;
      .n-tag {
        justify-content: center;
        font-size: 12px;
      }
    }
    .time {
      display: flex;
      align-items: center;
      font-size: 12px;
      margin-right: 8px;
      .n-text {
        color: var(--primary-hex);
        opacity: 0.8;
        &:nth-of-type(1) {
          &::after {
            content: "/";
            margin: 0 4px;
          }
        }
      }
    }
  }
  &.compact {
    .play-menu {
      .time-container {
        display: none !important;
      }
    }
  }
  &.mobile-layout {
    grid-template-columns: 1fr auto auto;
    .play-control {
      margin: 0 0 0 12px;
      .play-icon {
        display: none;
      }
    }
  }
}
</style>
