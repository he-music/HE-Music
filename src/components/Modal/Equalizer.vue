<template>
  <n-flex class="equalizer" size="large" vertical>
    <n-alert v-if="!audioProcessingAvailable" :show-icon="false">{{
      t("mygo.audio.effects_unavailable")
    }}</n-alert>
    <div class="eq-toolbar">
      <n-radio-group :value="viewMode" :aria-label="t('equalizer.mode')" @update:value="selectMode">
        <n-radio-button value="graphic">{{ t("equalizer.graphic") }}</n-radio-button>
        <n-radio-button value="calibration">{{ t("equalizer.calibration") }}</n-radio-button>
      </n-radio-group>
      <n-switch
        :value="enabled"
        :round="false"
        :aria-label="t('equalizer.enabled')"
        :disabled="!audioProcessingAvailable"
        @update:value="setEnabled"
      />
    </div>

    <n-flex v-if="viewMode === 'graphic'" wrap :size="8" class="eq-presets">
      <n-tag
        v-for="{ key } in equalizerPresets"
        :key="key"
        :type="currentPreset === key ? 'primary' : 'default'"
        :bordered="currentPreset === key"
        :disabled="!enabled || !audioProcessingAvailable"
        round
        @click="applyPreset(key)"
      >
        {{ t(`equalizer.${key}`) }}
      </n-tag>
      <n-tag
        :type="currentPreset === 'custom' ? 'primary' : 'default'"
        :bordered="currentPreset === 'custom'"
        :disabled="!enabled || !audioProcessingAvailable"
        round
        @click="selectCustom"
      >
        {{ t("equalizer.custom") }}
      </n-tag>
    </n-flex>
    <template v-else>
      <input
        ref="calibrationFile"
        type="file"
        accept=".txt,text/plain"
        hidden
        @change="importFile"
      />
      <div v-if="calibration" class="eq-calibration-header">
        <strong :title="calibration.name">{{ calibration.name }}</strong>
        <span>{{ t("equalizer.preamp") }} {{ formatDb(calibration.preampDb) }}</span>
      </div>
      <n-text v-else :depth="3">{{ t("equalizer.import_hint") }}</n-text>
      <n-flex :size="8" align="center">
        <n-button
          :type="calibration ? 'default' : 'primary'"
          :loading="importing"
          @click="chooseFile"
        >
          {{ t(calibration ? "equalizer.replace_file" : "equalizer.import_file") }}
        </n-button>
        <n-button v-if="calibration" quaternary @click="removeCalibration">
          {{ t("equalizer.remove_calibration") }}
        </n-button>
        <n-button
          v-else
          text
          tag="a"
          :href="autoEqUrl"
          target="_blank"
          rel="noopener noreferrer"
          @click.prevent="openAutoEq"
        >
          {{ t("equalizer.open_autoeq") }}
        </n-button>
      </n-flex>
      <n-alert v-if="importError" type="error" :show-icon="false" role="alert">
        {{ importError }}
      </n-alert>
    </template>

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

    <n-flex
      v-if="viewMode === 'graphic' && currentPreset === 'custom'"
      justify="space-between"
      align="center"
    >
      <strong>{{ t("equalizer.manual_adjustment") }}</strong>
      <n-button
        quaternary
        size="small"
        :disabled="
          !enabled ||
          !audioProcessingAvailable ||
          (preampDb === 0 && bands.every((gain) => gain === 0))
        "
        @click="resetCustom"
      >
        {{ t("equalizer.restore_flat") }}
      </n-button>
    </n-flex>

    <div v-if="viewMode === 'graphic'" class="eq-preamp">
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

    <div v-if="viewMode === 'graphic'" class="eq-sliders">
      <div v-for="(freq, i) in freqLabels" :key="freq" class="eq-col">
        <div class="eq-freq">{{ freq }}</div>
        <n-slider
          :value="bands[i]"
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
import { autoEqMaxFileSize, parseAutoEq } from "@/core/audio-player/autoEq";
import {
  equalizerFrequencies,
  equalizerMaxBandGain,
  equalizerMaxFrequency,
  equalizerMaxPreamp,
  equalizerMinFrequency,
  clampEqualizerPreamp,
  graphicEqualizerFilters,
  previewEqualizer,
} from "@/core/audio-player/equalizer";
import { equalizerPresets } from "@/core/audio-player/equalizerPresets";
import { platform } from "@/platform";
import audioManager, { audioProcessingAvailable } from "@/core/playback/audioManager";
import { useStatusStore } from "@/stores";
import type { EqualizerMode } from "@/stores/status";
import { usePlayer } from "@/core/playback/player";
import { useI18n } from "vue-i18n";
import { computed, onBeforeUnmount, ref, watchPostEffect } from "vue";

const { t } = useI18n();
const player = usePlayer();
const statusStore = useStatusStore();

type PresetKey = (typeof equalizerPresets)[number]["key"];

// 频率文本
const freqLabels = equalizerFrequencies.map((f) => (f >= 1000 ? `${f / 1000}kHz` : `${f}Hz`));

