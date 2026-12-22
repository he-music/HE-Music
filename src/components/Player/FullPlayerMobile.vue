<template>
  <div class="full-player-mobile" ref="mobileStart">
    <!-- 顶部功能栏 -->
    <div class="top-bar">
      <!-- 页面指示器 -->
      <div class="pagination">
        <button
          v-for="i in totalPage"
          :key="i"
          type="button"
          :class="['dot', { active: pageIndex === i - 1 }]"
          :aria-label="t(i === 1 ? 'common.player' : 'common.lyrics')"
          :aria-pressed="pageIndex === i - 1"
          @click="pageIndex = i - 1"
        />
      </div>
      <!-- 收起按钮 -->
      <div class="btn" @click.stop="statusStore.showFullPlayer = false">
        <SvgIcon name="Down" :size="26" />
      </div>
    </div>

    <!-- 主内容 -->
    <div
      :class="['mobile-content', { swiping: isPaging }]"
      :style="{ transform: contentTransform }"
      @click.stop
    >
      <!-- 歌曲信息页 -->
      <div class="page info-page" :inert="pageIndex !== 0">
        <!-- 封面 -->
        <div class="cover-section">
          <PlayerCover :no-lyric="true" />
        </div>

        <!-- 歌曲信息区域 -->
        <div class="info-group">
          <!-- 歌曲信息与操作 -->
          <div class="song-info-bar">
            <div class="info-section">
              <PlayerData hide-playback-meta class="mobile-data" />
            </div>
            <div class="info-actions">
              <!-- 喜欢 -->
              <div
                class="action-btn"
                @click="toLikeSong(musicStore.playSong, !dataStore.isLikeSong(musicStore.playSong))"
              >
                <SvgIcon
                  :name="dataStore.isLikeSong(musicStore.playSong) ? 'Favorite' : 'FavoriteBorder'"
                  :size="26"
                  :class="{ liked: dataStore.isLikeSong(musicStore.playSong) }"
                />
              </div>
              <!-- 添加到歌单 -->
              <div
                class="action-btn"
                @click.stop="mobilePlayerSongMenuRef?.open(musicStore.playSong)"
              >
                <SvgIcon name="More" :size="26" />
              </div>
            </div>
            <PlayerPlaybackMeta class="song-playback-meta" />
          </div>
          <MobilePlayerSongMenu
            ref="mobilePlayerSongMenuRef"
            @click-quality="mobileSongQualityMenuRef?.open(musicStore.playSong)"
          />
          <MobileSongQualityMenu ref="mobileSongQualityMenuRef" />
          <!-- 进度条 -->
          <FullPlayerProgress class="progress-section">
            <template #before><PlayerTime class="time" /></template>
            <PlayerSlider class="player" :show-tooltip="false" />
            <template #after><PlayerTime class="time" duration /></template>
          </FullPlayerProgress>

          <!-- 主控制按钮 -->
          <div class="control-section">
            <!-- 循环模式 -->
            <div
              class="mode-btn"
              v-if="!statusStore.radioMode"
              @click.stop="player.togglePlayMode(false)"
            >
              <SvgIcon :size="24" :name="statusStore.playModeIcon" />
            </div>

            <!-- 上一曲 -->
            <div class="ctrl-btn" @click.stop="player.nextOrPrev('prev')">
              <SvgIcon name="SkipPrev" :size="36" />
            </div>

            <!-- 播放/暂停 -->
            <MobilePlayButton />

            <!-- 下一曲 -->
            <div class="ctrl-btn" @click.stop="player.nextOrPrev('next')">
              <SvgIcon name="SkipNext" :size="36" />
            </div>

            <!-- 播放模式 -->
            <div
              v-if="!statusStore.radioMode"
              class="mode-btn"
              @click.stop="statusStore.playListShow = !statusStore.playListShow"
            >
              <SvgIcon :size="24" name="PlayList" />
            </div>
          </div>
        </div>
      </div>

      <!-- 歌词页 -->
      <div class="page lyric-page" :inert="pageIndex !== 1">
        <div class="lyric-header">
          <s-image :src="musicStore.getSongCover(-1)" class="lyric-cover" />
          <div class="lyric-info">
            <div class="name text-hidden">{{ musicStore.playSong.name }}</div>
            <div class="artist text-hidden">{{ artistName }}</div>
          </div>
          <!-- 喜欢按钮 -->
          <div
            class="action-btn"
            @click.stop="
              toLikeSong(musicStore.playSong, !dataStore.isLikeSong(musicStore.playSong))
            "
          >
            <SvgIcon
              :name="dataStore.isLikeSong(musicStore.playSong) ? 'Favorite' : 'FavoriteBorder'"
              :size="24"
              :class="{ liked: dataStore.isLikeSong(musicStore.playSong) }"
            />
          </div>
        </div>
        <div class="lyric-main">
          <PlayerLyric />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useSwipe } from "@vueuse/core";
