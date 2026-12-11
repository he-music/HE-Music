import type { AutoEqFilter, AutoEqProfile } from "./autoEq";

export interface EqualizerCalibration {
  readonly profile: AutoEqProfile;
  readonly enabled: boolean;
}

export function makeCalibrationFilter(context: BaseAudioContext, filter: AutoEqFilter) {
  const { type, frequency, gain, q } = filter;
  if (type === "PK") {
    const node = context.createBiquadFilter();
    node.type = "peaking";
    node.frequency.value = frequency;
    node.gain.value = gain;
    node.Q.value = q;
    return node;
  }

  // Web Audio 的原生 shelf 忽略 Q；使用 RBJ shelf 系数保留 AutoEq 导出的 Q。
  const a = 10 ** (gain / 40);
  const w = (2 * Math.PI * frequency) / context.sampleRate;
  const c = Math.cos(w);
  const beta = (Math.sqrt(a) * Math.sin(w)) / q;
  const sum = a + 1;
  const difference = a - 1;
  const sign = type === "HSC" ? 1 : -1;
  return context.createIIRFilter(
    [
      a * (sum + sign * difference * c + beta),
      -2 * sign * a * (difference + sign * sum * c),
      a * (sum + sign * difference * c - beta),
    ],
    [
      sum - sign * difference * c + beta,
      2 * sign * (difference - sign * sum * c),
      sum - sign * difference * c - beta,
    ],
  );
}