const enabled = computed(() => statusStore.eqEnabled);
const preampDb = computed(() => clampEqualizerPreamp(statusStore.eqPreamp));
const viewMode = ref(statusStore.eqMode);
const calibration = computed(() => statusStore.eqCalibration);
const calibrationPreview = computed(() =>
  calibration.value
    ? previewEqualizer(calibration.value.filters, audioManager.equalizerSampleRate.value)
    : undefined,
);
const graphicPreview = computed(() =>
  audioProcessingAvailable.value
    ? previewEqualizer(graphicEqualizerFilters(bands.value), audioManager.equalizerSampleRate.value)
    : undefined,
);
const response = computed(() => {
  if (viewMode.value !== statusStore.eqMode) return;
  return (
    audioManager.equalizerResponse.value ??
    (viewMode.value === "calibration" ? calibrationPreview.value : graphicPreview.value)
  );
});
const responseCanvas = ref<HTMLCanvasElement>();
const calibrationFile = ref<HTMLInputElement>();
const importing = ref(false);
const importError = ref("");
const autoEqUrl = "https://autoeq.app/";
let importRevision = 0;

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
const flatBands = Array<number>(equalizerFrequencies.length).fill(0);
const bands = computed(() =>
  statusStore.eqBands.length === equalizerFrequencies.length ? statusStore.eqBands : flatBands,
);

// 保留用户已保存的频段；旧预设与新版不符时，作为自定义曲线显示。
const currentPreset = computed<PresetKey | "custom">(() => {
  const savedPresetKey = statusStore.eqPreset === "acoustic" ? "flat" : statusStore.eqPreset;
  return (
    equalizerPresets.find(
      (preset) =>
        preset.key === savedPresetKey && preset.bands.every((gain, i) => gain === bands.value[i]),
    )?.key ?? "custom"
  );
});

/** 格式化 dB 文本 */
const formatDb = (v: number) => `${v >= 0 ? "+" : ""}${v}dB`;

/**
 * 应用预设
 */
const applyPreset = (key: PresetKey) => {
  if (!enabled.value || !audioProcessingAvailable.value) return;
  const preset = equalizerPresets.find((preset) => preset.key === key);
  if (!preset) return;
  statusStore.$patch({
    eqPreset: key,
    eqBands: [...preset.bands],
    ...(currentPreset.value === "custom"
      ? { eqCustom: { bands: [...bands.value], preamp: preampDb.value } }
      : {}),
  });
  player.syncEqualizer();
};

const selectCustom = () => {
  if (!enabled.value || !audioProcessingAvailable.value || currentPreset.value === "custom") return;
  const saved = statusStore.eqCustom;
  if (!saved) {
    statusStore.setEqPreset("custom");
    return;
  }
  statusStore.$patch({
    eqPreset: "custom",
    eqBands: [...saved.bands],
    eqPreamp: clampEqualizerPreamp(saved.preamp),
    eqCustom: null,
  });
  player.syncEqualizer();
};

const onPreampChange = (value: number) => {
  statusStore.setEqPreamp(value);
  if (enabled.value) player.syncEqualizer();
};

const resetCustom = () => {
  statusStore.$patch({ eqPreset: "custom", eqBands: [...flatBands], eqPreamp: 0, eqCustom: null });
  player.syncEqualizer();
};

const setEnabled = (value: boolean) => {
  if (!audioProcessingAvailable.value) return;
  if (value && statusStore.eqMode === "graphic" && bands.value === flatBands)
    statusStore.setEqBands(flatBands);
  statusStore.setEqEnabled(value);
  player.syncEqualizer();
};

/**
 * 单段变更处理：实时更新 EQ
 */
const onBandChange = (index: number, value: number) => {
  const next = [...bands.value];
  next[index] = value;
  statusStore.$patch({ eqBands: next, eqPreset: "custom", eqCustom: null });
  if (enabled.value) player.syncEqualizer();
};

function selectMode(mode: EqualizerMode) {
  viewMode.value = mode;
  if (mode === statusStore.eqMode || (mode === "calibration" && !calibration.value)) return;
  statusStore.setEqMode(mode);
  player.syncEqualizer();
}

function chooseFile() {
  calibrationFile.value?.click();
}

async function importFile(event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const file = input.files?.[0];
  if (!file) return;
  input.value = "";
  const revision = ++importRevision;
  importError.value = "";
  importing.value = true;
  try {
    if (file.size > autoEqMaxFileSize) {
      importError.value = t("equalizer.import_error.too_large");
      return;
    }
    const content = await file.text();
    if (revision !== importRevision) return;
    const result = parseAutoEq(content, file.name);
    if ("error" in result) {
      const message = t("equalizer.import_error." + result.error);
      importError.value = result.line
        ? t("equalizer.import_error.line", { line: result.line, message })
        : message;
      return;
    }
    statusStore.setEqCalibration(result.profile);
    viewMode.value = "calibration";
    player.syncEqualizer();
  } catch {
    if (revision === importRevision) importError.value = t("equalizer.import_error.read_failed");
  } finally {
    if (revision === importRevision) importing.value = false;
  }
}

function removeCalibration() {
  ++importRevision;
  importing.value = false;
  importError.value = "";
  statusStore.setEqCalibration(null);
  viewMode.value = "graphic";
  player.syncEqualizer();
}

async function openAutoEq() {
  try {
    await platform.openExternal(autoEqUrl);
  } catch {
    window.$message.error(t("equalizer.open_autoeq_failed"));
  }
}

onBeforeUnmount(() => ++importRevision);
</script>

<style scoped lang="scss">
.equalizer {
  .eq-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
  }

  .eq-calibration-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;

    strong {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    span {
      flex-shrink: 0;
      font-size: 12px;
    }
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
