import { defineStore } from "pinia";
import type { AutoEqProfile } from "@/core/audio-player/autoEq";
import { clampEqualizerPreamp } from "@/core/audio-player/equalizer";
import type { ColorScheme, PlayModeType, RGB, SortField, SortOrder } from "@/types/main";
import { CommentConfig, SongInfo } from "@/types/main.hemusic";
import { manualLyricKey, manualLyricKeys } from "@/utils/manualLyricRecord";

export type EqualizerMode = "graphic" | "calibration";

export interface StatusState {
  menuCollapsed: boolean;
  searchFocus: boolean;
  searchInputValue: string;
  showPlayBar: boolean;
  showFullPlayer: boolean;
  fullPlayerActive: boolean;
  playerMetaShow: boolean;
  playListShow: boolean;
  playStatus: boolean;
  playLoading: boolean;
  playRate: number;
  playVolume: number;
  playVolumeMute: number;
  playSongMode: PlayModeType;
  songCoverThemeUrl: string;
  songCoverTheme: {
    main?: RGB;
    light?: ColorScheme;
    dark?: ColorScheme;
  };
  playerMainColor: RGB;
  spectrumsData: number[];
  pureLyricMode: boolean;
  playIndex: number;
  lyricIndex: number;
  /** 歌词加载状态 */
  lyricLoading: boolean;
  currentTime: number;
  duration: number;
  progress: number;
  /** 每首歌曲的进度偏移（按歌曲 id-platform 记忆） */
  currentTimeOffsetMap: Record<string, number>;
  manualLyricTarget: string | null;
  manualLyricOffsets: Record<string, number>;
  currentTimeOffset: number;
  playUblock: boolean;
  mainContentHeight: number;
  /** 列表排序字段 */
  listSortField: SortField;
  /** 列表排序顺序 */
  listSortOrder: SortOrder;
  showDesktopLyric: boolean;
  showPlayerComment: boolean;
  updateCheck: boolean;
  playQuality: string;
  selectedQuality: string;
  radioMode: boolean;
  /** 均衡器是否开启 */
  eqEnabled: boolean;
  /** 均衡器 10 段增益（dB） */
  eqBands: number[];
  eqPreamp: number;
  /** 均衡器当前预设 key */
  eqPreset: string;
  /** 内置预设生效时保留的自定义曲线 */
  eqCustom: { bands: number[]; preamp: number } | null;
  eqMode: EqualizerMode;
  eqCalibration: AutoEqProfile | null;
  /** 自动关闭 */
  autoClose: {
    /** 自动关闭 */
    enable: boolean;
    /** 自动关闭时间（分钟） */
    time: number;
    /** 剩余时长（秒） */
    remainTime: number;
    /** 等待歌曲结束 */
    waitSongEnd: boolean;
  };
  themeBackgroundMode: "color" | "image" | "video";
  /** 背景图配置 */
  backgroundConfig: {
    /** 背景放大倍数 (1-2) */
    scale: number;
    /** 遮罩透明度 (30-95) */
    maskColor: string;
    /** 模糊度 (0-20) */
    blur: number;
    /** 提取的主色 (hex) */
    themeColor: string | null;
    /** 是否使用自定义颜色 */
    useCustomColor: boolean;
    /** 用户自定义颜色 (hex) */
    customColor: string;
    /** 是否为纯色模式 */
    isSolid: boolean;
  };
  /** 背景图 URL (Blob URL) */
  backgroundImageUrl: string | null;
  commentConfig: CommentConfig;
}

