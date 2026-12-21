import { AudioSampleSink } from "mediabunny";
import { analysisRate, openMixInput } from "./autoMixDecode";
import {
  LOCAL_MUSIC_SECONDS,
  MAX_TRIM_SECONDS,
  measureAutoMixEdge,
  mixMusicWindow,
  type AutoMixEdge,
  type AutoMixSide,
} from "./autoMixEdge";
import { measureAutoMixMusic } from "./autoMixMusic";
import {
  TRACK_ENERGY_MAX_SECONDS,
  buildTrackEnergy,
  buildTrackProfile,
  measureTrackChunk,
  type MixTrackProfile,
  type TrackEnergy,
} from "./autoMixTrack";

export interface MixTrackAnalysis {
  profile: MixTrackProfile;
  energy?: TrackEnergy;
  head?: AutoMixEdge;
  tail?: AutoMixEdge;
}

const windowSize = (MAX_TRIM_SECONDS + LOCAL_MUSIC_SECONDS) * analysisRate;

// 一次顺序解码。单声道块交给结构分析，多声道环形窗沿用首尾的功率与节拍测量。
export async function decodeMixTrack(
  url: string,
  mapOnly = false,
): Promise<MixTrackAnalysis | undefined> {
  const input = await openMixInput(url, "localTrack");
  if (!input) return;
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) return;
    const first = await track.getFirstTimestamp();
    const end = await track.getDurationFromMetadata();
    if (mapOnly && end !== null && end - first > TRACK_ENERGY_MAX_SECONDS) return;
    const channels = await track.getNumberOfChannels();
    const ring = Array.from({ length: channels }, () => new Float32Array(windowSize));
    const mono = new Float32Array(20 * analysisRate);
    const chunks: Float32Array[] = [];
    let count = 0;
    let head: AutoMixEdge | undefined;
    function measure(side: AutoMixSide) {
      const length = Math.min(count, windowSize);
      const buffer = {
        length,
        sampleRate: analysisRate,
        numberOfChannels: channels,
        getChannelData: (channel: number) => ring[channel],
      };
      const edge = measureAutoMixEdge(buffer, side, count / analysisRate);
      if (!edge) return;
      const { samples, offset } = mixMusicWindow(buffer, edge, side, LOCAL_MUSIC_SECONDS);
      return { ...edge, music: measureAutoMixMusic(samples, analysisRate, offset, side) };
    }
    let pcm = new Float32Array(0);
    let offset = 0;
    for await (const sample of new AudioSampleSink(track).samples()) {
      try {
        const frames = sample.numberOfFrames;
        if (sample.numberOfChannels !== channels) return;
        if (pcm.length < frames * channels) pcm = new Float32Array(frames * channels);
        sample.copyTo(pcm, { format: "f32", planeIndex: 0 });
        const ratio = sample.sampleRate / analysisRate;
        if (Math.abs(sample.timestamp - first - offset / analysisRate) > 0.1) return;
        const limit = Math.round(offset + frames / ratio);
        if (mapOnly && limit > TRACK_ENERGY_MAX_SECONDS * analysisRate) return;
        while (count < limit) {
          const a = Math.min(frames - 1, Math.max(0, Math.round((count - offset) * ratio)));
          const b = Math.min(frames, Math.max(a + 1, Math.round((count + 1 - offset) * ratio)));
          let sum = 0;
          for (let c = 0; c < channels; c++) {
            let value = 0;
            for (let j = a; j < b; j++) value += pcm[j * channels + c];
            value /= b - a;
            ring[c][count % windowSize] = value;
            sum += value;
          }
          mono[count % mono.length] = sum / channels;
          count++;
          if (count % mono.length === 0) chunks.push(measureTrackChunk(mono));
          if (count === windowSize) head = measure("head");
        }
        offset += frames / ratio;
      } finally {
        sample.close();
      }
    }
    const duration = count / analysisRate;
    if (!count || (end !== null && Math.abs(end - first - duration) > 0.5)) return;
    if (count < windowSize) head = measure("head");
    const start = count % windowSize;
    if (count > windowSize && start) {
      for (const channel of ring) {
        const prefix = channel.slice(0, start);
        channel.copyWithin(0, start);
        channel.set(prefix, windowSize - start);
      }
    }
    if (count % mono.length) chunks.push(measureTrackChunk(mono.subarray(0, count % mono.length)));
    const features = new Float32Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
    let position = 0;
    for (const chunk of chunks) {
      features.set(chunk, position);
      position += chunk.length;
    }
    return {
      profile: buildTrackProfile(features),
      ...(duration <= TRACK_ENERGY_MAX_SECONDS
        ? { energy: buildTrackEnergy(features, duration) }
        : {}),
      head: head && { ...head, duration },
      tail: measure("tail"),
    };
  } finally {
    input.dispose();
  }
}
