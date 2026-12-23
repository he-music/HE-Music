<template>
  <Teleport to="body">
    <Transition :name="settingStore.playerExpandAnimation" mode="out-in">
      <div
        v-if="statusStore.showFullPlayer"
        :style="{
          cursor: statusStore.playerMetaShow || isShowComment ? 'auto' : 'none',
        }"
        :class="[
          'full-player',
          {
            'show-comment': isShowComment,
            'desktop-player': platform.kind === 'mygo',
            'with-song-map': !isMobilePlayer && settingStore.songMapEnabled,
          },
        ]"
        @mouseleave="playerLeave"
      >
        <!-- 背景 -->
        <PlayerBackground />
        <!-- 移动端 -->
        <FullPlayerMobile v-if="isMobilePlayer" />
        <!-- 桌面端 -->
        <template v-else>
          <!-- 独立歌词 -->
          <Transition name="fade" mode="out-in">
            <div
              v-if="isShowComment && !statusStore.pureLyricMode"
              :key="instantLyrics.content"
              class="lrc-instant"
            >
              <span class="lrc">{{ instantLyrics.content }}</span>
              <span v-if="instantLyrics.tran" class="lrc-tran">{{ instantLyrics.tran }}</span>
            </div>
          </Transition>
          <!-- 菜单 -->
          <PlayerMenu @mouseenter.stop="stopHide" @mouseleave.stop="playerMove" />
          <!-- 全屏封面 -->
          <PlayerCover v-if="settingStore.playerType === 'fullscreen' && !pureLyricMode" />
          <!-- 主内容 -->
          <Transition name="zoom" mode="out-in">
            <div
              :key="playerContentKey"
              :class="[
                'player-content',
                {
                  pure: pureLyricMode,
                  'pv-pure': fullBleedPV,
                },
              ]"
              @mousemove="playerMove"
            >
              <Transition name="zoom">
                <div
                  v-if="!pureLyricMode && settingStore.playerType !== 'fullscreen'"
                  :key="musicStore.playSong.id"
                  :class="['content-left', { 'cover-paused': !statusStore.playStatus }]"
                  :style="{
                    width: `50%`,
                    minWidth: `50%`,
                  }"
                >
                  <!-- 封面 -->
                  <PlayerCover />
                  <!-- 数据 -->
                  <PlayerData :center="playerDataCenter" />
                </div>
              </Transition>
              <!-- 歌词 -->
              <div
                class="content-right"
                :style="{
                  width: `50%`,
                  minWidth: `50%`,
                }"
              >
                <!-- 数据 -->
                <PlayerData
                  v-if="
                    pureLyricMode
                      ? settingStore.showPureLyricSongInfo
                      : settingStore.playerType === 'fullscreen'
                  "
                  :center="pureLyricMode"
                  light
                />
                <!-- 歌词 -->
                <PlayerLyric />
              </div>
            </div>
          </Transition>
          <!-- 评论 -->
          <Transition name="zoom" mode="out-in">
            <PlayerComment v-show="isShowComment && !statusStore.pureLyricMode" />
          </Transition>
          <!-- 控制中心 -->
          <PlayerControl @mouseenter.stop="stopHide" @mouseleave.stop="playerMove" />
          <!-- 音乐频谱 -->
          <PlayerSpectrum
            v-if="settingStore.showSpectrums && playbackCapabilities.supportsSpectrum"
            :native-bands="activePlaybackEngine === PLAYBACK_ENGINE_ID.MPV"
            :color="statusStore.mainColor ? `rgb(${statusStore.mainColor})` : 'rgb(239 239 239)'"
            :show="!statusStore.playerMetaShow"
            :height="60"
          />
        </template>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useMobile } from "@/composables/useMobile";
