<template>
  <div class="player-control" :class="{ 'with-song-map': settingStore.songMapEnabled }">
    <Transition
      name="fade"
      mode="out-in"
      @before-enter="showPlaybackProgress = true"
      @after-leave="showPlaybackProgress = false"
    >
      <div v-show="statusStore.playerMetaShow" class="control-content" @click.stop>
        <n-flex class="left" align="center">
          <!-- 收起 -->
          <div class="menu-icon" @click.stop="statusStore.showFullPlayer = false">
            <SvgIcon name="Down" />
          </div>
          <!-- 喜欢歌曲 -->
          <div
            class="menu-icon"
            @click="toLikeSong(musicStore.playSong, !dataStore.isLikeSong(musicStore.playSong))"
          >
            <SvgIcon
              :name="dataStore.isLikeSong(musicStore.playSong) ? 'Favorite' : 'FavoriteBorder'"
            />
          </div>
          <!-- 添加到歌单 -->
          <div
            class="menu-icon"
            v-if="!musicStore.playSong.path"
            @click.stop="openPlaylistAdd([musicStore.playSong], !!musicStore.playSong.path)"
          >
            <SvgIcon name="AddList" />
          </div>
          <!-- 下载 -->
          <div
            v-if="!musicStore.playSong.path"
            class="menu-icon"
            @click.stop="openDownloadSong(musicStore.playSong)"
          >
            <SvgIcon name="Download" />
          </div>
          <!-- 显示评论 -->
          <div
            v-if="
              !musicStore.playSong.path &&
              !statusStore.pureLyricMode &&
              platformStore.isFeatureSupport(
                musicStore.playSong.platform,
                FeatureSupportFlag.GetCommentList,
              )
            "
            class="menu-icon"
            @click.stop="statusStore.showPlayerComment = !statusStore.showPlayerComment"
          >
            <SvgIcon :depth="statusStore.showPlayerComment ? 1 : 3" name="Message" />
          </div>
        </n-flex>
        <div class="center">
          <div class="btn">
            <!-- 上一曲 -->
            <div
              v-if="!statusStore.radioMode"
              v-debounce="() => player.nextOrPrev('prev')"
              class="btn-icon"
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
            <div v-debounce="() => player.nextOrPrev('next')" class="btn-icon">
              <SvgIcon :size="26" name="SkipNext" />
            </div>
          </div>
          <!-- 进度条 -->
          <FullPlayerProgress v-if="showPlaybackProgress" class="slider">
            <template #before><PlayerTime /></template>
            <PlayerSlider class="player" :show-tooltip="false" />
            <template #after><PlayerTime duration /></template>
          </FullPlayerProgress>
        </div>
        <n-flex class="right" align="center" justify="end">
          <PlayerRightMenu player />
        </n-flex>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import {
  useDataStore,
  useMusicStore,
  usePlatformStore,
  useSettingStore,
  useStatusStore,
} from "@/stores";
import PlayerTime from "./PlayerComponents/PlayerTime.vue";
import FullPlayerProgress from "./PlayerComponents/FullPlayerProgress.vue";
import { openDownloadSong, openPlaylistAdd } from "@/utils/modal";
import { toLikeSong } from "@/utils/auth";
import { usePlayer } from "@/core/playback/player";
import { FeatureSupportFlag } from "@/api/platform";

const player = usePlayer();
const dataStore = useDataStore();
const musicStore = useMusicStore();
const statusStore = useStatusStore();
const platformStore = usePlatformStore();
const settingStore = useSettingStore();
// 保留进度组件直到控制栏淡出结束，不在隐藏时订阅播放进度。
const showPlaybackProgress = ref(statusStore.playerMetaShow);
</script>

