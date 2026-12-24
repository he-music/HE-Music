import { applicationStorage } from "@/platform/applicationStorage";
import { useDataStore, useSettingStore } from "@/stores";
import { SettingConfig } from "@/types/settings";
import { computed, defineAsyncComponent, reactive } from "vue";
import { t } from "@/i18n";
import { platform } from "@/platform";
import type { GeneralSettingsActions } from "./generalActions";

const ApplicationDataTransfer = defineAsyncComponent(
  () => import("@/components/Setting/ApplicationDataTransfer.vue"),
);

const RecommendationIdentityReset = defineAsyncComponent(
  () => import("@/components/Setting/RecommendationIdentityReset.vue"),
);

export const useGeneralSettings = (actions: GeneralSettingsActions): SettingConfig => {
  const dataStore = useDataStore();
  const settingStore = useSettingStore();
  const dataTransferState = reactive({ pending: false });

  // 重置设置
  const resetSetting = () => {
    if (platform.kind === "mygo") {
      if (actions.disabled.value) return;
      return actions.preferencesReset.request("settings");
    }
    window.$dialog.warning({
      title: t("common.warning"),
      content: t("message.reset_setting_confirm"),
      positiveText: t("common.ok"),
      negativeText: t("common.cancel"),
      onPositiveClick: () => {
        settingStore.$reset();
        window.$message.success(t("message.reset_setting_success"));
      },
    });
  };

  // 清除全部数据
  const clearAllData = () => {
    if (platform.kind === "mygo") {
      if (actions.disabled.value) return;
      return actions.preferencesReset.request("all");
    }
    window.$dialog.warning({
      title: t("common.warning"),
      content: t("message.clear_all_data_confirm"),
      positiveText: t("common.ok"),
      negativeText: t("common.cancel"),
      onPositiveClick: async () => {
        try {
          if (typeof indexedDB !== "undefined") {
            const { default: lyricManager } = await import("@/core/playback/lyricManager");
            await lyricManager.clearManualLyrics();
          }
        } catch {
          window.$message.error(t("lyricSearch.deleteFailed"));
          return false;
        }
        // 重置设置
        applicationStorage.clear();
        window.sessionStorage.clear();
        // deleteDB
        await dataStore.deleteDB();
        window.$message.loading(t("message.clear_all_data_success"), {
          duration: 3000,
          onAfterLeave: () => window.location.reload(),
        });
        return true;
      },
    });
  };

  return {
    groups: [
      {
        title: t("setting.general.preferences"),
        items: [
          {
            key: "language",
            label: t("common.language"),
            type: "select",
            description: t("setting.general.language_tip"),
            options: [
              { label: "简体中文", value: "zh-CN" },
              { label: "English", value: "en" },
            ],
            value: computed({
              get: () => settingStore.language,
              set: (v) => (settingStore.language = v),
            }),
          },
        ],
      },
      {
        title: t("recommendation_identity.group"),
        show: computed(() => dataStore.userLoginStatus),
        items: [
          {
            key: "resetRecommendationIdentity",
            label: t("recommendation_identity.label"),
            description: t("recommendation_identity.description"),
            type: "custom",
            component: RecommendationIdentityReset,
          },
        ],
      },
      {
        title: t("setting.general.system_behavior"),
        show: platform.kind === "mygo",
        items: [
          {
            key: "closeAppMethod",
            label: t("setting.general.close_software"),
            type: "select",
            description: t("setting.general.close_software_tip"),
            disabled: computed(() => settingStore.showCloseAppTip || !platform.capabilities.tray),
            options: [
              {
                label: t("setting.general.close_software_value_hide"),
                value: "hide",
              },
              {
                label: t("setting.general.close_software_value_close"),
                value: "exit",
              },
            ],
            value: computed({
              get: () => settingStore.closeAppMethod,
              set: (v) => (settingStore.closeAppMethod = v),
            }),
          },
          {
            key: "showCloseAppTip",
            disabled: computed(() => !platform.capabilities.tray),
            label: t("setting.general.show_close_app_tip"),
            type: "switch",
            value: computed({
              get: () => settingStore.showCloseAppTip,
              set: (v) => (settingStore.showCloseAppTip = v),
            }),
          },
          {
            key: "showTaskbarProgress",
            show: Boolean(platform.taskbar),
            label: t("setting.general.show_taskbar_progress"),
            type: "switch",
            description: t("setting.general.show_taskbar_progress_tip"),
            value: computed({
              get: () => settingStore.showTaskbarProgress,
              set: (v) => {
                settingStore.showTaskbarProgress = v;
              },
            }),
          },
          {
            key: "miniPlayerMinimizeMain",
            label: t("miniPlayer.minimize_main"),
            type: "switch",
            defaultValue: false,
            componentProps: { "aria-label": t("miniPlayer.minimize_main") },
            value: computed({
              get: () => settingStore.miniPlayerMinimizeMain === true,
              set: (value) => (settingStore.miniPlayerMinimizeMain = value),
            }),
          },
          {
            key: "registryProtocols",
            show: Boolean(platform.protocols),
            label: t("setting.general.registry_protocols"),
            type: "select",
            options: [
              {
                label: t("platform.netease"),
                value: "orpheus",
              },
              {
                label: t("platform.kuwo"),
                value: "kuwo",
              },
            ],
            componentProps: {
              multiple: true,
            },
            description: t("setting.general.registry_protocols_tip"),
            value: computed({
              get: () => settingStore.registryProtocols,
              set: (v) => {
                settingStore.registryProtocols = v;
              },
            }),
          },
          {
            key: "checkUpdateOnStart",
            show: Boolean(platform.updates),
            label: t("setting.general.check_update_on_start"),
            type: "switch",
            description: t("setting.general.check_update_on_start_tip"),
            value: computed({
              get: () => settingStore.checkUpdateOnStart,
              set: (v) => (settingStore.checkUpdateOnStart = v),
            }),
          },
        ],
      },
      {
        title: t("setting.general.system_media"),
        items: [
          {
            key: "smtcOpen",
            label: t("setting.general.smtc"),
            type: "switch",
            description: t("setting.general.smtc_tip"),
            keywords: ["SMTC"],
            value: computed({
              get: () => settingStore.smtcOpen,
              set: (value) => (settingStore.smtcOpen = value),
            }),
          },
        ],
      },
      {
        title: t("setting.general.search_setting"),
        items: [
          {
            key: "showSearchHistory",
            label: t("setting.general.show_search_history"),
            type: "switch",
            value: computed({
              get: () => settingStore.showSearchHistory,
              set: (v) => (settingStore.showSearchHistory = v),
            }),
          },
        ],
      },
      {
        title: t("setting.other.backup_and_restore"),
        tags: [{ text: "Beta", type: "warning" }],
        show: Boolean(platform.files),
        items: [
          {
            key: "exportSettings",
            disabled: actions.disabled,
            label: t("setting.other.export_settings"),
            type: "button",
            description: t("setting.other.export_settings_tip"),
            buttonLabel: t("setting.other.export_settings"),
            action: actions.exportSettings,
            componentProps: { type: "primary" },
          },
          {
            key: "importSettings",
            disabled: actions.disabled,
            label: t("setting.other.import_settings"),
            type: "button",
            description: t("setting.other.import_settings_tip"),
            buttonLabel: t("setting.other.import_settings"),
            action: actions.importSettings,
            componentProps: { type: "primary" },
          },
          {
            key: "exportApplicationData",
            label: t("mygo.export_data"),
            description: t("mygo.export_data_tip"),
            type: "custom",
            component: ApplicationDataTransfer,
            componentProps: { operation: "export", state: dataTransferState },
          },
          {
            key: "importApplicationData",
            label: t("mygo.import_data"),
            description: t("mygo.import_data_tip"),
            type: "custom",
            component: ApplicationDataTransfer,
            componentProps: { operation: "import", state: dataTransferState },
            show: platform.kind === "mygo",
          },
        ],
      },
      {
        title: t("common.reset"),
        items: [
          {
            key: "resetSetting",
            label: t("setting.other.reset_setting"),
            type: "button",
            description: t("setting.other.reset_setting_tip"),
            buttonLabel: t("setting.other.reset_setting_btn"),
            action: resetSetting,
            disabled: platform.kind === "mygo" ? actions.resetDisabled : undefined,
            componentProps: { type: "warning" },
          },
          {
            key: "clearAllData",
            label: t("setting.other.clear_all_data"),
            type: "button",
            description: t("setting.other.clear_all_data_tip"),
            buttonLabel: t("setting.other.clear_all_data_btn"),
            action: clearAllData,
            disabled: platform.kind === "mygo" ? actions.resetDisabled : undefined,
            componentProps: { type: "error" },
          },
        ],
      },
    ],
  };
};