import { platform } from "@/platform";
import { useStatusStore, useMusicStore, useSettingStore, usePlatformStore } from "@/stores";
import { FeatureSupportFlag } from "@/api/platform";
import { playbackCapabilities } from "@/core/playback/audioManager";
import { activePlaybackEngine } from "@/core/audio-player/playbackCapabilities";
import { PLAYBACK_ENGINE_ID } from "@/core/audio-player/IPlaybackEngine";
import { isPVLyricRenderer } from "@/utils/lyric/renderer";
import { useOverlayBack } from "@/composables/useOverlayBack";

const musicStore = useMusicStore();
const statusStore = useStatusStore();
const settingStore = useSettingStore();
const platformStore = usePlatformStore();

const { isMobilePlayer } = useMobile();
useOverlayBack(
  () => statusStore.showFullPlayer,
  () => {
    statusStore.showFullPlayer = false;
  },
);

/** 封面主颜色 */
const mainCoverColor = useCssVar("--main-cover-color", document.documentElement);

// 是否显示评论
const isShowComment = computed<boolean>(
  () =>
    !musicStore.playSong.path &&
    statusStore.showPlayerComment &&
    platformStore.isFeatureSupport(musicStore.playSong.platform, FeatureSupportFlag.GetCommentList),
);

/** 是否处于纯歌词模式 */
const { pureLyricMode } = storeToRefs(statusStore);
const fullBleedPV = computed(
  () => pureLyricMode.value && isPVLyricRenderer(settingStore.lyricRenderer),
);

// 仅在切歌时重置主内容，布局切换复用现有歌词实例。
const playerContentKey = computed(
  () => `${musicStore.playSong.id}-${musicStore.playSong.platform}`,
);

// 数据是否居中
const playerDataCenter = computed<boolean>(() => settingStore.playerType === "record");

// 当前实时歌词
const instantLyrics = computed(() => {
  const isYrc = musicStore.songLyric.yrcData?.length && settingStore.showYrc;
  const content = isYrc
    ? musicStore.songLyric.yrcData[statusStore.lyricIndex]
    : musicStore.songLyric.lrcData[statusStore.lyricIndex];
  const contentStr = content?.words?.map((v) => v.word).join("") || "";
  return { content: contentStr, tran: settingStore.showTran && content?.translatedLyric };
});

// 隐藏播放元素
const { start: startShow, stop: stopShow } = useTimeoutFn(() => {
  if (settingStore.autoHidePlayerMeta) {
    statusStore.playerMetaShow = false;
  }
}, 3000);

// 鼠标移动
const playerMove = useThrottleFn(
  () => {
    statusStore.playerMetaShow = true;
    if (settingStore.autoHidePlayerMeta) {
      stopShow();
      startShow();
    }
  },
  300,
  false,
);

// 停用隐藏
const stopHide = () => {
  if (settingStore.autoHidePlayerMeta) {
    stopShow();
  }
  statusStore.playerMetaShow = true;
};

// 鼠标离开
const playerLeave = () => {
  if (settingStore.autoHidePlayerMeta) {
    statusStore.playerMetaShow = false;
    stopShow();
  }
};

// 封面主色变化
watch(
  () => statusStore.playerMainColor,
  (newVal) => {
    mainCoverColor.value = `${newVal.r}, ${newVal.g}, ${newVal.b}`;
  },
);

onMounted(() => {
  mainCoverColor.value = `${statusStore.playerMainColor.r}, ${statusStore.playerMainColor.g}, ${statusStore.playerMainColor.b}`;
});

onBeforeUnmount(() => {
  stopShow();
});
</script>

