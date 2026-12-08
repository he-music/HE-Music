<!-- 全局配置 -->
<template>
  <n-config-provider
    :locale="settingStore.language == 'en' ? enUS : zhCN"
    :date-locale="dateZhCN"
    :theme="activeTheme"
    :theme-overrides="activeThemeOverrides"
    abstract
    inline-theme-disabled
    preflight-style-disabled
  >
    <n-global-style />
    <n-loading-bar-provider>
      <n-dialog-provider>
        <n-notification-provider>
          <n-message-provider :max="1" placement="bottom">
            <n-modal-provider>
              <slot />
              <NaiveProviderContent />
            </n-modal-provider>
          </n-message-provider>
        </n-notification-provider>
      </n-dialog-provider>
    </n-loading-bar-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import {
  zhCN,
  enUS,
  dateZhCN,
  darkTheme,
  useOsTheme,
  useLoadingBar,
  useModal,
  useModalReactiveList,
  useDialogReactiveList,
  useDialog,
  useMessage,
  useNotification,
  GlobalThemeOverrides,
} from "naive-ui";
import { useSettingStore, useStatusStore } from "@/stores";
import { MONOTONOUS_THEME, setColorSchemes } from "@/utils/color";
import { hexToRgb, rgbToHex } from "@/utils/colorFormat";
import themeColor from "@/assets/data/themeColor.json";
import { useI18n } from "vue-i18n";
import OverlayBackHandler from "./OverlayBackHandler.vue";
import {
  appearanceThemeColorKey,
  appearanceThemeSourceKey,
  type AppearanceThemeSource,
} from "@/composables/appearanceThemeSource";

const { locale, t } = useI18n();

const statusStore = useStatusStore();
const settingStore = useSettingStore();
const activeSkin = computed(() => settingStore.activeSkin);
// 自定义背景临时启用全局着色，保留用户在颜色模式下的偏好。
const isGlobalColor = computed(
  () => statusStore.isCustomBackground || settingStore.themeGlobalColor,
);

// 操作系统主题
const osTheme = useOsTheme();

// 全局主题
const themeOverrides = shallowRef<GlobalThemeOverrides>({});
const activeThemeOverrides = computed<GlobalThemeOverrides>(() => {
  const overrides = activeSkin.value?.themeOverrides;
  if (!overrides) return themeOverrides.value;
  return {
    Tooltip: {
      color: overrides.common?.popoverColor,
      textColor: overrides.common?.primaryColor,
    },
    ...overrides,
    common: { fontFamily: themeOverrides.value.common?.fontFamily, ...overrides.common },
  };
});
// 轻量的 rgba 构造器
const toRGBA = (rgb: string, alpha: number) => `rgba(${rgb}, ${alpha})`;
// 主题缓存键
let lastThemeCacheKey: string | null = null;

const baseThemeSource = computed<AppearanceThemeSource>(() => {
  if (statusStore.isCustomBackground) return "dark";
  const mode = settingStore.themeMode;
  return mode === "light" || mode === "dark" ? mode : "system";
});
const activeThemeSource = computed(() => activeSkin.value?.mode ?? baseThemeSource.value);
provide(appearanceThemeSourceKey, activeThemeSource);
provide(
  appearanceThemeColorKey,
  computed(() => activeThemeOverrides.value.common?.primaryColor ?? ""),
);

const resolveTheme = (source: AppearanceThemeSource) =>
  (source === "system" ? osTheme.value : source) === "dark" ? darkTheme : null;
const theme = computed(() => resolveTheme(baseThemeSource.value));
const activeTheme = computed(() => resolveTheme(activeThemeSource.value));

// 获取当前主题色数据
const getThemeMainColor = () => {
  const themeType = theme.value ? "dark" : "light";
  // 背景图模式
  if (statusStore.isCustomBackground) {
    const { themeColor, useCustomColor, customColor, isSolid } = statusStore.backgroundConfig;
    // 纯色覆盖
    if (isSolid) return setColorSchemes(MONOTONOUS_THEME, themeType);
    const color = useCustomColor ? customColor : themeColor;
    // 强制使用 dark 模式生成
    if (color) return setColorSchemes(color, "dark");
  }
  if (settingStore.themeFollowCover && statusStore.songCoverTheme) {
    const coverColor = statusStore.songCoverTheme;
    if (!coverColor) return {};
    return setColorSchemes(coverColor, themeType);
  } else if (settingStore.themeColorType === "solid") {
    // 纯色预设
    return setColorSchemes(MONOTONOUS_THEME, themeType);
  } else if (settingStore.themeColorType !== "custom") {
    return setColorSchemes(themeColor[settingStore.themeColorType].color, themeType);
  } else {
    return setColorSchemes(settingStore.themeCustomColor, themeType);
  }
};

