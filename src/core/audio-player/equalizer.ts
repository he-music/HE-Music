import type { AutoEqFilter } from "./autoEq";
import { makeCalibrationFilter, type EqualizerCalibration } from "./equalizerCalibration";

export const equalizerFrequencies = [
  31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;
export const equalizerMinFrequency = 20;
export const equalizerMaxFrequency = 20000;
export const equalizerMaxBandGain = 12;
export const equalizerMaxPreamp = 12;

// Approximate an octave-wide peaking band at low frequencies (RBJ/Web Audio Q).
export const equalizerQ = Math.SQRT2;
const transitionSeconds = 0.015;

export interface EqualizerResponse {
  readonly frequencies: Float32Array;
  readonly decibels: Float32Array;
}

export function clampEqualizerPreamp(value: number): number {
  return Number.isFinite(value)
    ? Math.max(-equalizerMaxPreamp, Math.min(equalizerMaxPreamp, value))
    : 0;
}

export function graphicEqualizerFilters(
  gains: readonly number[],
  { keepZeroBands = false } = {},
): AutoEqFilter[] {
  if (!gains.length) return [];
  const filters: AutoEqFilter[] = [];
  for (const [index, frequency] of equalizerFrequencies.entries()) {
    const gain = gains[index] ?? 0;
    if (!Number.isFinite(gain) || (!keepZeroBands && gain === 0)) continue;
    filters.push({
      type: "PK",
      frequency,
      gain: Math.max(-equalizerMaxBandGain, Math.min(equalizerMaxBandGain, gain)),
      q: equalizerQ,
    });
  }
  return filters;
}

function sampleFrequencies(nyquist: number, extra: readonly number[]) {
  const max = Math.min(equalizerMaxFrequency, nyquist);
  const samples = Array.from({ length: 512 }, (_, index) =>
    Math.min(nyquist, equalizerMinFrequency * (max / equalizerMinFrequency) ** (index / 511)),
  );
  samples.push(
    ...extra.filter((frequency) => frequency > equalizerMinFrequency && frequency < max),
  );
  return Float32Array.from(samples.sort((a, b) => a - b));
}

function createCalibrationNodes(context: BaseAudioContext, filters: readonly AutoEqFilter[]) {
  return filters
    .filter(({ frequency, gain }) => frequency < context.sampleRate / 2 && gain !== 0)
    .map((filter) => makeCalibrationFilter(context, filter));
}

function createCalibrationResponse(
  context: BaseAudioContext,
  filters: readonly AutoEqFilter[],
  nodes: ReturnType<typeof createCalibrationNodes>,
): EqualizerResponse {
  const frequencies = sampleFrequencies(
    context.sampleRate / 2,
    filters.map(({ frequency }) => frequency),
  );
  const decibels = new Float32Array(frequencies.length);
  const magnitudes = new Float32Array(frequencies.length);
  const phases = new Float32Array(frequencies.length);
  for (const node of nodes) {
    node.getFrequencyResponse(frequencies, magnitudes, phases);
    for (let index = 0; index < frequencies.length; index++) {
      decibels[index] += 20 * Math.log10(magnitudes[index]);
    }
  }
  return { frequencies, decibels };
}

/** 无实时播放图时按滤镜输入采样率预览，未载入音源或浏览器不支持时用 48 kHz。 */
export function previewEqualizer(
  filters: readonly AutoEqFilter[],
  sampleRate = 48000,
): EqualizerResponse | undefined {
  if (typeof OfflineAudioContext === "undefined") return;
  try {
    const context = new OfflineAudioContext(1, 1, sampleRate);
    return createCalibrationResponse(context, filters, createCalibrationNodes(context, filters));
  } catch {
    if (sampleRate !== 48000) return previewEqualizer(filters);
    return undefined;
  }
}

/** The meter uses the same native filter parameters at their settled target values. */
export function createEqualizer(
  context: BaseAudioContext,
  output: AudioNode,
  centers: readonly number[],
) {
  const input = context.createGain();
  const nyquist = context.sampleRate / 2;
  const frequencies = sampleFrequencies(nyquist, centers);
  const magnitudes = new Float32Array(frequencies.length);
  const phases = new Float32Array(frequencies.length);
  let filters: BiquadFilterNode[] = [];
  let gainTargets: number[] = [];
  let preampTarget = 0;
  let response: EqualizerResponse | undefined;
  let path: readonly AudioNode[] | undefined;
  let calibration: (EqualizerCalibration & { response: EqualizerResponse }) | undefined;

  function configure(filter: BiquadFilterNode, center: number, gain: number) {
    filter.type = "peaking";
    filter.frequency.value = Math.min(center, nyquist);
    filter.Q.value = equalizerQ;
    filter.gain.value = gain;
  }

  function disconnect() {
    if (!path) return;
    input.disconnect();
    path.forEach((node) => node.disconnect());
    path = undefined;
  }

  function connectPath(nodes: readonly AudioNode[]) {
    disconnect();
    path = nodes;
    try {
      let tail: AudioNode = input;
      for (const node of nodes) {
        tail.connect(node);
        tail = node;
      }
      tail.connect(output);
    } catch (error) {
      disconnect();
      throw error;
    }
  }

  function reset() {
    // 跳播后重新创建滤波器，不保留上一个播放位置的滤波历史。
    if (calibration) {
      if (calibration.enabled)
        connectPath(createCalibrationNodes(context, calibration.profile.filters));
      return;
    }
    filters = centers.map((center, index) => {
      const filter = context.createBiquadFilter();
      configure(filter, center, gainTargets[index] ?? 0);
      return filter;
    });
    connectPath(filters);
  }

  function ramp(param: AudioParam, value: number) {
    const now = context.currentTime;
    param.cancelScheduledValues(now);
    param.setTargetAtTime(value, now, transitionSeconds);
  }

  const meter = resetAndCreateMeter();

  function resetAndCreateMeter() {
    reset();
    try {
      return context.createBiquadFilter();
    } catch (error) {
      disconnect();
      throw error;
    }
  }
  return {
    input,
    get filters(): readonly BiquadFilterNode[] {
      return filters;
    },
    apply(
      gains: readonly number[],
      preampDb: number,
      nextCalibration?: EqualizerCalibration,
    ): EqualizerResponse {
      const hasResponse = response !== undefined || calibration !== undefined;
      if (nextCalibration) {
        preampDb = nextCalibration.enabled ? nextCalibration.profile.preampDb : 0;
        if (
          calibration?.profile !== nextCalibration.profile ||
          calibration.enabled !== nextCalibration.enabled
        ) {
          const cached =
            calibration?.profile === nextCalibration.profile ? calibration.response : undefined;
          const nodes =
            nextCalibration.enabled || !cached
              ? createCalibrationNodes(context, nextCalibration.profile.filters)
              : [];
          const curve =
            cached ?? createCalibrationResponse(context, nextCalibration.profile.filters, nodes);
          connectPath(nextCalibration.enabled ? nodes : []);
          calibration = { ...nextCalibration, response: curve };
          filters = [];
        }
      } else if (calibration) {
        calibration = undefined;
        reset();
      }
      if (preampDb !== preampTarget) {
        const amplitude = 10 ** (preampDb / 20);
        if (hasResponse) ramp(input.gain, amplitude);
        else input.gain.value = amplitude;
        preampTarget = preampDb;
      }
      if (calibration) return calibration.response;

      const next = centers.map((center, index) => (center < nyquist ? (gains[index] ?? 0) : 0));
      if (response && next.every((gain, index) => gain === gainTargets[index])) return response;

      const decibels = new Float32Array(frequencies.length);
      filters.forEach((filter, index) => {
        const gain = next[index];
        if (!response) filter.gain.value = gain;
        else if (gain !== gainTargets[index]) ramp(filter.gain, gain);
        if (gain === 0) return;
        configure(meter, centers[index], gain);
        meter.getFrequencyResponse(frequencies, magnitudes, phases);
        for (let sample = 0; sample < frequencies.length; sample++) {
          decibels[sample] += 20 * Math.log10(magnitudes[sample]);
        }
      });
      gainTargets = next;
      response = { frequencies, decibels };
      return response;
    },
    reset,
    disconnect,
  };
}