import { useI18n } from "vue-i18n";
import { useMusicStore, useStatusStore, useDataStore } from "@/stores";
import { toLikeSong } from "@/utils/auth";
import { usePlayer } from "@/core/playback/player";
import PlayerTime from "./PlayerComponents/PlayerTime.vue";
import FullPlayerProgress from "./PlayerComponents/FullPlayerProgress.vue";
import MobilePlayButton from "./PlayerComponents/MobilePlayButton.vue";
import MobilePlayerSongMenu from "@/components/Menu/MobilePlayerSongMenu.vue";
import MobileSongQualityMenu from "@/components/Menu/MobileSongQualityMenu.vue";

const musicStore = useMusicStore();
const statusStore = useStatusStore();
const dataStore = useDataStore();
const player = usePlayer();
const { t } = useI18n();

const mobilePlayerSongMenuRef = ref<InstanceType<typeof MobilePlayerSongMenu> | null>(null);
const mobileSongQualityMenuRef = ref<InstanceType<typeof MobileSongQualityMenu> | null>(null);

const mobileStart = ref<HTMLElement | null>(null);
const pageIndex = ref(0);
const totalPage = 2;

const artistName = computed(() => {
  const artists = musicStore.playSong.artists;
  if (Array.isArray(artists)) {
    return artists.map((ar) => ar.name).join(" / ");
  }
  return (artists as string) || "未知艺术家";
});

const swipingProgress = ref(false);
const { direction, isSwiping, lengthX } = useSwipe(mobileStart, {
  threshold: 10,
  onSwipeStart: ({ target }) => {
    swipingProgress.value =
      target instanceof Element && !!target.closest("[data-song-map-progress]");
  },
  onSwipeEnd: () => {
    if (swipingProgress.value) return;
    // 超过阈值则切换页面
    if (direction.value === "left" && lengthX.value > 100) {
      pageIndex.value = pageIndex.value === totalPage - 1 ? pageIndex.value : pageIndex.value + 1;
    } else if (direction.value === "right" && lengthX.value < -100) {
      pageIndex.value = pageIndex.value === 0 ? pageIndex.value : pageIndex.value - 1;
    }
  },
});

const isPaging = computed(
  () =>
    !swipingProgress.value &&
    isSwiping.value &&
    (direction.value === "left" || direction.value === "right"),
);

// 计算实时的变换位置
const contentTransform = computed(() => {
  const baseOffset = pageIndex.value * 50; // 百分比
  if (!isPaging.value) {
    return `translateX(-${baseOffset}%)`;
  }
  let pixelOffset = lengthX.value;
  // 限制滑动范围
  if (pageIndex.value === 0 && pixelOffset < 0) {
    pixelOffset = pixelOffset * 0.3;
  }
  if (pageIndex.value === 1 && pixelOffset > 0) {
    pixelOffset = pixelOffset * 0.3;
  }
  return `translateX(calc(-${baseOffset}% - ${pixelOffset}px))`;
});
</script>

