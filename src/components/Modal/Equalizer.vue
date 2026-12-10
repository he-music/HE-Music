<template>
  <n-flex class="equalizer" size="large" vertical>
    <n-alert :show-icon="false"> {{ t("common.experimental_function_tip") }} </n-alert>
    <n-alert v-if="!audioProcessingAvailable" :show-icon="false">{{
      t("mygo.audio.effects_unavailable")
    }}</n-alert>
    <div class="eq-toolbar">
      <n-flex wrap :size="8" class="eq-presets">
        <n-tag
          v-for="key in presetKeys"
          :key="key"
          :type="currentPreset === key ? 'primary' : 'default'"
          :bordered="currentPreset === key"
          :disabled="!enabled || !audioProcessingAvailable"
          round
          @click="applyPreset(key)"
        >
          {{ t(`equalizer.${key}`) }}
        </n-tag>
      </n-flex>
      <n-switch v-model:value="enabled" :round="false" :disabled="!audioProcessingAvailable" />
    </div>

    <figure v-if="response" class="eq-response">
      <canvas
        ref="responseCanvas"
        width="840"
        height="176"
        role="img"
        :aria-label="t('equalizer.frequency_response')"
      />
      <div class="eq-response-axis" aria-hidden="true">
        <span>20 Hz</span><span>200 Hz</span><span>2 kHz</span><span>20 kHz</span>
      </div>
    </figure>

    <div class="eq-preamp">
      <span>{{ t("equalizer.preamp") }}</span>
      <n-slider
        :aria-label="t('equalizer.preamp')"
        :value="preampDb"
        :min="-equalizerMaxPreamp"
        :max="equalizerMaxPreamp"
        :step="0.5"
        :disabled="!enabled || !audioProcessingAvailable"
        @update:value="onPreampChange"
      />
      <span>{{ formatDb(preampDb) }}</span>
    </div>

    <div class="eq-sliders">
      <div v-for="(freq, i) in freqLabels" :key="freq" class="eq-col">
        <div class="eq-freq">{{ freq }}</div>
        <n-slider
          v-model:value="bands[i]"
          :min="-equalizerMaxBandGain"
          :max="equalizerMaxBandGain"
          :step="0.1"
          :disabled="!enabled || !audioProcessingAvailable"
          vertical
          @update:value="onBandChange(i, $event)"
        />
        <div class="eq-value">{{ formatDb(bands[i]) }}</div>
      </div>
    </div>
  </n-flex>
</template>

<script setup lang="ts">
import {
  equalizerFrequencies,
  equalizerMaxBandGain,
  equalizerMaxFrequency,
  equalizerMaxPreamp,
  equalizerMinFrequency,
  clampEqualizerPreamp,
} from "@/core/audio-player/equalizer";
import { equalizerPresets } from "@/core/audio-player/equalizerPresets";
import audioManager, { audioProcessingAvailable } from "@/utils/audioManager";
import { useStatusStore } from "@/stores";
import { usePlayer } from "@/utils/player";
import { useI18n } from "vue-i18n";
import { watchPostEffect } from "vue";

const { t } = useI18n();
const player = usePlayer();
const statusStore = useStatusStore();

type PresetKey = (typeof equalizerPresets)[number]["key"] | "custom";
const presetKeys: readonly PresetKey[] = [...equalizerPresets.map(({ key }) => key), "custom"];

// 频率文本
const freqLabels = equalizerFrequencies.map((f) => (f >= 1000 ? `${f / 1000}kHz` : `${f}Hz`));

const enabled = ref<boolean>(statusStore.eqEnabled);
const preampDb = ref(clampEqualizerPreamp(statusStore.eqPreamp));
const response = audioManager.equalizerResponse;
const responseCanvas = ref<HTMLCanvasElement>();