// 更改全局主题
// 更改全局主题
const changeGlobalTheme = () => {
  applyThemeBackgroundMode();
  try {
    // 获取配色方案
    const colorSchemes = getThemeMainColor();
    if (!colorSchemes || Object.keys(colorSchemes).length === 0) {
      themeOverrides.value = {};
      return;
    }
    // 构造主题缓存 Key
    const themeModeLabel = theme.value ? "dark" : "light";
    const themeCacheKey = `${themeModeLabel}|${isGlobalColor.value ? 1 : 0}|${JSON.stringify(settingStore.globalFont)}|${colorSchemes.primary}|${colorSchemes.background}|${colorSchemes["surface-container"]}`;
    if (lastThemeCacheKey === themeCacheKey) return;
    lastThemeCacheKey = themeCacheKey;

    // 关键颜色
    const primaryRGB = colorSchemes.primary as string;
    const surfaceContainerRGB = colorSchemes["surface-container"] as string;

    // 全局字体
    const fontFamily = `${settingStore.globalFont === "default" ? "v-sans" : settingStore.globalFont.family}, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol"`;
    const fontWeight =
      settingStore.globalFont === "default" ? "normal" : settingStore.globalFont.weight.toString();
    const fontStyle =
      settingStore.globalFont === "default" ? "normal" : settingStore.globalFont.style;
    // 预计算颜色值
    const colors = {
      primary: `rgb(${primaryRGB})`,
      primary78: toRGBA(primaryRGB, 0.78),
      primary58: toRGBA(primaryRGB, 0.58),
      primary52: toRGBA(primaryRGB, 0.52),
      primary20: toRGBA(primaryRGB, 0.2),
      primary12: toRGBA(primaryRGB, 0.12),
      primary09: toRGBA(primaryRGB, 0.09),
      primary08: toRGBA(primaryRGB, 0.08),
      surface: `rgb(${surfaceContainerRGB})`,
    };

    // 通用样式基座
    const commonBase = {
      fontFamily,
      fontWeight: fontWeight,
      fontStyle,
      primaryColor: colors.primary,
      primaryColorHover: colors.primary78,
      primaryColorPressed: toRGBA(primaryRGB, 0.26),
      primaryColorSuppl: colors.primary12,
    } as GlobalThemeOverrides["common"];

    document.body.style.fontWeight = fontWeight;
    document.body.style.fontStyle = fontStyle;
    /**
     * 获取组件样式
     * @param isGlobal 是否全局着色
     */
    const getComponentStyles = (isGlobal: boolean) => ({
      Slider: {
        handleColor: colors.primary,
        fillColor: colors.primary,
        fillColorHover: colors.primary,
        railColor: colors.primary20,
        railColorHover: toRGBA(primaryRGB, 0.3),
        indicatorColor: colors.surface,
        indicatorTextColor: colors.primary,
      },
      Icon: {
        color: colors.primary,
      },
      Tooltip: {
        color: colors.surface,
        textColor: colors.primary,
      },
      Tabs: {
        colorSegment: colors.surface,
        tabColorSegment: colors.primary12,
        tabColor: colors.primary08,
      },
      ...(isGlobal
        ? {
            Card: { borderColor: colors.primary09 },
            Button: {
              textColorHover: colors.primary78,
              textColorFocus: colors.primary58,
              colorPrimary: toRGBA(primaryRGB, 0.9),
              colorHoverPrimary: colors.primary,
              colorPressedPrimary: toRGBA(primaryRGB, 0.8),
              colorFocusPrimary: colors.primary,
            },
            Switch: { railColorActive: toRGBA(primaryRGB, 0.8) },
            Input: {
              color: toRGBA(primaryRGB, 0.1),
              colorHover: toRGBA(primaryRGB, 0.1),
              colorFocus: colors.surface,
              placeholderColor: colors.primary58,
              border: `1px solid ${toRGBA(primaryRGB, 0.1)}`,
              clearColor: toRGBA(primaryRGB, 0.38),
              clearColorHover: toRGBA(primaryRGB, 0.48),
              clearColorPressed: toRGBA(primaryRGB, 0.3),
            },
            Empty: { textColor: toRGBA(primaryRGB, 0.38) },
            Divider: { color: colors.primary09 },
            Dropdown: { dividerColor: colors.primary09 },
            Layout: { siderBorderColor: colors.primary09 },
            Tabs: {
              colorSegment: colors.primary08,
              tabColorSegment: colors.primary12,
              tabColor: colors.primary08,
            },
            Drawer: {
              headerBorderBottom: `1px solid ${colors.primary09}`,
              footerBorderTop: `1px solid ${colors.primary09}`,
            },
            Menu: { dividerColor: colors.primary09 },
            Progress: { railColor: toRGBA(primaryRGB, 0.16) },
            Popover: {
              color: colors.surface,
            },
          }
        : {}),
    });

    // 获取组件样式
    const specificStyles = getComponentStyles(isGlobalColor.value);

    if (isGlobalColor.value) {
      themeOverrides.value = {
        common: {
          ...commonBase,
          textColorBase: primaryRGB,
          textColor1: colors.primary,
          textColor2: toRGBA(primaryRGB, 0.82),
          textColor3: colors.primary52,
          bodyColor: `rgb(${colorSchemes.background})`,
          cardColor: colors.surface,
          tagColor: colors.surface,
          modalColor: colors.surface,
          popoverColor: colors.surface,
          buttonColor2: colors.primary08,
          buttonColor2Hover: colors.primary12,
          buttonColor2Pressed: colors.primary08,
          iconColor: colors.primary,
          iconColorHover: toRGBA(primaryRGB, 0.475),
          closeIconColor: colors.primary58,
          hoverColor: colors.primary09,
          borderColor: colors.primary09,
          textColorDisabled: toRGBA(primaryRGB, 0.3),
          placeholderColorDisabled: toRGBA(primaryRGB, 0.3),
          iconColorDisabled: toRGBA(primaryRGB, 0.3),
        },
        ...specificStyles,
      };
    } else {
      themeOverrides.value = {
        common: commonBase,
        ...specificStyles,
      };
    }
  } catch (error) {
    themeOverrides.value = {};
    console.error("切换主题色出现错误：", error);
    window.$message.error(t("message.theme_color_change_error"));
  }
};