<style lang="scss" scoped>
.player-control {
  position: absolute;
  bottom: 0;
  width: 100%;
  height: 80px;
  overflow: hidden;
  cursor: pointer;
  .control-content {
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    align-items: center;
  }
  .left,
  .right {
    opacity: 0;
    height: 100%;
    padding: 0 30px;
    transition: opacity 0.3s;
    :deep(.menu-icon) {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 8px;
      border-radius: 8px;
      transition:
        background-color 0.3s,
        transform 0.3s;
      cursor: pointer;
      .n-icon {
        font-size: 24px;
        color: rgb(var(--main-cover-color));
      }
      .current-quality {
        color: rgb(var(--main-cover-color));
      }
      &:hover {
        transform: scale(1.1);
        background-color: rgba(var(--main-cover-color), 0.14);
      }
      &:active {
        transform: scale(1);
      }
    }
    :deep(.n-badge-sup) {
      background-color: rgba(var(--main-cover-color), 0.14);
      .n-base-slot-machine {
        color: rgb(var(--main-cover-color));
      }
    }
  }
  .right {
    padding-inline: 12px;
    :deep(.desktop-lyrics-toggle) {
      color: rgb(var(--main-cover-color));
      &.active {
        background-color: rgba(var(--main-cover-color), 0.14);
      }
    }
    :deep(.right-menu) {
      column-gap: 4px !important;
      flex-wrap: nowrap !important;
    }
  }
  .center {
    height: 100%;
    max-height: 80px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    .btn {
      display: flex;
      flex-direction: row;
      align-items: center;
      .btn-icon {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        will-change: transform;
        transition:
          backdrop-filter 0.3s,
          background-color 0.3s,
          transform 0.3s;
        cursor: pointer;
        .n-icon {
          color: rgb(var(--main-cover-color));
        }
        &:hover {
          transform: scale(1.1);
          backdrop-filter: blur(10px);
          background-color: rgba(var(--main-cover-color), 0.14);
        }
        &:active {
          transform: scale(1);
        }
      }
      .play-pause {
        --n-width: 44px;
        --n-height: 44px;
        --n-color: rgba(var(--main-cover-color), 0.14);
        --n-color-hover: rgba(var(--main-cover-color), 0.2);
        --n-color-focus: rgba(var(--main-cover-color), 0.2);
        --n-color-pressed: rgba(var(--main-cover-color), 0.12);
        backdrop-filter: blur(10px);
        margin: 0 12px;
        transition:
          background-color 0.3s,
          transform 0.3s;
        .n-icon {
          color: rgb(var(--main-cover-color));
          transition: opacity 0.1s ease-in-out;
        }
        :deep(.n-base-loading) {
          color: rgb(var(--main-cover-color));
        }
        &:hover {
          transform: scale(1.1);
        }
        &:active {
          transform: scale(1);
        }
      }
    }
    .slider {
      display: flex;
      flex-direction: row;
      align-items: center;
      width: 100%;
      max-width: 480px;
      font-size: 12px;
      cursor: pointer;
      --song-map-rail-margin: 6px 8px;
      :deep(.n-slider) {
        --n-handle-size: 12px;
        --n-rail-height: 4px;
      }
      span {
        opacity: 0.6;
      }
    }
  }
  &:hover {
    .left,
    .right {
      opacity: 1;
    }
  }
  &.with-song-map {
    // 4px 轨道垂直居中，底边以上还有半行加 2px 的命中空间。
    height: calc(var(--song-map-rail-bottom) + var(--song-map-line-height) / 2 + 2px);
    overflow: visible;
    .control-content {
      position: absolute;
      bottom: var(--song-map-control-bottom);
      height: var(--song-map-control-height);
    }
    .center {
      position: relative;
    }
    .slider {
      position: absolute;
      bottom: calc(100% + var(--song-map-control-gap) - var(--song-map-line-height) / 2 + 2px);
      height: var(--song-map-line-height);
      :deep(.song-map-rail) {
        height: 4px;
      }
      :deep(.song-map-track) {
        position: absolute;
        inset: auto 0 0;
      }
    }
  }
}
</style>
