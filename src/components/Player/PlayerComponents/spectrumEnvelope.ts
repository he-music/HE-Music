const ATTACK_MS = 30;
const RELEASE_MS = 180;

/** 起势和回落按实际时间变化，不依赖绘制帧率。 */
export function followSpectrumLevel(current: number, target: number, elapsedMs: number): number {
  const timeConstant = target > current ? ATTACK_MS : RELEASE_MS;
  return target + (current - target) * Math.exp(-elapsedMs / timeConstant);
}
