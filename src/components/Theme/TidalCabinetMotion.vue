<template>
  <div class="tidal-cabinet" aria-hidden="true">
    <svg class="side-vitrine" viewBox="0 0 220 174" fill="none">
      <defs>
        <linearGradient :id="vitrineId" x1=".15" x2=".85" y1="0" y2="1">
          <stop stop-color="#f8ddd9" stop-opacity=".58" />
          <stop offset=".55" stop-color="#b6aad8" stop-opacity=".23" />
          <stop offset="1" stop-color="#a3a8da" stop-opacity=".04" />
        </linearGradient>
      </defs>
      <path
        class="vitrine-etch"
        d="M 18 110 V 48 L 45 26 H 119 M 202 66 V 126 L 174 150 H 94 M 18 117 V 123 M 202 59 V 53 M 53 150 H 70 M 77 150 H 86"
      />
      <path class="vitrine-etch vitrine-axis" d="M 62 116 157 52 M 34 135 64 135 M 153 41 H 179" />
      <g :fill="`url(#${vitrineId})`" class="vitrine-film vitrine-film-upper">
        <path d="M 68 75 Q 92 46 153 50 L 171 67 Q 124 72 98 95Z" />
        <path fill="none" d="M 70 75 Q 113 63 153 50 M 112 67 98 95" />
      </g>
      <g :fill="`url(#${vitrineId})`" class="vitrine-film vitrine-film-middle">
        <path d="M 49 97 Q 80 68 143 71 L 167 91 Q 116 91 85 117Z" />
        <path fill="none" d="M 51 97 Q 88 83 143 71 M 101 82 85 117" />
      </g>
      <g :fill="`url(#${vitrineId})`" class="vitrine-film vitrine-film-lower">
        <path d="M 55 120 Q 83 91 130 93 L 150 110 Q 112 114 84 138Z" />
        <path fill="none" d="M 57 120 Q 95 102 130 93 M 88 106 84 138" />
      </g>
    </svg>

    <span v-for="shard in shards" :key="shard.name" :class="['sea-glass', shard.name]">
      <svg viewBox="0 0 64 64">
        <defs>
          <linearGradient :id="glassId + shard.name" x1="0" x2="1" y1="0" y2="1">
            <stop stop-color="#fff1db" stop-opacity=".86" />
            <stop offset=".46" stop-color="#d89fbb" stop-opacity=".21" />
            <stop offset=".79" stop-color="#b7c4f0" stop-opacity=".40" />
            <stop offset="1" stop-color="#e1d4f0" stop-opacity=".08" />
          </linearGradient>
        </defs>
        <path :d="shard.outline" :fill="`url(#${glassId + shard.name})`" class="glass-edge" />
        <path :d="shard.fold" fill="none" class="glass-fold" />
      </svg>
    </span>

    <span v-for="ray in rays" :key="ray.name" :class="['cabinet-ray', ray.name]">
      <svg viewBox="0 0 112 74" fill="none">
        <defs>
          <linearGradient :id="glassId + ray.name" x1="0" x2=".8" y1="0" y2="1">
            <stop stop-color="#fff5db" stop-opacity=".77" />
            <stop offset=".63" stop-color="#bfcaf1" stop-opacity=".38" />
            <stop offset="1" stop-color="#ac91cb" stop-opacity=".09" />
          </linearGradient>
        </defs>
        <path class="ray-tail" d="M 57 38 C 39 37 25 56 7 49 M 57 38 C 39 32 27 48 1 43" />
        <g :fill="`url(#${glassId + ray.name})`" class="ray-body">
          <path :d="ray.upper" class="ray-wing ray-wing-upper" />
          <path :d="ray.lower" class="ray-wing ray-wing-lower" />
          <path d="M 48 38 Q 67 26 103 29 Q 90 39 71 42 Q 60 43 48 38Z" />
        </g>
      </svg>
    </span>

    <div class="tide-gauge">
      <span class="gauge-scale" />
      <span class="gauge-carriage"><span class="gauge-pointer" /></span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useId } from "vue";

const glassId = useId();
const vitrineId = useId();
const shards = [
  {
    name: "glass-high",
    outline: "M 6 49 26 11 58 5 46 30 31 52 Z",
    fold: "M 9 47 37 21 55 7 M 37 21 31 50",
  },
  {
    name: "glass-near",
    outline: "M 8 17 31 7 55 26 38 54 20 57 Z",
    fold: "M 10 18 34 29 37 51 M 34 29 52 26",
  },
  {
    name: "glass-low",
    outline: "M 14 8 48 20 52 53 36 47 21 30 Z",
    fold: "M 16 10 32 27 49 50 M 32 27 46 21",
  },
];

