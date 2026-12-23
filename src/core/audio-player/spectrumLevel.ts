export const SPECTRUM_MIN_DB = -90;
export const SPECTRUM_MAX_DB = -24;

/** 与 AnalyserNode 的字节频谱使用同一固定 dB 标尺。 */
export function spectrumMagnitudeToByte(magnitude: number): number {
  const db = 20 * Math.log10(magnitude);
  const level = (db - SPECTRUM_MIN_DB) / (SPECTRUM_MAX_DB - SPECTRUM_MIN_DB);
  return Math.floor(255 * Math.min(1, Math.max(0, level)));
}
