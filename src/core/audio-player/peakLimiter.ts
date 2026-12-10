export const peakLimiterCeilingDb = -1;
export const peakLimiterName = "he-look-ahead-limiter";

export interface GainReductionStats {
  readonly peakReductionDb: number;
  readonly fractionOver3Db: number;
  readonly activeFrames: number;
}

/** Real-time DSP, independent of the AudioWorklet host for deterministic testing. */
export class LookAheadLimiter {
  readonly latencyFrames: number;
  private readonly ceiling = 10 ** (peakLimiterCeilingDb / 20);
  private readonly release: number;
  private readonly peaks: Float64Array;
  private readonly indices: Float64Array;
  private readonly gainHistory: Float64Array;
  private channels: Float32Array[] = [];
  private frame = 0;
  private head = 0;
  private tail = 0;
  private envelope = 1;
  private sum = 0;
  private minGain = 1;
  private over3Db = 0;
  private activeFrames = 0;

  constructor(sampleRate: number) {
    this.latencyFrames = Math.max(1, Math.round(sampleRate * 0.005));
    const size = this.latencyFrames + 1;
    this.peaks = new Float64Array(size);
    this.indices = new Float64Array(size);
    this.gainHistory = new Float64Array(size);
    this.release = 1 - Math.exp(-1 / (0.08 * sampleRate));
    this.reset();
  }

  reset(): void {
    this.channels.forEach((channel) => channel.fill(0));
    this.gainHistory.fill(1);
    this.sum = this.gainHistory.length;
    this.frame = this.head = this.tail = 0;
    this.envelope = 1;
    this.takeStats();
  }

  process(input: readonly Float32Array[], output: readonly Float32Array[]): void {
    const frames = output[0]?.length ?? 0;
    const size = this.gainHistory.length;
    if (this.channels.length !== output.length) {
      this.channels = output.map(() => new Float32Array(size));
      this.reset();
    }

    for (let index = 0; index < frames; index++, this.frame++) {
      const slot = this.frame % size;
      const delayed = (slot + 1) % size;
      let peak = 0;
      let outputPeak = 0;
      for (let channel = 0; channel < output.length; channel++) {
        const sample = input[channel]?.[index] ?? 0;
        const value = Number.isFinite(sample) ? sample : 0;
        this.channels[channel][slot] = value;
        peak = Math.max(peak, Math.abs(value));
        outputPeak = Math.max(outputPeak, Math.abs(this.channels[channel][delayed]));
      }

      // Monotonic peak queue for the window ending at this input frame.
      while (this.head < this.tail && this.indices[this.head % size] <= this.frame - size)
        this.head++;
      while (this.head < this.tail && this.peaks[(this.tail - 1) % size] <= peak) this.tail--;
      this.peaks[this.tail % size] = peak;
      this.indices[this.tail % size] = this.frame;
      this.tail++;

      const required = Math.min(1, this.ceiling / this.peaks[this.head % size]);
      this.envelope = Math.min(required, this.envelope + (1 - this.envelope) * this.release);
      this.sum += this.envelope - this.gainHistory[slot];
      this.gainHistory[slot] = this.envelope;

      // Every averaged window contains the delayed frame, so attack is smooth without overshoot.
      // The extra bound only guards numerical error; it is a linked gain, not sample clipping.
      const gain = Math.min(1, this.sum / size, this.ceiling / outputPeak);
      for (let channel = 0; channel < output.length; channel++) {
        output[channel][index] = this.channels[channel][delayed] * gain;
      }
      if (outputPeak > 0.0001) {
        this.activeFrames++;
        this.minGain = Math.min(this.minGain, gain);
        if (gain < 0.7079457843841379) this.over3Db++;
      }
    }
  }

  takeStats(): GainReductionStats {
    const stats = {
      peakReductionDb: -20 * Math.log10(this.minGain) || 0,
      fractionOver3Db: this.activeFrames ? this.over3Db / this.activeFrames : 0,
      activeFrames: this.activeFrames,
    };
    this.minGain = 1;
    this.over3Db = this.activeFrames = 0;
    return stats;
  }
}
