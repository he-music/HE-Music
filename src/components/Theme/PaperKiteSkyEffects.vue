<template>
  <div
    class="paper-kite-sky"
    :class="{ 'is-suspended': suspended, 'is-covered': showFullPlayer }"
    aria-hidden="true"
  >
    <img class="cloud cloud-distant" :src="clouds" alt="" />
    <img class="cloud cloud-near" :src="clouds" alt="" />
    <div class="kite-stage">
      <div class="kite-flight">
        <div class="kite-bank">
          <div ref="gust" class="kite-gust">
            <svg class="kite-ribbons" viewBox="0 0 1000 491" fill="none">
              <path
                class="ribbon ribbon-blue"
                d="M 361 467 C 373 534 311 566 241 594 S 194 686 128 723 C 83 747 51 749 6 797 C 73 752 111 768 157 736 C 212 698 211 640 252 612 C 303 577 388 556 366 467 Z"
              />
              <path
                class="ribbon ribbon-ivory"
                d="M 634 467 C 669 521 618 547 576 581 S 533 657 466 700 C 542 673 552 620 590 590 S 673 528 639 467 Z"
              />
            </svg>
            <img class="kite-body" :src="kite" alt="" />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, useTemplateRef, watch } from "vue";
import { storeToRefs } from "pinia";
import { useDocumentVisibility, useMediaQuery } from "@vueuse/core";
import { useMusicStore, useStatusStore } from "@/stores";
import kite from "@/assets/skins/paper-kite-body.webp";
import clouds from "@/assets/skins/paper-kite-clouds.webp";

const music = useMusicStore();
const { showFullPlayer } = storeToRefs(useStatusStore());
const visibility = useDocumentVisibility();
const gust = useTemplateRef("gust");
const suspended = computed(() => showFullPlayer.value || visibility.value === "hidden");
const staticScene = useMediaQuery(
  "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more)",
);
const canFly = computed(() => !suspended.value && !staticScene.value);

// 单次迎风侧翻叠在原有航线上，不重新起飞，也不读取进度或歌词。
watch(
  [() => music.playSong.id, () => music.playSong.platform, canFly],
  ([id, platform, enabled], [previousId, previousPlatform, wasEnabled], onCleanup) => {
    if (!enabled || !wasEnabled || !id || !previousId) return;
    if (id === previousId && platform === previousPlatform) return;

    const turn = gust.value?.animate(
      [
        { transform: "none", easing: "cubic-bezier(.22,.67,.38,1)" },
        { transform: "rotateY(-18deg) rotateZ(-7deg) translateY(-3%)", offset: 0.35 },
        { transform: "rotateY(4deg) rotateZ(2deg)", offset: 0.75 },
        { transform: "none" },
      ],
      { duration: 780, easing: "ease-out" },
    );
    onCleanup(() => turn?.cancel());
  },
  { flush: "post" },
);
</script>

<style lang="scss" scoped>
.paper-kite-sky {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  mask-image: linear-gradient(90deg, transparent 32%, #000 72%);

  &.is-covered {
    visibility: hidden;
  }
}

.cloud,
.kite-stage {
  position: absolute;
  display: block;
  user-select: none;
}

.cloud-distant {
  top: 29%;
  right: -16%;
  width: min(65vw, 75rem);
  opacity: 0.28;
  transform: scaleX(-1);
}

.cloud-near {
  right: -5%;
  bottom: -9%;
  width: min(82vw, 94rem);
  opacity: 0.88;
}

.kite-stage {
  top: clamp(105px, 19%, 205px);
  right: clamp(28px, 9vw, 170px);
  width: min(32vw, 55vh, 34rem);
  perspective: 900px;
}

.kite-flight,
.kite-bank,
.kite-gust {
  transform-style: preserve-3d;
}

.kite-bank {
  transform: rotate(-20deg);
}

.kite-gust {
  position: relative;
}

.kite-body {
  position: relative;
  display: block;
  width: 100%;
}

.kite-ribbons {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.ribbon {
  transform-box: view-box;
}

.ribbon-blue {
  fill: #4c77b6;
  transform-origin: 36% 97.4%;
}

.ribbon-ivory {
  fill: #fff1d8;
  stroke: #d4bd95;
  stroke-width: 1.2;
  transform-origin: 64% 97.2%;
}

@media (max-width: 639px) {
  .paper-kite-sky {
    mask-image: linear-gradient(90deg, transparent 2%, #000 53%);
  }

  .kite-stage {
    top: 24%;
    right: 10%;
    width: min(48vw, 36vh);
  }

  .cloud-near {
    bottom: 7%;
    width: 108vw;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .paper-kite-sky:not(.is-suspended) {
    --kite-flight-state: running;
  }

  .cloud-distant {
    animation: far-cloud 54s ease-in-out -12s infinite alternate;
  }

  .cloud-near {
    animation: near-cloud 28s ease-in-out -9s infinite alternate;
  }

  .kite-flight {
    animation: kite-flight 16s infinite -3s;
  }

  .kite-bank {
    animation: kite-bank 16s infinite -3s;
  }

  .ribbon-blue {
    animation: ribbon-stream 4.2s ease-in-out -1.7s infinite alternate;
  }

  .ribbon-ivory {
    animation: ribbon-stream 3.6s ease-in-out -0.9s infinite alternate-reverse;
  }

  .cloud,
  .kite-flight,
  .kite-bank,
  .ribbon {
    animation-play-state: var(--kite-flight-state, paused);
  }
}

@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
  .paper-kite-sky {
    opacity: 0.2;
  }

  .cloud,
  .kite-flight,
  .kite-bank,
  .ribbon {
    animation: none;
  }
}

@keyframes far-cloud {
  from {
    transform: translateX(2%) scaleX(-1);
  }
  to {
    transform: translateX(-16%) scaleX(-1);
  }
}

@keyframes near-cloud {
  from {
    transform: translate(3%, 4%);
  }
  to {
    transform: translate(-13%, -5%);
  }
}

@keyframes kite-flight {
  0%,
  100% {
    transform: translate(0, 8%);
  }
  28% {
    transform: translate(-13%, -12%);
  }
  55% {
    transform: translate(9%, -25%);
  }
  81% {
    transform: translate(12%, 4%);
  }
}

@keyframes kite-bank {
  0%,
  100% {
    transform: rotate(-19deg) rotateY(7deg);
  }
  28% {
    transform: rotate(-30deg) rotateY(-13deg);
  }
  55% {
    transform: rotate(-14deg) rotateY(23deg);
  }
  81% {
    transform: rotate(-3deg) rotateY(-8deg);
  }
}

@keyframes ribbon-stream {
  from {
    transform: rotate(7deg) skewX(4deg) scaleY(0.83);
  }
  to {
    transform: rotate(-10deg) skewX(-8deg) scaleY(1.03);
  }
}
</style>
