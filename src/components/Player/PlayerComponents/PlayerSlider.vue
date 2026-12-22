<template>
  <n-slider
    v-model:value="sliderProgress"
    :step="0.01"
    :min="0"
    :max="statusStore.duration"
    :keyboard="false"
    :format-tooltip="formatTooltip"
    :tooltip="showTooltip && showSliderTooltip"
    :show-tooltip="showSliderTooltip"
    :class="['player-slider', { drag: isDragging, 'pointer-focus': pointerFocus }]"
    @mouseenter="showSliderTooltip = true"
    @mouseleave="showSliderTooltip = false"
    @pointerdown.capture="pointerFocus = true"
    @keydown.capture="pointerFocus = false"
    @focusin="rememberHandle"
    @focusout="forgetHandle"
    @dragstart="startDrag"
    @dragend="endDrag"
    @touchcancel="cancelDrag"
  >
    <template v-if="$slots.thumbDecoration || $slots.dragDecoration" #thumb>
      <div class="n-slider-handle" />
      <slot
        v-if="$slots.thumbDecoration"
        name="thumbDecoration"
        :dragging="isDragging"
        :has-progress="sliderProgress > 0 && statusStore.duration > 0"
      />
      <slot
        v-if="$slots.dragDecoration"
        name="dragDecoration"
        :active="isDragging && statusStore.duration > 0"
        :direction="dragDirection"
      />
    </template>
  </n-slider>
</template>

<script setup lang="ts">
import { useStatusStore } from "@/stores";
import { msToTime } from "@/utils/time";
import { usePlayer } from "@/core/playback/player";
import { useEventListener } from "@vueuse/core";

type DragDirection = -1 | 0 | 1;

withDefaults(defineProps<{ showTooltip?: boolean }>(), { showTooltip: true });
const slots = defineSlots<{
  thumbDecoration?(props: { dragging: boolean; hasProgress: boolean }): unknown;
  dragDecoration?(props: { active: boolean; direction: DragDirection }): unknown;
}>();

const player = usePlayer();
const statusStore = useStatusStore();

// 拖动时的临时值
const dragValue = ref(0);
const dragDirection = ref<DragDirection>(0);
// 是否拖动
const isDragging = ref(false);
let finishDrag: ReturnType<typeof player.beginProgressDrag> | undefined;
// 是否显示提示
const showSliderTooltip = ref(false);
const pointerFocus = ref(false);
let focusedHandle: HTMLElement | undefined;

const rememberHandle = ({ target }: FocusEvent) => {
  if (target instanceof HTMLElement && target.getAttribute("role") === "slider") {
    focusedHandle = target;
  }
};
const forgetHandle = () => {
  pointerFocus.value = false;
  focusedHandle = undefined;
};

// 节流处理点击/改变进度
const throttledSeek = useThrottleFn((value: number) => {
  player.setSeek(value);
}, 30);

// 实时进度
const sliderProgress = computed({
  // 获取进度
  get: () => (isDragging.value ? dragValue.value : statusStore.currentTime),
  // 设置进度
  set: (value) => {
    // 若为拖动中
    if (isDragging.value) {
      if (slots.dragDecoration && value !== dragValue.value) {
        dragDirection.value = value > dragValue.value ? 1 : -1;
      }
      dragValue.value = value;
      return;
    }
    // 结束或者为点击
    throttledSeek(value);
  },
});

// 开始拖拽
const startDrag = () => {
  isDragging.value = true;
  // 立即赋值当前时间
  dragValue.value = statusStore.currentTime;
  dragDirection.value = 0;
  finishDrag = player.beginProgressDrag();
};

const finishPointerDrag = (time?: number) => {
  isDragging.value = false;
  const finish = finishDrag;
  finishDrag = undefined;
  finish?.(time);
};

const endDrag = () => finishPointerDrag(dragValue.value);
const cancelDrag = () => {
  const handle = isDragging.value ? focusedHandle : undefined;
  showSliderTooltip.value = false;
  finishPointerDrag();
  // Naive UI 用滑块失焦结束拖动；先取消提交，避免失焦触发的 dragend 跳播。
  handle?.blur();
};
useEventListener(window, "blur", cancelDrag);
onBeforeUnmount(cancelDrag);

// 格式化提示
const formatTooltip = (value: number) => {
  return `${msToTime(value)} / ${msToTime(statusStore.duration)}`;
};
</script>

<style scoped lang="scss">
.player-slider {
  width: 100%;
  &:not(.drag) {
    :deep(.n-slider-rail) {
      .n-slider-rail__fill {
        transition: width 0.3s;
      }
      .n-slider-handle-wrapper {
        will-change: left;
        transition: left 0.3s;
      }
    }
  }
  :deep(.n-slider-handles) {
    .n-slider-handle {
      opacity: 0;
      transform: scale(0.6);
    }
  }
  &:hover,
  &.drag {
    :deep(.n-slider-handles) {
      .n-slider-handle {
        opacity: 1;
        transform: scale(1);
      }
    }
  }
}
</style>
