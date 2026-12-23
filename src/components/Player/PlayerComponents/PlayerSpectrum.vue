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

const props = withDefaults(
  defineProps<{
    show: boolean;
    nativeBands?: boolean;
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

const drawSpectrum = () => {
  const ctx = context.value;
  if (!ctx) return;

  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const data = player.getSpectrumData(spectrumBuffer);
  if (data.length) spectrumBuffer = data;
  ctx.clearRect(0, 0, width, height);
  const firstBin = props.nativeBands ? 0 : 10;
  const barCount = props.nativeBands ? data.length : Math.ceil((data.length - firstBin) / 2.5);
  if (barCount <= 0) return;

  const step = width / barCount / 2;
  const barWidth = step - Math.min(3, step / 2);
  const center = width / 2;
  const radius = Math.max(0, props.radius);
  ctx.fillStyle = props.color;
  ctx.beginPath();
  for (let i = 0; i < barCount; i++) {
    const barHeight = (data[firstBin + i] / 255) * height;
    if (barHeight === 0) continue;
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
