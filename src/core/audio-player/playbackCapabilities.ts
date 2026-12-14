import { shallowRef } from "vue";
import {
  PLAYBACK_ENGINE_ID,
  type EngineCapabilities,
  type PlaybackEngineId,
} from "./IPlaybackEngine";
import type { AudioDecryption } from "@/platform/audioSource";
import type { PlaybackAudioInfo } from "./playbackAudioInfo";

/** 仅在切换引擎或音源时更新，供歌曲信息展示使用。 */
export const activePlaybackEngine = shallowRef<PlaybackEngineId>(PLAYBACK_ENGINE_ID.WEB_AUDIO);
export const playbackDecryption = shallowRef<AudioDecryption>(null);
export const playbackAudioInfo = shallowRef<PlaybackAudioInfo>();

/** 只有引擎和音源能力变化更新，歌词时钟不进入设置的响应式依赖。 */
export const audioProcessingAvailable = shallowRef(false);
export const playbackCapabilities = shallowRef<EngineCapabilities>({
  supportsRate: true,
  supportsSinkId: false,
  supportsEqualizer: false,
  supportsSpectrum: false,
  supportsFade: false,
});
