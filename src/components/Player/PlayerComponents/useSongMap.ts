import { computed, shallowRef, watch } from "vue";
import { adaptPartitaLines } from "@/components/Partita/model";
import { adaptPVLines } from "@/components/LyricPV/model";
import { readSongMapEnergy } from "@/core/audio-player/autoMixTrackQueue";
import type { TrackEnergy } from "@/core/audio-player/autoMixTrack";
import { nativeLocalEntry } from "@/platform/library/localFilesSession";
import { useMusicStore, useSettingStore, useStatusStore } from "@/stores";
import { usePlayer } from "@/core/playback/player";
import {
  buildSongMapSections,
  buildSongMapTerrain,
  sliceSongMapEnergy,
  SONG_MAP_MAX_DURATION,
} from "./songMapTerrain";

const sectionsCache = new Map<
  string,
  { signature: string; sections: ReturnType<typeof buildSongMapSections> }
>();
const onlineEnergyCache = new Map<string, TrackEnergy>();

function remember<K, V>(cache: Map<K, V>, key: K, value: V) {
  cache.delete(key);
  cache.set(key, value);
  const oldest = cache.keys().next();
  if (cache.size > 64 && !oldest.done) cache.delete(oldest.value);
}

export function useSongMap() {
  const music = useMusicStore();
  const status = useStatusStore();
  const settings = useSettingStore();
  const player = usePlayer();
  const duration = computed(() =>
    Number.isFinite(status.duration) && status.duration > 0 ? status.duration : 0,
  );
  const track = computed(() =>
    JSON.stringify([music.playSong.platform, music.playSong.id, music.playSong.path]),
  );
  const detailed = computed(
    () =>
      !status.radioMode &&
      duration.value > 0 &&
      duration.value <= SONG_MAP_MAX_DURATION &&
      !!music.playSong.id,
  );
  const source = computed(() => (detailed.value ? player.getSongMapSource() : undefined));
  const onlineKey = computed(() => {
    const { platform, id, path } = music.playSong;
    return detailed.value && !path ? JSON.stringify([platform, id, duration.value]) : undefined;
  });
  const energy = shallowRef<TrackEnergy>();
  watch(
    [track, () => source.value?.url],
    ([, url], _, onCleanup) => {
      energy.value = undefined;
      if (!url) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      void readSongMapEnergy(url, controller.signal).then((result) => {
        if (controller.signal.aborted) return;
        energy.value = result;
        // 已下载的在线歌曲可在同曲时长一致的流式播放中复用，但绝不为流式音源取数据。
        const key = onlineKey.value;
        if (
          result &&
          key &&
          source.value?.offset === 0 &&
          Math.abs(result.durationMs - duration.value) <= 2000
        ) {
          remember(onlineEnergyCache, key, result);
        }
      });
    },
    { immediate: true },
  );
  const sections = computed(() => {
    if (!detailed.value || music.songLyricTrack !== track.value) return [];
    const { lrcData, yrcData } = music.songLyric;
    const timed = yrcData.length > 0 && (settings.showYrc || !lrcData.length);
    const lyrics = timed ? yrcData : lrcData;
    if (!lyrics.length) return [];
    const { id, platform, path } = music.playSong;
    const ref = path ? nativeLocalEntry(id)?.ref : undefined;
    const key = JSON.stringify([
      platform,
      id,
      duration.value,
      ref?.fileId,
      ref?.version ?? (path ? source.value?.url : undefined),
    ]);
    const offset = status.getSongOffset(music.playSong);
    const signature = JSON.stringify([offset, timed, lyrics]);
    const existing = sectionsCache.get(key);
    if (existing?.signature === signature) return existing.sections;
    const partita = adaptPartitaLines(lyrics, timed, duration.value);
    const lines = adaptPVLines(partita, timed).map((line) => {
      if (timed) return line;
      // 普通 LRC 往往只有开始时间，Partita 会补到下一句。地图不能把长空档全当作歌词。
      const guessedLength = Math.min(5.5, 1.8 + line.fullText.length * 0.12);
      return { ...line, endTime: Math.min(line.endTime, line.startTime + guessedLength) };
    });
    const result = buildSongMapSections(lines, duration.value, offset);
    remember(sectionsCache, key, { signature, sections: result });
    return result;
  });
  const terrain = computed(() => {
    const key = onlineKey.value;
    const active = source.value;
    const analysis = active ? energy.value : key ? onlineEnergyCache.get(key) : undefined;
    return buildSongMapTerrain(
      duration.value,
      sections.value,
      analysis ? sliceSongMapEnergy(analysis, active?.offset ?? 0, duration.value) : undefined,
      {
        radio: status.radioMode,
        // 缓存包络可给在线歌曲绘地形，但只给本地歌曲的副歌标签加分。
        confirmChorusWithEnergy: !!music.playSong.path,
      },
    );
  });
  return { terrain, track };
}
