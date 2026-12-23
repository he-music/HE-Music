<template>
  <div ref="container" :style="{ opacity: show ? '0.6' : '0.1' }" class="player-spectrum">
    <canvas ref="canvas" :width="canvasWidth" :height="height" class="spectrum-line" />
  </div>
</template>

<script setup lang="ts">
import { useStatusStore } from "@/stores/status";
import { usePlayer } from "@/core/playback/player";
import { useDocumentVisibility, useElementSize, useRafFn } from "@vueuse/core";
import { computed, onBeforeUnmount, useTemplateRef, watch } from "vue";
import { createSpectrumBands, getSpectrumBandPeak } from "./spectrumBands";
import { followSpectrumLevel } from "./spectrumEnvelope";

const props = withDefaults(
  defineProps<{
    show: boolean;
    height?: number;
    radius?: number;
    color?: string;
  }>(),
  { height: 80, radius: 2.5, color: "#efefef" },
);

const player = usePlayer();
const statusStore = useStatusStore();
const visibility = useDocumentVisibility();
const container = useTemplateRef<HTMLDivElement>("container");
const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const { width } = useElementSize(container);
const canvasWidth = computed(() => Math.min(1600, Math.floor(width.value)));
const context = computed(() => canvas.value?.getContext("2d"));
const canDraw = computed(
  () =>
    statusStore.showFullPlayer &&
    statusStore.playStatus &&
    visibility.value === "visible" &&
    canvasWidth.value > 0 &&
    props.height > 0 &&
    !!context.value,
);

let spectrumBuffer: Uint8Array<ArrayBuffer> | undefined;
let bandSampleRate = 0;
let bands: ReturnType<typeof createSpectrumBands> = [];
let levels = new Float32Array(0);

const drawSpectrum = ({ delta }: { delta: number }) => {
  const ctx = context.value;
  if (!ctx) return;

  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const data = player.getSpectrumData(spectrumBuffer);
  ctx.clearRect(0, 0, width, height);
  const sampleRate = player.spectrumSampleRate;
  if (!data.length || !sampleRate) {
    levels.fill(0);
    return;
  }
  if (bandSampleRate !== sampleRate || spectrumBuffer?.length !== data.length) {
    bands = createSpectrumBands(data.length, sampleRate);
    bandSampleRate = sampleRate;
    levels = new Float32Array(bands.length);
  }
  spectrumBuffer = data;
  const barCount = bands.length;
  if (barCount <= 0) return;

  const step = width / barCount / 2;
  const barWidth = step - Math.min(3, step / 2);
  const center = width / 2;
  const radius = Math.max(0, props.radius);
  ctx.fillStyle = props.color;
  ctx.beginPath();
  for (let i = 0; i < barCount; i++) {
    const target = getSpectrumBandPeak(data, bands[i]) / 255;
    const level = followSpectrumLevel(levels[i], target, delta);
    levels[i] = level;
    const barHeight = level * height;
    if (barHeight < 1) continue;
    const y = height - barHeight;
    ctx.roundRect(center + i * step, y, barWidth, barHeight, radius);
    ctx.roundRect(center - i * step - barWidth, y, barWidth, barHeight, radius);
  }
  ctx.fill();
};

const { pause, resume } = useRafFn(drawSpectrum, { immediate: false, fpsLimit: 30 });
watch(
  canDraw,
  (enabled, wasDrawing) => {
    player.setSpectrumDemand?.(enabled);
    if (enabled) {
      resume();
    } else {
      pause();
      levels.fill(0);
      const ctx = context.value;
      if (wasDrawing && ctx) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
  },
  { immediate: true, flush: "post" },
);
onBeforeUnmount(() => player.setSpectrumDemand?.(false));
</script>

<style lang="scss" scoped>
.player-spectrum {
  position: fixed;
  left: 0;
  bottom: 0;
  width: 100%;
  display: flex;
  flex-direction: row;
  justify-content: center;
  opacity: 0.6;
  z-index: -1;
  pointer-events: none;
  transition: opacity 0.3s;
  mask: linear-gradient(
    90deg,
    hsla(0, 0%, 100%, 0) 0,
    hsla(0, 0%, 100%, 0.6) 10%,
    #fff 15%,
    #fff 85%,
    hsla(0, 0%, 100%, 0.6) 90%,
    hsla(0, 0%, 100%, 0)
  );
  -webkit-mask: linear-gradient(
    90deg,
    hsla(0, 0%, 100%, 0) 0,
    hsla(0, 0%, 100%, 0.6) 10%,
    #fff 15%,
    #fff 85%,
    hsla(0, 0%, 100%, 0.6) 90%,
    hsla(0, 0%, 100%, 0)
  );
  .spectrum-line {
    mask: linear-gradient(
      90deg,
      hsla(0, 0%, 100%, 0) 0,
      hsla(0, 0%, 100%, 0.6) 5%,
      #fff 10%,
      #fff 90%,
      hsla(0, 0%, 100%, 0.6) 95%,
      hsla(0, 0%, 100%, 0)
    );
    -webkit-mask: linear-gradient(
      90deg,
      hsla(0, 0%, 100%, 0) 0,
      hsla(0, 0%, 100%, 0.6) 5%,
      #fff 10%,
      #fff 90%,
      hsla(0, 0%, 100%, 0.6) 95%,
      hsla(0, 0%, 100%, 0)
    );
  }
}
</style>
