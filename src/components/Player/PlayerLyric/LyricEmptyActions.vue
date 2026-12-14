<template>
  <div
    v-if="!status.lyricLoading && (canSearch || hasManual || showFallback)"
    class="lyric-empty-actions"
  >
    <button
      v-if="canSearch"
      type="button"
      class="search-action"
      aria-haspopup="dialog"
      :disabled="restoring"
      @click="search"
    >
      <SvgIcon name="Search" :size="18" />
      {{ t("lyricSearch.title") }}
    </button>
    <button v-if="hasManual" type="button" :disabled="restoring" @click="restore">
      {{ t("lyricSearch.restore") }}
    </button>
    <span v-if="showFallback && !canSearch && !hasManual" class="empty-label">
      {{ t("lyricSearch.empty") }}
    </span>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useStatusStore } from "@/stores";
import { useManualLyricActions } from "@/composables/useManualLyricActions";

defineProps<{ showFallback?: boolean }>();

const status = useStatusStore();
const { t } = useI18n();
const { canSearch, hasManual, restoring, search, restore } = useManualLyricActions();
</script>

<style scoped lang="scss">
.lyric-empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px 12px;
  color: rgb(var(--main-cover-color));

  .empty-label {
    opacity: 0.65;
  }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 44px;
    padding: 0 10px;
    border: 0;
    border-radius: 6px;
    background: rgba(var(--main-cover-color), 0.08);
    color: inherit;
    font: inherit;
    cursor: pointer;
    @media (hover: hover) and (pointer: fine) {
      &:enabled:hover {
        background: rgba(var(--main-cover-color), 0.16);
      }
    }
    &:enabled:active {
      background: rgba(var(--main-cover-color), 0.24);
    }
    &:disabled {
      opacity: 0.6;
      cursor: default;
    }
    &:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 2px;
    }
  }
  .search-action {
    padding: 0 16px;
    border: 1px solid rgba(var(--main-cover-color), 0.28);
    border-radius: 8px;
    background: rgba(var(--main-cover-color), 0.2);
    font-weight: 600;
    @media (hover: hover) and (pointer: fine) {
      &:enabled:hover {
        background: rgba(var(--main-cover-color), 0.28);
      }
    }
    &:enabled:active {
      background: rgba(var(--main-cover-color), 0.36);
    }
  }
}
</style>
