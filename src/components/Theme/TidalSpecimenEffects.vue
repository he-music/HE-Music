<template>
  <div
    v-show="!showFullPlayer"
    class="tidal-specimen-effects"
    :class="{ 'is-suspended': isSuspended }"
    aria-hidden="true"
  >
    <TidalCabinetMotion />
    <div class="specimen-stage" :class="{ 'is-awake': playStatus }">
      <svg class="specimen-cradle" viewBox="0 0 900 720" fill="none">
        <path class="cradle-rib cradle-rib-upper" d="M 225 348 Q 291 238 391 239 T 590 200" />
        <path class="cradle-rib cradle-rib-lower" d="M 233 462 Q 311 524 390 530 T 553 503" />
      </svg>
      <div ref="turn" class="specimen-turn">
        <div class="specimen-drift">
          <div class="specimen-rig">
            <svg
              v-for="fin in fins"
              :key="fin.name"
              :class="['specimen-fin', fin.name]"
              viewBox="0 0 900 720"
            >
              <defs>
                <clipPath :id="clipId + fin.name"><path :d="fin.shape" /></clipPath>
              </defs>
              <g class="fin-breath">
                <image
                  :href="plates"
                  width="900"
                  height="720"
                  :clip-path="`url(#${clipId + fin.name})`"
                />
                <path v-if="fin.trace" class="fin-trace" :d="fin.trace" fill="none" />
              </g>
            </svg>
          </div>
        </div>
      </div>
      <svg class="specimen-release" viewBox="0 0 900 720" fill="none">
        <path
          class="release-upper"
          d="M 445 229 Q 512 233 585 196 T 808 57 M 596 196 Q 683 170 727 122"
        />
        <path
          class="release-lower"
          d="M 389 418 Q 335 501 224 544 M 478 444 Q 535 497 509 549 T 334 653"
        />
      </svg>
      <svg ref="echo" class="specimen-echo" viewBox="0 0 900 720" fill="none">
        <path d="M 143 467 Q 236 515 373 444 T 697 288" />
        <path d="M 167 482 Q 281 513 413 453 T 675 321" />
      </svg>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from "vue";
import { storeToRefs } from "pinia";
import { useDocumentVisibility, useMediaQuery } from "@vueuse/core";
import { useMusicStore, useStatusStore } from "@/stores";
import plates from "@/assets/skins/tidal-specimen-plates.webp";
import TidalCabinetMotion from "./TidalCabinetMotion.vue";

// 轮廓沿原画的折线分层，在根部重叠，避免张开时撕出接缝。
const fins = [
  {
    name: "fin-tail",
    shape:
      "M 314 262 C 399 215 464 238 527 286 Q 617 325 759 263 Q 753 331 752 398 C 759 448 724 474 679 523 Q 630 572 526 607 C 498 624 471 631 449 626 Q 415 624 382 641 L 300 673 Q 428 622 475 553 Q 507 507 445 487 Q 384 458 345 496 C 306 546 262 555 214 577 L 145 622 Q 226 563 256 537 Q 334 492 321 435 Q 286 355 314 262 Z",
    trace: "M 455 620 Q 513 619 557 590 T 665 531",
  },
  {
    name: "fin-left",
    shape:
      "M 36 363 Q 70 286 144 278 C 227 281 243 283 284 249 Q 336 210 438 218 Q 418 240 415 274 Q 433 346 472 412 Q 445 453 399 477 Q 345 546 291 580 Q 247 565 195 590 Q 224 559 280 532 C 349 479 325 449 266 411 Q 221 374 163 353 Q 103 307 75 320 Q 53 332 36 363 Z",
  },
  {
    name: "fin-crown",
    shape:
      "M 303 254 Q 347 221 396 217 C 475 215 496 241 591 184 Q 619 169 658 157 C 727 132 788 55 884 8 Q 832 38 805 121 Q 797 154 787 205 C 771 252 749 278 725 308 Q 681 353 600 368 Q 526 381 478 326 Q 425 287 387 285 Q 351 282 303 254 Z",
    trace: "M 646 169 Q 710 140 760 96 T 857 29",
  },
  {
    name: "fin-veil",
    shape:
      "M 303 256 Q 331 269 365 250 Q 387 231 404 228 Q 444 244 484 303 Q 524 355 573 399 C 623 451 628 514 587 550 Q 590 501 538 474 Q 486 447 431 439 Q 379 433 352 384 Q 327 327 303 256 Z",
  },
];