watchPostEffect(() => {
  const canvas = responseCanvas.value;
  const curve = response.value;
  const context = canvas?.getContext("2d");
  if (!canvas || !curve || !context) return;

  const { width, height } = canvas;
  const padding = 8;
  const { decibels, frequencies } = curve;
  const x = (frequency: number) =>
    padding +
    ((width - padding * 2) * Math.log(frequency / equalizerMinFrequency)) /
      Math.log(equalizerMaxFrequency / equalizerMinFrequency);
  const range = Math.max(12, Math.ceil(Math.max(...decibels.map(Math.abs)) / 6) * 6);
  const y = (db: number) => height / 2 - (db / range) * (height / 2 - padding);

  context.clearRect(0, 0, width, height);
  context.strokeStyle = "currentColor";
  context.lineWidth = 2;
  context.globalAlpha = 0.22;
  context.beginPath();
  context.moveTo(padding, y(0));
  context.lineTo(width - padding, y(0));
  for (const frequency of [20, 200, 2000, 20000]) {
    context.moveTo(x(frequency), padding);
    context.lineTo(x(frequency), height - padding);
  }
  context.stroke();

  context.globalAlpha = 1;
  context.lineWidth = 4;
  context.lineJoin = "round";
  context.beginPath();
  context.moveTo(x(frequencies[0]), y(decibels[0]));
  for (let i = 1; i < frequencies.length; i++) {
    context.lineTo(x(frequencies[i]), y(decibels[i]));
  }
  context.stroke();
});

// 当前频段
const bands = ref<number[]>(
  statusStore.eqBands.length === equalizerFrequencies.length
    ? [...statusStore.eqBands]
    : Array<number>(equalizerFrequencies.length).fill(0),
);

// 保留用户已保存的频段；旧预设与新版不符时，作为自定义曲线显示。
const savedPresetKey = statusStore.eqPreset === "acoustic" ? "flat" : statusStore.eqPreset;
const currentPreset = ref<PresetKey>(
  equalizerPresets.find(
    (preset) =>
      preset.key === savedPresetKey && preset.bands.every((gain, i) => gain === bands.value[i]),
  )?.key ?? "custom",
);

/** 格式化 dB 文本 */
const formatDb = (v: number) => `${v >= 0 ? "+" : ""}${v}dB`;

/**
 * 应用预设
 */
const applyPreset = (key: PresetKey) => {
  if (!enabled.value || !audioProcessingAvailable.value) return;
  currentPreset.value = key;
  statusStore.setEqPreset(key);
  const preset = equalizerPresets.find((preset) => preset.key === key);
  if (!preset) return;
  bands.value = [...preset.bands];
  statusStore.setEqBands(bands.value);
  updateEq();
};

const updateEq = () => player.updateEq({ bands: bands.value, preampDb: preampDb.value });

const onPreampChange = (value: number) => {
  preampDb.value = clampEqualizerPreamp(value);
  statusStore.setEqPreamp(preampDb.value);
  if (enabled.value) updateEq();
};

/**
 * 根据当前开关状态应用/移除 EQ
 */
const applyEq = () => {
  if (!audioProcessingAvailable.value) return;
  statusStore.setEqEnabled(enabled.value);
  statusStore.setEqBands(bands.value);
  if (enabled.value) {
    player.enableEq({ bands: bands.value, preampDb: preampDb.value });
  } else {
    player.disableEq();
  }
};

/**
 * 单段变更处理：实时更新 EQ
 */
const onBandChange = (index: number, value: number) => {
  bands.value[index] = value;
  statusStore.setEqBands(bands.value);
  // 任何手动拖动都切换为自定义
  if (currentPreset.value !== "custom") {
    currentPreset.value = "custom";
    statusStore.setEqPreset("custom");
  }
  if (enabled.value) updateEq();
};

watch(enabled, () => applyEq());
</script>

<style scoped lang="scss">
.equalizer {
  .eq-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 8px;
  }

  .eq-response {
    margin: 0;
    padding: 6px 8px;
    border: 1px solid var(--n-border-color, rgb(127 127 127 / 24%));
    border-radius: 8px;

    canvas {
      display: block;
      width: 100%;
      height: 88px;
    }

    .eq-response-axis {
      display: flex;
      justify-content: space-between;
    }

    .eq-response-axis {
      font-size: 12px;
      opacity: 0.8;
    }
  }
  .eq-preamp {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) 6ch;
    align-items: center;
    gap: 12px;
    font-size: 12px;

    span:last-child {
      text-align: right;
      white-space: nowrap;
    }
  }
  .eq-sliders {
    display: grid;
    grid-template-columns: repeat(10, minmax(38px, 1fr));
    gap: clamp(4px, 1vw, 12px);
    overflow-x: auto;
    margin-top: 20px;
    .eq-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      .eq-freq {
        height: 20px;
        font-size: 12px;
        opacity: 0.75;
        margin-bottom: 6px;
      }
      :deep(.n-slider) {
        height: 160px;
      }
      .eq-value {
        text-align: center;
        margin-top: 6px;
        font-size: 12px;
        opacity: 0.8;
        white-space: nowrap;
      }
    }
  }
}
</style>