<style lang="scss" scoped>
.full-player {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: rgb(var(--main-cover-color));
  background-color: #00000060;
  backdrop-filter: blur(80px);
  overflow: hidden;
  z-index: 1000;
  --song-map-height: clamp(32px, 5.5dvh, 40px);
  &.with-song-map {
    --song-map-control-bottom: 16px;
    --song-map-control-height: 44px;
    --song-map-control-gap: 10px;
    --song-map-line-height: 20px;
    --song-map-rail-bottom: calc(
      var(--song-map-control-bottom) + var(--song-map-control-height) + var(--song-map-control-gap)
    );
    --song-map-lyric-gap: 8px;
    --song-map-lyric-clearance: calc(var(--song-map-height) + var(--song-map-lyric-gap) - 4px);
    .player-content:not(.pv-pure) {
      // 保持上边缘不动，歌词区延伸至收起的轨道上边缘。
      top: 80px;
      height: calc(100% - 80px - var(--song-map-rail-bottom) - 4px);
    }
    .player-content.pv-pure {
      --song-map-lyric-clearance: calc(
        var(--song-map-height) + var(--song-map-lyric-gap) + var(--song-map-rail-bottom)
      );
    }
  }
  &.with-song-map .content-right {
    > :deep(.player-lyric) {
      // 预留空间只由设置决定，控制栏自动显隐不改变歌词视口。
      margin-bottom: var(--song-map-lyric-clearance);
      overflow: clip;
    }
    :deep(.player-lyric > .lyric-body) {
      // 只缩小可见视口，保留歌词引擎使用的内部坐标系。
      height: calc(100% + var(--song-map-lyric-clearance));
    }
    :deep(.player-lyric > .lyric-menu) {
      // 工具栏仍以未收缩的歌词区域为基准。
      top: calc(50% + var(--song-map-lyric-clearance) / 2);
    }
  }
  &.desktop-player {
    // 从可用高度中为长歌名、歌曲信息及上下控制区预留空间。
    --desktop-cover-size: min(50vh, calc(100vh - 360px));
    .player-content .content-left {
      :deep(.player-cover) {
        width: min(70%, var(--desktop-cover-size));
        flex-shrink: 0;
        &.record .cover-img {
          width: 100%;
          height: 100%;
          min-width: 0;
        }
      }
      :deep(.player-data.cover) {
        width: min(70%, var(--desktop-cover-size));
      }
      &.cover-paused :deep(.player-data.cover) {
        width: min(63%, calc(var(--desktop-cover-size) * 0.9));
      }
    }
  }
  .lrc-instant {
    position: absolute;
    top: 0;
    height: 80px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    pointer-events: none;
    .lrc {
      font-size: 18px;
    }
    .lrc-tran {
      font-size: 14px;
      opacity: 0.6;
    }
  }
  .player-content {
    position: absolute;
    display: flex;
    flex-direction: row;
    justify-content: center;
    align-items: center;
    width: 100%;
    height: calc(100vh - 160px);
    z-index: 0;
    transition:
      opacity 0.3s cubic-bezier(0.34, 1.56, 0.64, 1),
      transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
    .content-left {
      position: absolute;
      left: 0;
      flex: 1;
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      transition:
        width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1),
        opacity 0.5s cubic-bezier(0.34, 1.56, 0.64, 1),
        transform 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
      :deep(.player-data.cover) {
        width: min(70%, 50vh);
        max-width: none;
        padding: 0;
        transition: width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
        .name {
          margin-left: 0;
        }
        .play-meta {
          padding-inline: 0;
        }
      }
      &.cover-paused :deep(.player-data.cover) {
        width: min(63%, 45vh);
      }
    }
    .content-right {
      position: absolute;
      right: 0;
      flex: 1;
      height: 100%;
      display: flex;
      flex-direction: column;
      // 布局宽度立即切换，避免歌词在封面进入时仍占据整行。
      transition: opacity 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
      .player-data {
        margin-top: 0;
        margin-bottom: 26px;
      }
    }
    &.pure {
      .content-left {
        visibility: hidden;
      }
      .content-right {
        align-items: center;
        width: 100% !important;
        max-width: 100% !important;
      }
    }
    &.pv-pure {
      inset: 0;
      height: 100%;
      .content-right {
        inset: 0;
        .player-data {
          position: absolute;
          top: 80px;
          left: 50%;
          transform: translateX(-50%);
          width: 70%;
          margin: 0;
          z-index: 2;
          pointer-events: auto;
        }
      }
    }
  }
  &.show-comment {
    .player-content {
      &:not(.pure) {
        transform: scale(0.95);
        opacity: 0;
      }
    }
  }
}
</style>
