import { useMusicStore, useSettingStore, useStatusStore } from "@/stores";
import { computed } from "vue";
import { platform } from "@/platform";
import { usePlayer } from "@/core/playback/player";
import { openSetting } from "@/utils/modal";
import { DesktopLyricsSession } from "@/platform/desktopLyrics/desktopLyricsSession";
import {
  createDefaultDesktopLyricStyle,
  isDesktopLyricColor,
  parseDesktopLyricStyle,
} from "@/platform/desktopLyrics/desktopLyricStyle";
import type { LyricLine } from "@applemusic-like-lyrics/lyric";
import type { LyricsLine } from "@/platform/desktopLyrics/desktopLyrics";
import {
  createDefaultDesktopLyricOptions,
  parseDesktopLyricOptions,
} from "@/platform/desktopLyrics/desktopLyricOptions";

const serializeLyricLines = (lines: LyricLine[]): LyricsLine[] =>
  lines.map((line) => ({
    ...line,
    // LRC 末句用 Infinity 表示无结束时间；原生接口要求有限值，以零时长保留该语义。
    endTime: line.endTime === Infinity ? line.startTime : line.endTime,
    words: line.words.map((word) => ({
      ...word,
      endTime: word.endTime === Infinity ? word.startTime : word.endTime,
    })),
  }));

export function createShellDesktopLyricsSession(
  getThemeColor?: () => string | undefined,
): DesktopLyricsSession | undefined {
  const provider = platform.kind === "mygo" ? platform.desktopLyrics : undefined;
  if (!provider) return;
  const music = useMusicStore();
  const status = useStatusStore();
  const setting = useSettingStore();
  const player = usePlayer();
  const defaultStyle = createDefaultDesktopLyricStyle();
  const followedColor = computed(() => {
    if (setting.desktopLyricColorMode === "cover") {
      const cover = music.songCover;
      const color = cover && cover === status.songCoverThemeUrl && status.songCoverTheme.main;
      if (color) return `rgb(${color.r}, ${color.g}, ${color.b})`;
    } else if (setting.desktopLyricColorMode === "theme") {
      const color = getThemeColor?.();
      if (isDesktopLyricColor(color)) return color;
    } else {
      return undefined;
    }
    return defaultStyle.playedColor;
  });
  const snapshotStyle = () => {
    const style = parseDesktopLyricStyle(setting.desktopLyricStyle) ?? defaultStyle;
    const color = followedColor.value;
    return color === undefined ? style : { ...style, playedColor: color };
  };
  const trackKey = () => {
    const song = music.playSong;
    return song.id && song.platform ? JSON.stringify([song.platform, song.id]) : "";
  };
  const artistName = () => {
    const artists = music.playSong.artists;
    return Array.isArray(artists)
      ? artists.map((artist) => artist.name).join(" / ")
      : (artists ?? "");
  };
  const clock = () => ({
    trackKey: trackKey(),
    playing: status.playStatus,
    // getSeek already converts HTMLAudio seconds to milliseconds.
    positionMs: player.getSeek(),
    offsetMs: status.getSongOffset(music.playSong),
    rate: status.playRate,
  });
  return new DesktopLyricsSession(provider, {
    trackKey,
    snapshotDependencies: () => [
      trackKey(),
      music.playSong.name,
      artistName(),
      music.songLyric,
      music.songLyric.lrcData,
      music.songLyric.yrcData,
      status.lyricLoading,
      followedColor.value ?? setting.desktopLyricStyle?.playedColor,
      setting.desktopLyricStyle?.unplayedColor,
      setting.desktopLyricStyle?.shadowColor,
      setting.desktopLyricStyle?.textBackgroundMask,
      setting.desktopLyricOptions?.font?.family,
      setting.desktopLyricOptions?.font?.size,
      setting.desktopLyricOptions?.font?.weight,
      setting.desktopLyricOptions?.font?.postScriptName,
      setting.desktopLyricOptions?.font?.style,
      setting.desktopLyricOptions?.isDoubleLine,
      setting.desktopLyricOptions?.position,
      setting.desktopLyricOptions?.limitBounds,
      setting.desktopLyricOptions?.showYrc,
      setting.desktopLyricOptions?.showTran,
      setting.desktopLyricOptions?.animation,
      setting.desktopLyricOptions?.alwaysShowPlayInfo,
    ],
    clockDependencies: () => [
      status.playStatus,
      status.playRate,
      status.getSongOffset(music.playSong),
    ],
    snapshot: () => ({
      ...clock(),
      playName: music.playSong.name,
      artistName: artistName(),
      loading: status.lyricLoading,
      style: snapshotStyle(),
      options:
        parseDesktopLyricOptions(setting.desktopLyricOptions) ?? createDefaultDesktopLyricOptions(),
      lrcData: serializeLyricLines(music.songLyric.lrcData),
      yrcData: serializeLyricLines(music.songLyric.yrcData),
    }),
    clock,
    onSeek: (listener) => player.onSeek(listener),
    execute: async (command) => {
      if (command.trackKey !== trackKey()) return;
      if (command.action === "previous") await player.nextOrPrev("prev");
      else if (command.action === "toggle") await player.playOrPause();
      else if (command.action === "next") await player.nextOrPrev("next");
      else if (command.action === "open-settings") {
        await openSetting("lyrics", "showDesktopLyric");
      }
    },
  });
}