const changePlayerColor = () => {
  const color = getPlayerMainColor();
  const rgb = hexToRgb(color);
  if (!rgb) {
    return;
  }
  statusStore.playerMainColor = { r: rgb.r, g: rgb.g, b: rgb.b };
};

const getPlayerMainColor = () => {
  switch (settingStore.playerMainColorType) {
    case "default":
      return "#EFEFEF";
    case "custom":
      return settingStore.playerMainColorCustom;
    case "follow-cover": {
      const mainColor = statusStore.songCoverTheme?.main;
      if (!mainColor) return "#EFEFEF";
      return rgbToHex(mainColor.r, mainColor.g, mainColor.b);
    }
    default:
      if (settingStore.themeFollowCover && statusStore.songCoverTheme) {
        const mainColor = statusStore.songCoverTheme?.main;
        if (!mainColor) return "#EFEFEF";
        return rgbToHex(mainColor.r, mainColor.g, mainColor.b);
      } else if (settingStore.themeColorType !== "custom") {
        return themeColor[settingStore.themeColorType].color;
      } else {
        return settingStore.themeCustomColor;
      }
  }
};

// 挂载 naive 组件
const setupNaiveTools = () => {
  // 进度条
  window.$loadingBar = useLoadingBar();
  // 通知
  window.$notification = useNotification();
  // 信息
  window.$message = useMessage();
  // 对话框
  window.$dialog = useDialog();
  // 模态框
  window.$modal = useModal();
};

// 挂载工具
const NaiveProviderContent = defineComponent({
  setup() {
    setupNaiveTools();
    const modals = useModalReactiveList();
    const dialogs = useDialogReactiveList();
    return () =>
      h("div", { class: "main-tools" }, [
        ...modals.value.map((overlay) =>
          h(OverlayBackHandler, { key: `modal-${overlay.key}`, overlay }),
        ),
        ...dialogs.value.map((overlay) =>
          h(OverlayBackHandler, { key: `dialog-${overlay.key}`, overlay }),
        ),
      ]);
  },
});

// 文档根节点为主界面和传送到 body 的弹窗提供同一套皮肤变量。
watch(
  activeSkin,
  (skin, _, onCleanup) => {
    if (!skin) return;
    const root = document.documentElement;
    const variables = Object.entries(skin.cssVariables);
    for (const [name, value] of variables) root.style.setProperty(name, value);
    root.dataset.skin = skin.id;

    onCleanup(() => {
      for (const [name] of variables) root.style.removeProperty(name);
      delete root.dataset.skin;
    });
  },
  { immediate: true },
);

const applyThemeBackgroundMode = () => {
  document.documentElement.classList.toggle(
    "image",
    statusStore.isCustomBackground && !activeSkin.value,
  );
};

watch(
  () => settingStore.language,
  (lang) => {
    locale.value = lang;
    document.documentElement?.setAttribute("lang", lang);
  },
);

// 监听设置更改
watch(
  () => [
    settingStore.themeColorType,
    settingStore.themeVariant,
    settingStore.themeFollowCover,
    settingStore.themeGlobalColor,
    settingStore.globalFont,
    statusStore.songCoverTheme?.main,
    statusStore.themeBackgroundMode,
    activeSkin.value,
    statusStore.backgroundConfig.themeColor,
    statusStore.backgroundConfig.useCustomColor,
    statusStore.backgroundConfig.customColor,
    statusStore.backgroundConfig.isSolid,
    theme.value,
  ],
  () => changeGlobalTheme(),
);

// 自定义颜色更改
watchDebounced(
  () => settingStore.themeCustomColor,
  () => {
    changeGlobalTheme();
  },
  { debounce: 500, maxWait: 1000 },
);

// 播放器主题色
watch(
  () => [
    settingStore.themeColorType,
    settingStore.themeFollowCover,
    settingStore.themeGlobalColor,
    settingStore.playerMainColorType,
    statusStore.songCoverTheme?.main,
  ],
  () => changePlayerColor(),
);
// 自定义颜色更改
watchDebounced(
  () => settingStore.playerMainColorCustom,
  () => {
    changePlayerColor();
  },
  { debounce: 500, maxWait: 1000 },
);

onMounted(() => {
  changeGlobalTheme();
  changePlayerColor();
});
</script>
