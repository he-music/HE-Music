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

/** The meter uses the same native filter parameters at their settled target values. */
export function createEqualizer(
  context: BaseAudioContext,
  output: AudioNode,
  centers: readonly number[],
) {
  const input = context.createGain();
  const nyquist = context.sampleRate / 2;
  const max = Math.min(equalizerMaxFrequency, nyquist);
  const samples = Array.from({ length: 512 }, (_, index) =>
    Math.min(nyquist, equalizerMinFrequency * (max / equalizerMinFrequency) ** (index / 511)),
  );
  samples.push(
    ...centers.filter((frequency) => frequency > equalizerMinFrequency && frequency < max),
  );
  const frequencies = Float32Array.from(samples.sort((a, b) => a - b));
  const magnitudes = new Float32Array(frequencies.length);
  const phases = new Float32Array(frequencies.length);
  let filters: BiquadFilterNode[] = [];
  let gainTargets: number[] = [];
  let preampTarget = 0;
  let response: EqualizerResponse | undefined;

  function configure(filter: BiquadFilterNode, center: number, gain: number) {
    filter.type = "peaking";
    filter.frequency.value = Math.min(center, nyquist);
    filter.Q.value = equalizerQ;
    filter.gain.value = gain;
  }

  function disconnect() {
    input.disconnect();
    filters.forEach((filter) => filter.disconnect());
  }

  function reset() {
    // Allocate fresh native sections on a discontinuity; never carry old IIR delay lines into a seek.
    if (filters.length) disconnect();
    let tail: AudioNode = input;
    filters = [];
    try {
      centers.forEach((center, index) => {
        const filter = context.createBiquadFilter();
        filters.push(filter);
        configure(filter, center, gainTargets[index] ?? 0);
        tail.connect(filter);
        tail = filter;
      });
      tail.connect(output);
    } catch (error) {
      disconnect();
      throw error;
    }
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
    apply(gains: readonly number[], preampDb: number): EqualizerResponse {
      const next = centers.map((center, index) => (center < nyquist ? (gains[index] ?? 0) : 0));
      if (preampDb !== preampTarget) {
        const amplitude = 10 ** (preampDb / 20);
        if (response) ramp(input.gain, amplitude);
        else input.gain.value = amplitude;
        preampTarget = preampDb;
      }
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