const clipId = useId();
const music = useMusicStore();
const { playStatus, showFullPlayer, showPlayBar } = storeToRefs(useStatusStore());
const turn = useTemplateRef("turn");
const echo = useTemplateRef("echo");
const visibility = useDocumentVisibility();
const isSuspended = computed(() => visibility.value === "hidden");
const calmDisplay = useMediaQuery(
  "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more)",
);
const canTurn = computed(
  () => showPlayBar.value && !showFullPlayer.value && !isSuspended.value && !calmDisplay.value,
);

watch(
  [() => music.playSong.id, () => music.playSong.platform, canTurn],
  ([id, platform, enabled], [previousId, previousPlatform], onCleanup) => {
    if (!enabled || !id || !previousId || (id === previousId && platform === previousPlatform))
      return;

    const fold = turn.value?.animate(
      [
        { transform: "none", easing: "cubic-bezier(.48,.08,.66,1)" },
        { transform: "rotateY(-32deg) rotateZ(-8deg) scaleX(.9)", offset: 0.29 },
        { transform: "rotateY(9deg) rotateZ(2deg)", offset: 0.61 },
        { transform: "none" },
      ],
      { duration: 740, easing: "ease-out" },
    );
    const wake = echo.value?.animate(
      [
        { opacity: 0, transform: "translate(0, -8px) scale(.91)" },
        { opacity: 0.76, offset: 0.34 },
        { opacity: 0, transform: "translate(-25px, 42px) scale(1.14)" },
      ],
      { duration: 680, easing: "ease-out" },
    );
    onCleanup(() => {
      fold?.cancel();
      wake?.cancel();
    });
  },
  { flush: "post" },
);
</script>