const rays = [
  {
    name: "ray-wide",
    upper: "M 77 34 Q 53 32 23 5 Q 47 8 62 19 Q 74 24 82 34Z",
    lower: "M 82 37 Q 57 65 32 69 Q 41 51 53 44 Q 65 35 82 37Z",
  },
  {
    name: "ray-slim",
    upper: "M 76 36 Q 56 33 32 15 Q 54 14 65 20 Q 76 26 83 33Z",
    lower: "M 79 38 Q 61 51 42 59 Q 53 48 54 42 Q 66 38 79 38Z",
  },
];
</script>

<style lang="scss" scoped>
.tidal-cabinet {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.side-vitrine {
  position: absolute;
  bottom: max(92px, 10%);
  left: clamp(9px, 1.5vw, 30px);
  width: clamp(146px, 15.6vw, 250px);
  overflow: visible;
}

.vitrine-etch {
  stroke: rgb(228 196 229 / 48%);
  stroke-width: 1;
  stroke-linecap: round;
}

.vitrine-axis {
  stroke-dasharray: 2 6 14 6;
  opacity: 0.56;
}

.vitrine-film {
  stroke: rgb(244 214 232 / 59%);
  stroke-width: 0.86;
  stroke-linejoin: round;
  transform-origin: 50% 50%;
}

.vitrine-film-upper {
  --film-phase: -2s;
  --film-travel: -13px;
}

.vitrine-film-middle {
  --film-phase: -6s;
  --film-travel: -7px;
}

.vitrine-film-lower {
  --film-phase: -9s;
  --film-travel: -11px;
}

.sea-glass {
  position: absolute;
  width: var(--shard-size);
  aspect-ratio: 1;
  opacity: 0.62;

  svg {
    display: block;
    width: 100%;
    height: 100%;
    transform: var(--shard-rest);
  }
}

.glass-edge {
  stroke: rgb(242 204 222 / 56%);
  stroke-width: 1.2;
  stroke-linejoin: round;
}

.glass-fold {
  stroke: rgb(255 236 218 / 74%);
  stroke-width: 0.85;
  stroke-linecap: round;
}

.glass-high {
  top: 17%;
  right: 14%;
  --shard-size: clamp(24px, 3.1vw, 48px);
  --shard-x: -118%;
  --shard-y: 65%;
  --shard-life: 19s;
  --shard-delay: -3s;
  --shard-rest: rotateZ(14deg) rotateY(-18deg);
  --shard-tip: rotateZ(-18deg) rotateY(-59deg);
}

.glass-near {
  top: 52%;
  right: 32%;
  --shard-size: clamp(17px, 2.25vw, 34px);
  --shard-x: -125%;
  --shard-y: -122%;
  --shard-life: 24s;
  --shard-delay: -11s;
  --shard-rest: rotateZ(-26deg) rotateY(47deg);
  --shard-tip: rotateZ(4deg) rotateY(16deg);
}

.glass-low {
  right: 9%;
  bottom: 23%;
  --shard-size: clamp(32px, 3.4vw, 52px);
  --shard-x: 64%;
  --shard-y: -108%;
  --shard-life: 21s;
  --shard-delay: -6s;
  --shard-rest: rotateZ(9deg) rotateY(11deg);
  --shard-tip: rotateZ(44deg) rotateY(58deg);
}

.cabinet-ray {
  position: absolute;
  width: var(--ray-size);
  aspect-ratio: 112 / 74;
  opacity: 0.85;

  svg {
    display: block;
    width: 100%;
    height: 100%;
    scale: var(--ray-heading) 1;
    overflow: visible;
  }
}

.ray-wide {
  top: 13%;
  right: 22%;
  --ray-size: clamp(62px, 7.4vw, 118px);
  --ray-heading: 1;
  --ray-x: 75%;
  --ray-y: 29%;
  --ray-period: 22s;
  --ray-offset: -5s;
}

.ray-slim {
  bottom: 26%;
  left: clamp(76px, 13vw, 220px);
  --ray-size: clamp(48px, 5.7vw, 86px);
  --ray-heading: -1;
  --ray-x: -100%;
  --ray-y: -64%;
  --ray-period: 28s;
  --ray-offset: -10s;
}

.ray-body {
  stroke: rgb(235 223 248 / 68%);
  stroke-width: 0.8;
  stroke-linejoin: round;
}

.ray-tail {
  stroke: rgb(243 207 226 / 62%);
  stroke-width: 0.7;
  stroke-linecap: round;
}

.ray-wing {
  transform-origin: 60% 50%;
}

.tide-gauge {
  position: absolute;
  top: clamp(88px, 17%, 160px);
  right: 9px;
  width: 9px;
  height: min(30%, 15rem);
}

.gauge-scale {
  position: absolute;
  inset: 0;
  background:
    repeating-linear-gradient(to bottom, rgb(255 208 199 / 52%) 0 1px, transparent 1px 9px) right /
      3px 100% no-repeat,
    repeating-linear-gradient(to bottom, rgb(255 208 199 / 64%) 0 1px, transparent 1px 36px);
  mask-image: linear-gradient(transparent, black 15%, black 86%, transparent);
}

.gauge-carriage {
  position: absolute;
  top: 0;
  right: -2px;
  height: 100%;
  transform: translateY(38%);
}

.gauge-pointer {
  position: absolute;
  top: -3px;
  right: 0;
  width: 15px;
  height: 7px;
  background: #ffe1d1;
  clip-path: polygon(0 0, 34% 0, 58% 44%, 100% 44%, 100% 59%, 58% 59%, 34% 100%, 0 100%, 19% 50%);
}

@media (max-width: 600px) {
  .glass-near {
    display: none;
  }

  .glass-low {
    right: 8%;
  }

  .ray-wide {
    right: 23%;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .sea-glass {
    animation: glass-drift var(--shard-life) ease-in-out var(--shard-delay) infinite;

    svg {
      animation: glass-tumble var(--shard-life) ease-in-out var(--shard-delay) infinite;
    }
  }

  .vitrine-film {
    animation: vitrine-lift 12s ease-in-out var(--film-phase) infinite;
  }

  .gauge-carriage {
    animation: tide-depth 17s ease-in-out -4s infinite;
  }

  .cabinet-ray {
    animation: cabinet-glide var(--ray-period) ease-in-out var(--ray-offset) infinite;

    svg {
      animation: ray-bank var(--ray-period) ease-in-out var(--ray-offset) infinite;
    }
  }

  .ray-wing {
    animation: ray-fin 4.8s ease-in-out infinite;
  }

  .ray-wing-lower {
    animation-delay: -1.4s;
  }

  .ray-slim .ray-wing {
    animation-duration: 6.2s;
  }
}

@keyframes glass-drift {
  0%,
  100% {
    transform: translate3d(0, 0, 0);
    opacity: 0.62;
  }
  38% {
    transform: translate3d(var(--shard-x), var(--shard-y), 0);
    opacity: 0.88;
  }
  71% {
    transform: translate3d(calc(var(--shard-x) * 0.4), calc(var(--shard-y) * 1.12), 0);
    opacity: 0.5;
  }
}

@keyframes glass-tumble {
  0%,
  100% {
    transform: var(--shard-rest);
  }
  53% {
    transform: var(--shard-tip);
  }
}

@keyframes tide-depth {
  0%,
  100% {
    transform: translateY(19%);
  }
  44% {
    transform: translateY(81%);
  }
  62% {
    transform: translateY(76%);
  }
}

@keyframes vitrine-lift {
  0%,
  100% {
    transform: translate3d(0, 1px, 0) rotate(1deg);
    opacity: 0.63;
  }
  51% {
    transform: translate3d(3px, var(--film-travel), 0) rotate(-2deg);
    opacity: 0.95;
  }
}

@keyframes cabinet-glide {
  0%,
  100% {
    transform: translate3d(0, 0, 0) rotate(-4deg);
  }
  37% {
    transform: translate3d(var(--ray-x), var(--ray-y), 0) rotate(8deg);
  }
  73% {
    transform: translate3d(calc(var(--ray-x) * 0.56), calc(var(--ray-y) * 1.55), 0) rotate(3deg);
  }
}

@keyframes ray-fin {
  0%,
  100% {
    transform: scaleY(0.86);
  }
  43% {
    transform: scaleY(1.08);
  }
}

@keyframes ray-bank {
  0%,
  28%,
  94%,
  100% {
    transform: perspective(150px) rotateY(0deg);
  }
  48%,
  78% {
    transform: perspective(150px) rotateY(180deg);
  }
}
</style>
