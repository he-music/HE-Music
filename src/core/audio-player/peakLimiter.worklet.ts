import { LookAheadLimiter, peakLimiterName } from "./peakLimiter";

declare const sampleRate: number;
declare const AudioWorkletProcessor: new () => { readonly port: MessagePort };
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class PeakLimiterProcessor extends AudioWorkletProcessor {
  private readonly limiter = new LookAheadLimiter(sampleRate);
  private blocked = false;
  private frames = 0;

  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data !== "block" && data !== "resume") return;
      this.blocked = data === "block";
      this.limiter.reset();
      this.frames = 0;
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.blocked) return true;
    const output = outputs[0];
    this.limiter.process(inputs[0], output);
    this.frames += output[0]?.length ?? 0;
    if (this.frames >= sampleRate) {
      this.port.postMessage(this.limiter.takeStats());
      this.frames = 0;
    }
    return true;
  }
}

registerProcessor(peakLimiterName, PeakLimiterProcessor);