<style lang="scss" scoped>
.tidal-specimen-effects {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.tidal-specimen-effects.is-suspended :deep(*) {
  // 整个装饰层在后台暂停，包含由子组件定义的 animation 简写。
  animation-play-state: paused !important;
}

.specimen-stage {
  position: absolute;
  top: 47%;
  right: 2%;
  width: min(66vw, 96vh, 70rem);
  aspect-ratio: 5 / 4;
  transform: translateY(-50%);
  perspective: 1100px;

  @media (max-width: 600px) {
    top: 44%;
    right: -20%;
    width: min(130vw, 77vh);
    opacity: 0.77;
  }
}

.specimen-turn,
.specimen-drift,
.specimen-rig,
.specimen-echo,
.specimen-release,
.specimen-cradle,
.specimen-fin {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transform-origin: 43% 35%;
}

.specimen-rig {
  perspective: 1000px;
  perspective-origin: 43% 35%;
}

.specimen-fin {
  overflow: visible;
  transform: var(--fin-folded);
  backface-visibility: hidden;
}

.fin-tail {
  --fin-folded: rotateZ(29deg) rotateY(-62deg) scale(0.68, 0.62);
  --fin-open: rotateZ(-4deg) rotateY(-5deg);
  --fin-speed: 720ms;
  --fin-bend: 6deg;
  --fin-phase: -5s;
}

.fin-left {
  --fin-folded: rotateZ(-66deg) rotateY(-42deg) scale(0.73, 0.89);
  --fin-open: rotateZ(9deg) rotateY(-8deg);
  --fin-speed: 580ms;
  --fin-bend: -5deg;
  --fin-phase: -2s;
}

.fin-crown {
  --fin-folded: rotateZ(100deg) rotateY(57deg) scale(0.8, 0.81);
  --fin-open: rotateZ(-6deg) rotateY(9deg);
  --fin-speed: 610ms;
  --fin-bend: 4deg;
  --fin-phase: -1s;
}

.fin-veil {
  --fin-folded: rotateZ(-10deg) rotateY(29deg) scale(0.71, 0.92);
  --fin-open: rotateZ(3deg) rotateY(-12deg) scale(1.04);
  --fin-speed: 480ms;
  --fin-bend: -7deg;
  --fin-phase: -4s;
}

.fin-breath {
  transform-box: view-box;
  transform-origin: 43% 35%;
}

.fin-trace {
  stroke: rgb(255 224 218 / 90%);
  stroke-linecap: round;
  stroke-width: 1.55;
  stroke-dasharray: 20 9 6 5 2 165;
  opacity: 0;
}

.cradle-rib {
  stroke: rgb(247 214 222 / 44%);
  stroke-width: 1;
  stroke-dasharray: 16 11 2 7 3 12 120 4;
  transform-origin: 43% 50%;
  opacity: 0.38;
}

.cradle-rib-upper {
  --rib-release: translateY(-40px) rotate(-10deg) scale(1.19);
}

.cradle-rib-lower {
  --rib-release: translateY(24px) rotate(7deg) scale(1.18);
}

.specimen-echo {
  opacity: 0;
  stroke: rgb(244 217 235 / 66%);
  stroke-width: 1.25;
  stroke-dasharray: 4 8 148 9 2 6 210;
}

.specimen-release {
  stroke: rgb(255 229 215 / 82%);
  stroke-width: 1.35;
  stroke-dasharray: 14 4 175 10 2 6;

  path {
    opacity: 0;
    transform-origin: 43% 35%;
  }

  .release-upper {
    --release-start: rotate(24deg) scale(0.52);
    --release-end: translate(16px, -13px) scale(1.07);
  }

  .release-lower {
    --release-start: rotate(-16deg) scale(0.54);
    --release-end: translate(-12px, 24px) scale(1.09);
  }
}

.specimen-stage.is-awake {
  .specimen-fin {
    transform: var(--fin-open);
  }

  .cradle-rib {
    transform: var(--rib-release);
    opacity: 0.88;
  }
}

@keyframes shed-filament {
  from {
    opacity: 0;
    transform: var(--release-start);
  }
  32% {
    opacity: 0.95;
  }
  to {
    opacity: 0;
    transform: var(--release-end);
  }
}

@keyframes specimen-suspend {
  0%,
  100% {
    transform: translate3d(0, 10px, 0) rotate(1deg);
  }
  34% {
    transform: translate3d(-12px, -13px, 0) rotate(-1.6deg);
  }
  68% {
    transform: translate3d(5px, -8px, 0) rotate(-0.4deg);
  }
}

@keyframes specimen-breathe {
  0%,
  100% {
    transform: rotate(calc(var(--fin-bend) * -0.4)) scaleY(0.99);
  }
  44% {
    transform: rotate(var(--fin-bend)) scaleY(1.025);
  }
}

@keyframes specimen-gleam {
  0%,
  64%,
  90%,
  100% {
    opacity: 0;
  }
  76% {
    opacity: 0.72;
  }
}

@media (prefers-reduced-motion: no-preference) {
  // 待机、展翼与切歌分层，内层呼吸不会打断外层的操作反馈。
  .specimen-drift {
    animation: specimen-suspend 14s ease-in-out -3s infinite;
  }

  .fin-breath {
    animation: specimen-breathe 9s ease-in-out var(--fin-phase) infinite;
  }

  .fin-trace {
    animation: specimen-gleam 13s ease-in-out var(--fin-phase) infinite;
  }

  .specimen-rig {
    transition: transform 210ms cubic-bezier(0.2, 0.75, 0.25, 1);
  }

  :global(#app-layout:has(> .main-player.show .play-pause:active) .specimen-rig) {
    transform: translateY(8px) scale(0.96);
    transition-duration: 95ms;
  }

  .specimen-fin {
    // 状态反转交给 CSS transition，从当前姿态接续，不重播开场。
    transition: transform var(--fin-speed) cubic-bezier(0.28, 0.72, 0.24, 1);
  }

  .cradle-rib {
    transition:
      transform 490ms cubic-bezier(0.18, 0.75, 0.22, 1),
      opacity 300ms ease;
  }

  .specimen-stage.is-awake .specimen-release path {
    animation: shed-filament 970ms cubic-bezier(0.23, 0.73, 0.2, 1) both;
  }
}

@media (prefers-reduced-motion: reduce) {
  .specimen-stage .specimen-fin {
    transform: var(--fin-open);
  }

  .specimen-cradle,
  .specimen-echo,
  .specimen-release {
    display: none;
  }
}

@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
  .tidal-specimen-effects {
    display: none;
  }
}
</style>
