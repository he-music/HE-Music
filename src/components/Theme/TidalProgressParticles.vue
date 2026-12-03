<template>
  <span
    class="tidal-progress-particles"
    :class="{ active, 'is-suspended': visibility === 'hidden' }"
    aria-hidden="true"
  >
    <span
      v-for="(particle, index) in particles"
      :key="index"
      class="pearl-grain"
      :style="particle"
    />
  </span>
</template>

<script setup lang="ts">
import { useDocumentVisibility } from "@vueuse/core";

defineProps<{ active: boolean }>();

const visibility = useDocumentVisibility();

// 大颗粒贴着进度前端；细颗粒向后拉长，只在窄窄的高度内上浮。
const lanes = [
  { size: 11, reach: 26, start: 0, lift: 2, life: 690 },
  { size: 10, reach: 43, start: 3, lift: 5, life: 820 },
  { size: 9, reach: 57, start: 1, lift: 4, life: 975 },
  { size: 8, reach: 72, start: 4, lift: 6, life: 1020 },
  { size: 6.5, reach: 90, start: 1, lift: 5, life: 1160 },
  { size: 5.5, reach: 104, start: 4, lift: 7, life: 1230 },
  { size: 4.6, reach: 116, start: 2, lift: 8, life: 1340 },
  { size: 3.8, reach: 130, start: 5, lift: 9, life: 1430 },
];

const particles = lanes.flatMap(({ size, reach, start, lift, life }, lane) =>
  [0, 1, 2, 3].map((offset) => ({
    "--grain-size": `${size - offset * 0.55}px`,
    "--grain-start": `${start + offset * 0.7}px`,
    "--grain-reach": `${-reach - offset * 4.5}px`,
    "--grain-lift": `${-lift - offset * 0.85}px`,
    "--grain-life": `${life + offset * 70}ms`,
    "--grain-phase": `${-offset * (life / 4) - lane * 51}ms`,
  })),
);
</script>

<style lang="scss" scoped>
.tidal-progress-particles {
  display: none;
  position: absolute;
  right: 50%;
  bottom: calc(50% + var(--n-rail-height) / 2 + 2px);
  pointer-events: none;
}

@media (prefers-reduced-motion: no-preference) {
  .tidal-progress-particles {
    display: block;
    opacity: 0;
    transition: opacity 150ms ease-out;

    &.active {
      opacity: 1;
      transition: none;
    }

    &.active:not(.is-suspended) .pearl-grain {
      animation-play-state: running;
    }

    &.is-suspended {
      transition: none;
    }
  }

  .pearl-grain {
    position: absolute;
    right: 1px;
    bottom: var(--grain-start);
    width: var(--grain-size);
    aspect-ratio: 1;
    border-radius: 56% 44% 51% 38%;
    background: radial-gradient(
      circle at 34% 26%,
      #fff8df 8%,
      var(--pearl-tint, #ffc8b9) 48%,
      rgb(198 120 168 / 60%)
    );
    box-shadow: 0 0 4px rgb(255 175 210 / 35%);
    animation: tidal-grain-drift var(--grain-life) cubic-bezier(0.3, 0.22, 0.38, 1)
      var(--grain-phase) infinite paused;

    &:nth-child(4n + 2) {
      --pearl-tint: #e7b1f8;
    }

    &:nth-child(4n + 3) {
      --pearl-tint: #b9ceff;
    }
  }
}

@media (prefers-contrast: more), (prefers-reduced-transparency: reduce) {
  .tidal-progress-particles {
    display: none;
  }
}

@keyframes tidal-grain-drift {
  from {
    opacity: 0;
    transform: translate3d(-1px, 0, 0) scale(0.95);
  }
  9% {
    opacity: 0.98;
  }
  48% {
    opacity: 0.77;
  }
  to {
    opacity: 0;
    transform: translate3d(var(--grain-reach), var(--grain-lift), 0) scale(0.46);
  }
}
</style>
