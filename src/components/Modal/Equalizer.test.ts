import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { shallowRef } from "vue";
import * as autoEq from "@/core/audio-player/autoEq";
import * as equalizer from "@/core/audio-player/equalizer";
import * as equalizerPresets from "@/core/audio-player/equalizerPresets";
import { useStatusStore } from "@/stores/status";
import { emitHostEvent, flushSfcHost, mountProductionSfc } from "@/test/productionSfc";

const processing = shallowRef(false);
const equalizerSampleRate = shallowRef<number>();
const previewEqualizer = vi.fn(equalizer.previewEqualizer);
const state = useStatusStore(createPinia());
const player = { syncEqualizer: vi.fn() };
let close: (() => void) | undefined;
function mount() {
  const host = mountProductionSfc(
    new URL("./Equalizer.vue", import.meta.url),
    {
      "@/core/audio-player/autoEq": autoEq,
      "@/core/audio-player/equalizer": { ...equalizer, previewEqualizer },
      "@/core/audio-player/equalizerPresets": equalizerPresets,
      "@/platform": { platform: { openExternal: vi.fn() } },
      "@/utils/audioManager": {
        default: { equalizerResponse: shallowRef(), equalizerSampleRate },
        audioProcessingAvailable: processing,
      },
      "@/stores": { useStatusStore: () => state },
      "@/utils/player": { usePlayer: () => player },
      "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
    },
    [
      "NFlex",
      "NAlert",
      "NTag",
      "NSwitch",
      "NSlider",
      "NRadioGroup",
      "NRadioButton",
      "NButton",
      "NText",
    ],
  );
  close = host.close;
  return host;
}
afterEach(() => {
  close?.();
  close = undefined;
  processing.value = false;
  equalizerSampleRate.value = undefined;
  state.$reset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it("the real EQ template explains a source restriction and enables controls when its graph becomes available", async () => {
  const host = mount();
  expect(host.all().some((target) => target.text.includes("mygo.audio.effects_unavailable"))).toBe(
    true,
  );
  expect(host.all().find((target) => target.tag === "NSwitch")?.props.disabled).toBe(true);
  processing.value = true;
  await flushSfcHost();
  const toggle = host.all().find((target) => target.tag === "NSwitch");
  if (!toggle) throw new Error("Missing equalizer switch");
  expect(toggle.props.disabled).toBe(false);
  emitHostEvent(toggle, "onUpdate:value", true);
  await flushSfcHost();
  expect(state.eqEnabled).toBe(true);
  expect(player.syncEqualizer).toHaveBeenCalledOnce();
  expect(
    host
      .all()
      .filter((target) => target.tag === "NSlider")
      .every((target) => target.props.disabled === false),
  ).toBe(true);
  processing.value = false;
  await flushSfcHost();
  expect(
    host
      .all()
      .filter((target) => target.tag === "NSlider")
      .every((target) => target.props.disabled === true),
  ).toBe(true);
  expect(state.eqEnabled).toBe(true);
  expect(player.syncEqualizer).toHaveBeenCalledOnce();
});

it("preserves saved legacy gains as custom until a VLC preset is selected", async () => {
  processing.value = true;
  state.eqEnabled = true;
  state.eqPreset = "dance";
  const savedGains = [1.5, 2.5, 1, -1, -1, -0.5, 0.5, 1, 1.5, 0.5];
  state.eqBands = savedGains;
  const host = mount();
  const selectedPreset = () =>
    host.all().find((target) => target.tag === "NTag" && target.props.type === "primary")
      ?.children[0]?.text;
  expect(selectedPreset()).toBe("equalizer.custom");
  expect(state.eqBands).toEqual(savedGains);
  expect(player.syncEqualizer).not.toHaveBeenCalled();

  const dance = host
    .all()
    .find((target) => target.tag === "NTag" && target.children[0]?.text === "equalizer.dance");
  if (!dance) throw new Error("Missing VLC Dance preset");
  emitHostEvent(dance, "onClick");
  await flushSfcHost();
  const gains = [9.6, 7.2, 2.4, 0, 0, -5.6, -7.2, -7.2, 0, 0];
  expect(selectedPreset()).toBe("equalizer.dance");
  expect(state.eqBands).toEqual(gains);
  expect(player.syncEqualizer).toHaveBeenCalledOnce();
});

it("applies and saves a manual preamp without changing the preset", async () => {
  state.eqEnabled = processing.value = true;
  state.eqPreset = "flat";
  const host = mount();
  const slider = host.all().find((target) => target.props["aria-label"] === "equalizer.preamp");
  if (!slider) throw new Error("Missing preamp slider");
  emitHostEvent(slider, "onUpdate:value", -2.5);
  await flushSfcHost();
  expect(state.eqPreamp).toBe(-2.5);
  expect(state.eqPreset).toBe("flat");
  expect(player.syncEqualizer).toHaveBeenCalledOnce();
});

it("recognizes the legacy all-zero acoustic preset as Flat", () => {
  state.eqPreset = "acoustic";
  const host = mount();
  expect(
    host.all().find((target) => target.tag === "NTag" && target.props.type === "primary")
      ?.children[0]?.text,
  ).toBe("equalizer.flat");
  expect(state.eqPreset).toBe("acoustic");
});

function chooseMode(host: ReturnType<typeof mount>, mode: "graphic" | "calibration") {
  const control = host.all().find((target) => target.tag === "NRadioGroup");
  if (!control) throw new Error("Missing EQ mode control");
  emitHostEvent(control, "onUpdate:value", mode);
  return flushSfcHost();
}

async function importText(host: ReturnType<typeof mount>, content: string) {
  class FileInput {
    files = [new File([content], "My Headphones ParametricEq.txt")];
    value = "My Headphones ParametricEq.txt";
  }
  vi.stubGlobal("HTMLInputElement", FileInput);
  const control = host.all().find((target) => target.tag === "input");
  if (!control) throw new Error("Missing EQ import input");
  emitHostEvent(control, "onChange", { target: new FileInput() });
  await flushSfcHost();
}

it("打开面板时，十段 EQ 和 AutoEq 预览都跟随滤镜输入采样率", async () => {
  processing.value = true;
  state.setEqBands([2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const host = mount();
  equalizerSampleRate.value = 44100;
  await flushSfcHost();
  expect(previewEqualizer).toHaveBeenLastCalledWith(equalizer.graphicEqualizerFilters([2]), 44100);
  await chooseMode(host, "calibration");
  await importText(host, "Preamp: -6.3 dB\nFilter 1: ON PK Fc 8445 Hz Gain 3.3 dB Q 1.61");
  equalizerSampleRate.value = 96000;
  await flushSfcHost();
  expect(previewEqualizer).toHaveBeenLastCalledWith(state.eqCalibration?.filters, 96000);
});

it.each([true, false])("applies a valid import without changing the %s switch", async (enabled) => {
  processing.value = true;
  state.eqEnabled = enabled;
  state.setEqBands([2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const host = mount();
  const hasImportHint = () => host.all().some(({ text }) => text.includes("equalizer.import_hint"));
  expect(hasImportHint()).toBe(false);
  await chooseMode(host, "calibration");
  expect(hasImportHint()).toBe(true);
  expect(host.all().some(({ text }) => text.includes("equalizer.import_file"))).toBe(true);
  expect(state.eqMode).toBe("graphic");
  expect(player.syncEqualizer).not.toHaveBeenCalled();

  await importText(host, "Preamp: -6.3 dB\nFilter 1: ON PK Fc 8445 Hz Gain 3.3 dB Q 1.61");
  expect(state.eqMode).toBe("calibration");
  expect(state.eqEnabled).toBe(enabled);
  expect(state.eqCalibration?.name).toBe("My Headphones");
  expect(hasImportHint()).toBe(false);
  expect(host.all().some(({ text }) => text.includes("My Headphones"))).toBe(true);
  expect(host.all().some(({ tag }) => tag === "NSlider")).toBe(false);
  expect(player.syncEqualizer).toHaveBeenCalledOnce();

  const profile = state.eqCalibration;
  await importText(host, "GraphicEQ: 20 0; 200 1");
  expect(state.eqCalibration).toBe(profile);
  expect(player.syncEqualizer).toHaveBeenCalledOnce();
  expect(host.all().some(({ props }) => props.role === "alert")).toBe(true);

  await chooseMode(host, "graphic");
  expect(state.eqBands[0]).toBe(2);
  expect(state.eqMode).toBe("graphic");
  await chooseMode(host, "calibration");
  expect(state.eqCalibration).toBe(profile);
  const remove = host
    .all()
    .find(
      ({ tag, children }) =>
        tag === "NButton" && children[0]?.text === "equalizer.remove_calibration",
    );
  if (!remove) throw new Error("Missing remove calibration button");
  emitHostEvent(remove, "onClick");
  await flushSfcHost();
  expect(state.eqMode).toBe("graphic");
  expect(state.eqCalibration).toBeNull();
  expect(state.eqBands[0]).toBe(2);
  expect(player.syncEqualizer).toHaveBeenCalledTimes(4);
});
