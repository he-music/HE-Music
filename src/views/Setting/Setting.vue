<template>
  <div class="setting">
    <n-tabs v-model:value="activeKey" class="tabs" type="card" animated default-value="general">
      <n-tab-pane
        v-for="key in categories"
        :key="key"
        :name="key"
        :tab="t(settingCategories[key].label)"
        display-directive="show:lazy"
      >
        <AboutSetting v-if="key === 'about'" />
        <UniversalSetting v-else :groups="configs[key].value.groups" />
      </n-tab-pane>
    </n-tabs>
  </div>
</template>

<script setup lang="ts">
import type { SettingType } from "@/types/main";
import type { SettingConfig } from "@/types/settings";
import { useI18n } from "vue-i18n";
import { computed, type ComputedRef } from "vue";
import { useScopedSettingConfig, useSettingActivation } from "@/composables/useSettingLifecycle";
import { platform } from "@/platform";
import { getSettingCategories, settingCategories } from "@/components/Setting/config/categories";
import { usePlaySettings } from "@/components/Setting/config/play";
import { useGeneralSettings } from "@/components/Setting/config/general";
import { useGeneralSettingsActions } from "@/components/Setting/config/generalActions";
import { useAppearanceSettings } from "@/components/Setting/config/appearance";
import { useLyricSettings } from "@/components/Setting/config/lyric";
import { useKeyboardSettings } from "@/components/Setting/config/keyboard";
import { useLocalSettings } from "@/components/Setting/config/local";
import { useNetworkSettings } from "@/components/Setting/config/network";

const { t } = useI18n();
const router = useRouter();

// 菜单数据
const categories = getSettingCategories("page", platform);
const activeKey = computed<SettingType>({
  get: () => {
    const type = router.currentRoute.value.query.type;
    const category = type === "shortcut" ? "keyboard" : type;
    return categories.find((key) => key === category) ?? "general";
  },
  set: (value) => tabChange(value),
});

const generalActions = useGeneralSettingsActions();
const playConfig = useScopedSettingConfig(() => usePlaySettings());
const generalConfig = useScopedSettingConfig(() => useGeneralSettings(generalActions));
const appearanceConfig = useScopedSettingConfig(() => useAppearanceSettings());
const lyricConfig = useScopedSettingConfig(() => useLyricSettings());
const keyboardConfig = useScopedSettingConfig(() => useKeyboardSettings());
const localConfig = useScopedSettingConfig(() => useLocalSettings());
const networkConfig = useScopedSettingConfig(() => useNetworkSettings());
const configs: Readonly<Record<Exclude<SettingType, "about">, ComputedRef<SettingConfig>>> = {
  general: generalConfig,
  appearance: appearanceConfig,
  play: playConfig,
  lyrics: lyricConfig,
  keyboard: keyboardConfig,
  local: localConfig,
  network: networkConfig,
};
useSettingActivation(
  computed(() => (activeKey.value === "about" ? undefined : configs[activeKey.value].value)),
);

const tabChange = (key: SettingType) => {
  router.push({
    path: "/setting",
    query: {
      type: key,
    },
  });
};
</script>

<style lang="scss" scoped>
.setting {
  display: flex;
  width: 100%;
  min-height: 0;
  max-height: calc(var(--layout-height) * 1px);

  .tabs > :deep(.n-tabs-nav) {
    flex: none;
  }

  .tabs > :deep(.n-tabs-pane-wrapper) {
    flex: 1;
    min-height: 0;
    padding: 0;

    > .n-tab-pane {
      height: 100%;
      overflow: auto;
    }

    .setting-type {
      transition: opacity 0.2s ease-in-out;
    }
    .set-content {
      flex: 1;
      padding: 0 40px;
      background-color: var(--background-hex);
      // background-color: rgba(var(--surface-container), 0.28);
    }
    .set-list {
      margin-bottom: 30px;
      &:last-child {
        margin-bottom: 0;
      }
    }
    .n-collapse-transition {
      margin-bottom: 12px;
      &:last-child {
        margin-bottom: 0;
      }
    }
    .set-item {
      width: 100%;
      border-radius: 8px;
      margin-bottom: 12px;
      transition: margin 0.3s;
      &:last-child {
        margin-bottom: 0;
      }
      .n-card-content {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        padding: 16px;
      }
      .label {
        display: flex;
        flex-direction: column;
        padding-right: 20px;
        .name {
          font-size: 16px;
        }
      }
      .n-flex {
        flex-flow: nowrap !important;
      }
      .set {
        justify-content: flex-end;
        width: 200px;
        &.n-switch {
          width: max-content;
        }
      }
    }
  }
}
</style>
