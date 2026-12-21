<template>
  <n-skeleton v-if="loading" class="cover" :class="{ compact }" />
  <div v-else class="cover" :class="{ compact }">
    <n-image
      :src="src"
      :preview-src="src"
      :fallback-src="fallbackSrc"
      :alt="alt"
      :object-fit="objectFit"
      :previewed-img-props="{ style: { borderRadius: '8px' } }"
      :render-toolbar="renderToolbar"
      show-toolbar-tooltip
      class="cover-img"
      @load="coverLoaded"
    >
      <template #placeholder>
        <div class="cover-loading">
          <img :src="fallbackSrc ?? '/images/album.jpg?asset'" class="loading-img" alt="" />
        </div>
      </template>
    </n-image>
    <n-image
      :src="src"
      :fallback-src="fallbackSrc"
      :object-fit="objectFit"
      class="cover-shadow"
      preview-disabled
    />
    <div class="cover-mask" />
    <div v-if="playCount !== undefined" class="play-count">
      <SvgIcon name="Play" />
      <span class="num">{{ n(playCount, "number") }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { ImageProps } from "naive-ui";
import { useI18n } from "vue-i18n";
import { coverLoaded } from "@/utils/helper";
import { renderToolbar } from "@/utils/meta";

defineProps<{
  src?: string;
  fallbackSrc?: string;
  alt?: string;
  objectFit?: ImageProps["objectFit"];
  playCount?: number;
  loading?: boolean;
  compact?: boolean;
}>();

const { n } = useI18n();
</script>

<style lang="scss" scoped>
.cover {
  position: relative;
  display: flex;
  width: auto;
  height: 100%;
  aspect-ratio: 1 / 1;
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
    aspect-ratio: 1 / 1;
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
  &.compact {
    margin-right: 12px;
    .cover-mask,
    .play-count {
      opacity: 0;
    }
  }
}
</style>