export const useStatusStore = defineStore("status", {
  state: (): StatusState => ({
    // 菜单折叠状态
    menuCollapsed: false,
    // 搜索框状态
    searchFocus: false,
    searchInputValue: "",
    // 播放控制条
    showPlayBar: true,
    // 播放状态
    playStatus: false,
    playLoading: true,
    playUblock: false,
    // 播放列表状态
    playListShow: false,
    // 全屏播放器状态
    showFullPlayer: false,
    // 全屏播放器激活状态
    fullPlayerActive: false,
    // 播放器功能显示
    playerMetaShow: true,
    // 实时播放进度
    currentTime: 0,
    duration: 0,
    progress: 0,
    currentTimeOffsetMap: {},
    manualLyricTarget: null,
    manualLyricOffsets: {},
    // 进度偏移
    currentTimeOffset: 0,
    // 封面主题
    songCoverThemeUrl: "",
    songCoverTheme: {},
    // 纯净歌词模式
    pureLyricMode: false,
    // 音乐频谱数据
    spectrumsData: [],
    // 当前播放索引
    playIndex: -1,
    // 歌词播放索引
    lyricIndex: -1,
    lyricLoading: false,
    // 默认倍速
    playRate: 1,
    // 默认音量
    playVolume: 0.7,
    // 静音前音量
    playVolumeMute: 0,
    // 播放模式
    playSongMode: "repeat",
    // 主内容高度
    mainContentHeight: 0,
    // 桌面歌词
    showDesktopLyric: false,
    listSortField: "default",
    listSortOrder: "asc",
    // 播放器评论
    showPlayerComment: false,
    // 更新检查
    updateCheck: false,
    // 播放音质
    playQuality: "320mp3",
    // 用户选择的音质
    selectedQuality: "320mp3",
    // 电台模式
    radioMode: false,

    eqEnabled: false,
    eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    eqPreamp: 0,
    eqPreset: "flat",
    eqCustom: null,
    eqMode: "graphic",
    eqCalibration: null,
    autoClose: {
      enable: false,
      time: 30,
      remainTime: 0,
      waitSongEnd: true,
    },
    playerMainColor: {
      r: 239,
      g: 239,
      b: 239,
    },
    themeBackgroundMode: "color",
    /** 背景图配置 */
    backgroundConfig: {
      /** 背景放大倍数 (1-2) */
      scale: 1,
      /** 遮罩透明度 (30-95) */
      maskColor: "rgba(0,0,0, 0.3)",
      /** 模糊度 (0-20) */
      blur: 0,
      /** 提取的主色 (hex) */
      themeColor: null,
      /** 是否使用自定义颜色 */
      useCustomColor: false,
      /** 用户自定义颜色 (hex) */
      customColor: "#fe7971",
      /** 是否为纯色模式 */
      isSolid: false,
    },
    backgroundImageUrl: null,
    commentConfig: {
      id: "",
      name: "",
      creator: "",
      platform: "",
      cover: "",
      resource_type: "song",
    },
  }),
  actions: {
    /**
     * 获取指定歌曲的偏移
     * 单位：毫秒
     */
    getSongOffset(song?: SongInfo): number {
      if (!song) return 0;
      const target = this.manualLyricTarget && manualLyricKey(song);
      const offsetTime =
        target && target === this.manualLyricTarget
          ? this.manualLyricOffsets[target]
          : this.currentTimeOffsetMap?.[`${song.platform}-${song.id}`];
      return Math.floor((offsetTime ?? 0) * 1000);
    },
    /** 设置指定歌曲的偏移 */
    setSongOffset(song?: SongInfo, offset: number = 0) {
      if (!song) return;
      if (!this.currentTimeOffsetMap) this.currentTimeOffsetMap = {};
      const keys = this.manualLyricTarget ? manualLyricKeys(song) : null;
      const manual = keys && keys.key === this.manualLyricTarget;
      const offsets = manual ? this.manualLyricOffsets : this.currentTimeOffsetMap;
      const key = manual ? keys.key : `${song.platform}-${song.id}`;
      // 用户调整过的偏移优先，避免歌词迁移重试时恢复旧偏移（包括调回 0）。
      if (manual && keys.legacyKey) delete offsets[keys.legacyKey];
      const offsetSeconds = offset / 1000;
      const fixed = Number(offsetSeconds.toFixed(2));
      if (fixed === 0) {
        // 为 0 时移除记录，避免占用空间
        delete offsets[key];
      } else {
        offsets[key] = fixed;
      }
    },
    /** 调整指定歌曲的偏移（增量） */
    incSongOffset(song?: SongInfo, delta: number = 500) {
      if (!song) return;
      this.setSongOffset(song, this.getSongOffset(song) + delta);
    },
    /** 重置指定歌曲的偏移为 0 */
    resetSongOffset(song?: SongInfo) {
      if (!song) return;
      this.setSongOffset(song, 0);
    },
    /**
     * 设置 EQ 开关
     * @param enabled 是否开启
     */
    setEqEnabled(enabled: boolean) {
      this.eqEnabled = enabled;
    },
    /**
     * 设置 EQ 10 段增益（dB）
     * @param bands 长度 10 的 dB 数组
     */
    setEqBands(bands: number[]) {
      if (Array.isArray(bands) && bands.length === 10) {
        this.eqBands = [...bands];
      }
    },
    /**
     * 设置 EQ 预设名
     */
    setEqPreset(preset: string) {
      this.eqPreset = preset;
    },
    setEqPreamp(value: number) {
      this.eqPreamp = clampEqualizerPreamp(value);
    },
    setEqMode(mode: EqualizerMode) {
      this.eqMode = mode === "calibration" && this.eqCalibration ? "calibration" : "graphic";
    },
    setEqCalibration(profile: AutoEqProfile | null) {
      this.eqCalibration = profile;
      this.setEqMode(profile ? "calibration" : "graphic");
    },
    /**
     * 重置播放状态
     */
    resetPlayStatus() {
      this.$patch({
        currentTime: 0,
        duration: 0,
        progress: 0,
        lyricIndex: -1,
        playStatus: false,
        playLoading: false,
        playListShow: false,
        showFullPlayer: false,
        radioMode: false,
        playIndex: -1,
        listSortField: "default",
        listSortOrder: "asc",
      });
    },
  },
  getters: {
    // 播放音量图标
    playVolumeIcon(state) {
      const volume = state.playVolume;
      return volume === 0
        ? "VolumeOff"
        : volume < 0.4
          ? "VolumeMute"
          : volume < 0.7
            ? "VolumeDown"
            : "VolumeUp";
    },
    // 播放模式图标
    playModeIcon(state) {
      const mode = state.playSongMode;
      return mode === "repeat" ? "Repeat" : mode === "repeat-once" ? "RepeatSong" : "Shuffle";
    },
    // 音量百分比
    playVolumePercent(state) {
      return Math.round(state.playVolume * 100);
    },
    // 播放器主色
    mainColor(state) {
      const mainColor = state.songCoverTheme?.main;
      if (!mainColor) return "239, 239, 239";
      return `${mainColor.r}, ${mainColor.g}, ${mainColor.b}`;
    },
    /** 是否为自定义背景模式 */
    isCustomBackground(state) {
      return state.themeBackgroundMode === "image" || state.themeBackgroundMode === "video";
    },
  },
  // 由 persistStatus 插件按字段监听，播放进度按十秒检查点保存，避免毫秒变化触发重复写入。
  persist: false,
});