<style lang="scss" scoped>
.full-player-mobile {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  touch-action: pan-y;
  .top-bar {
    position: absolute;
    width: 100%;
    height: 60px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding: 0 24px;
    z-index: 10;
    .btn {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color 0.2s;
      flex-shrink: 0;
      &:active {
        background-color: rgba(255, 255, 255, 0.1);
      }
      .n-icon {
        color: rgb(var(--main-cover-color));
        opacity: 0.8;
      }
    }
  }
  .mobile-content {
    flex: 1;
    display: flex;
    width: 200%;
    height: 100%;
    transition: transform 0.3s cubic-bezier(0.25, 1, 0.5, 1);
    &.swiping {
      transition: none;
    }
    .page {
      width: 50%;
      height: 100%;
      flex-shrink: 0;
      position: relative;
    }
    .info-page {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 0 24px 40px 24px;
      //overflow-y: auto;
      .cover-section {
        flex: 1;
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        margin-top: 60px;
        margin-bottom: 20px;
        :deep(.player-cover) {
          width: min(100%, 45vh);
          // height: min(85vw, 45vh);
          &.record {
            width: 40vh;
            .cover-img {
              width: 40vh;
              height: 40vh;
              min-width: 40vh;
            }
            .pointer {
              width: 10vh;
              top: -9.5vh;
            }
            @media (max-width: 512px) {
              width: 36vh;
              .cover-img {
                width: 36vh;
                height: 36vh;
                min-width: 36vh;
              }
            }
          }
        }
      }
      .info-group {
        width: 100%;
        display: flex;
        flex-direction: column;
        &:has(> [data-song-map-progress]) {
          // 把歌曲信息和控制行之间原有的留白让给地形。
          .song-info-bar {
            margin-bottom: 14px;
          }
          .progress-section {
            margin-bottom: 16px;
          }
        }
        .song-info-bar {
          width: 100%;
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          column-gap: 16px;
          margin-bottom: 24px;
          .info-section {
            :deep(.mobile-data) {
              width: 100%;
              max-width: 100%;
              .name {
                margin-left: 0;
              }
            }
          }
          .song-playback-meta {
            grid-column: 1 / -1;
          }
          .info-actions {
            display: flex;
            padding-top: 24px;
            gap: 16px;
            flex-shrink: 0;
            .action-btn {
              display: flex;
              align-items: center;
              justify-content: center;
              width: 40px;
              height: 40px;
              border-radius: 50%;
              cursor: pointer;
              transition: background-color 0.2s;
              &:active {
                background-color: rgba(255, 255, 255, 0.1);
              }
              .n-icon {
                color: rgb(var(--main-cover-color));
                opacity: 0.6;
                transition:
                  opacity 0.2s,
                  transform 0.2s;
                &.liked {
                  fill: rgb(var(--main-cover-color));
                  opacity: 1;
                }
              }
            }
          }
        }
        .progress-section {
          display: flex;
          align-items: center;
          margin: 0 4px 30px;
          .time {
            font-size: 12px;
            opacity: 0.6;
            color: rgb(var(--main-cover-color));
          }
          --song-map-rail-margin: 0 12px;
        }
        .control-section {
          width: 100%;
          max-width: 400px;
          margin: 0 auto 30px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 10px;
          .placeholder {
            width: 24px;
          }
          .mode-btn {
            opacity: 0.8;
            cursor: pointer;
            width: 40px;
            height: 40px;
            display: flex;
            align-items: center;
            justify-content: center;
            .n-icon {
              color: rgb(var(--main-cover-color));
            }
          }
          .ctrl-btn {
            cursor: pointer;
            width: 50px;
            height: 50px;
            display: flex;
            align-items: center;
            justify-content: center;
            .n-icon {
              color: rgb(var(--main-cover-color));
            }
          }
        }
      }
    }
    .lyric-page {
      padding: 0 24px;
      padding-top: 60px;
      display: flex;
      flex-direction: column;
      .lyric-header {
        display: flex;
        align-items: center;
        gap: 16px;
        margin-bottom: 20px;
        flex-shrink: 0;
        padding: 10px 20px 0;
        .lyric-cover {
          width: 50px;
          height: 50px;
          flex-shrink: 0;
          :deep(img) {
            border-radius: 6px;
            width: 100%;
            height: 100%;
          }
          border-radius: 6px;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
        }
        .lyric-info {
          flex: 1;
          min-width: 0;
          display: flex;
          flex-direction: column;
          justify-content: center;
          .name {
            font-size: 18px;
            font-weight: bold;
            margin-bottom: 2px;
          }
          .artist {
            font-size: 13px;
            opacity: 0.6;
          }
        }
        .action-btn {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          border-radius: 50%;
          cursor: pointer;
          transition: background-color 0.2s;
          margin-left: 4px;
          &:active {
            background-color: rgba(255, 255, 255, 0.1);
          }
          .n-icon {
            color: rgb(var(--main-cover-color));
            opacity: 0.6;
            transition: all 0.2s;
            &.liked {
              fill: rgb(var(--main-cover-color));
              opacity: 1;
            }
          }
        }
      }
      .lyric-main {
        flex: 1;
        min-height: 0;
        position: relative;
      }
    }
  }
  .pagination {
    position: absolute;
    bottom: 5px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    .dot {
      display: grid;
      place-items: center;
      width: 32px;
      height: 44px;
      padding: 0;
      border: 0;
      border-radius: 8px;
      background: transparent;
      cursor: pointer;
      &::after {
        content: "";
        width: 6px;
        height: 6px;
        border-radius: 4px;
        background-color: rgba(255, 255, 255, 0.2);
        transition: width 0.3s;
      }
      &.active::after {
        background-color: rgb(var(--main-cover-color));
        width: 16px;
        opacity: 0.8;
      }
    }
  }
}
</style>
