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
      "@/core/playback/audioManager": {
        default: { equalizerResponse: shallowRef(), equalizerSampleRate },
        audioProcessingAvailable: processing,
      },
      "@/stores": { useStatusStore: () => state },
      "@/core/playback/player": { usePlayer: () => player },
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

it("offers nine graphic presets in order and applies their exact gains", async () => {
  const expectedPresets = [
    ["flat", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
    ["fullbass", [5.5, 4.25, 3.5, 2.5, 1.25, 0, 0, 0, 0, 0]],
    ["deepBass", [5.5, 7, 7.5, 4, 0.75, 0, 0, 0, 0, 0]],
    ["vocal", [-1.5, -3, -3, 1.5, 3.75, 3.75, 3, 1.5, 0, -1.5]],
    ["pop", [-1.5, 0, 0, 2, 4, 4, 2, 0, -1, -1.5]],
    ["rock", [4, 4.5, 3, 1.5, -0.5, -1, 0.5, 2.5, 3.5, 4.5]],
    ["electronic", [4.25, 3.75, 1.25, 0, -2.25, 2.25, 0.75, 1.25, 4, 4.75]],
    ["dance", [3.5, 6.5, 5, 0, 2, 3.75, 5.25, 4.5, 3.5, 1.5]],
    ["classical", [3.75, 4.25, 3, 2.5, -1.5, -1.5, 0, 2.25, 3.25, 3.75]],
  ] as const;
  state.eqEnabled = processing.value = true;
  state.eqPreamp = -2.5;
  const host = mount();
  const tags = () => host.all().filter(({ tag }) => tag === "NTag");
  expect(tags().map(({ children }) => children[0]?.text)).toEqual([
    ...expectedPresets.map(([key]) => `equalizer.${key}`),
    "equalizer.custom",
  ]);

  for (const [key, gains] of expectedPresets) {
    const text = `equalizer.${key}`;
    const preset = tags().find(({ children }) => children[0]?.text === text);
    if (!preset) throw new Error(`Missing graphic preset: ${key}`);
    emitHostEvent(preset, "onClick");
    await flushSfcHost();
    expect(tags().find(({ props }) => props.type === "primary")?.children[0]?.text).toBe(text);
    expect(state.eqPreset).toBe(key);
    expect(state.eqBands).toEqual(gains);
    expect(state.eqPreamp).toBe(-2.5);
  }
  expect(player.syncEqualizer).toHaveBeenCalledTimes(expectedPresets.length);

  const gains = state.eqBands;
  const custom = tags().find(({ children }) => children[0]?.text === "equalizer.custom");
  if (!custom) throw new Error("Missing Custom option");
  emitHostEvent(custom, "onClick");
  await flushSfcHost();
  expect(state.eqPreset).toBe("custom");
  expect(state.eqBands).toBe(gains);
  expect(state.eqPreamp).toBe(-2.5);
  expect(tags().find(({ props }) => props.type === "primary")?.children[0]?.text).toBe(
    "equalizer.custom",
  );
  expect(player.syncEqualizer).toHaveBeenCalledTimes(expectedPresets.length);
});

it.each([
  ["club", [0, 0, 8, 5.6, 5.6, 5.6, 3.2, 0, 0, 0]],
  ["fullbass", [-8, 9.6, 9.6, 5.6, 1.6, -4, -8, -10.4, -11.2, -11.2]],
])(
  "shows the saved legacy %s curve as custom until a new preset is selected",
  async (key, gains) => {
    state.eqEnabled = processing.value = true;
    state.eqPreset = key;
    state.eqBands = [...gains];
    state.eqPreamp = -3.5;
    const host = mount();
    const tags = () => host.all().filter(({ tag }) => tag === "NTag");
    const custom = tags().find(({ props }) => props.type === "primary");
    expect(custom?.children[0]?.text).toBe("equalizer.custom");
    expect(tags().filter(({ props }) => typeof props.onClick === "function")).toHaveLength(10);
    expect(state.eqPreset).toBe(key);
    expect(state.eqBands).toEqual(gains);
    expect(state.eqPreamp).toBe(-3.5);
    expect(player.syncEqualizer).not.toHaveBeenCalled();

    const bass = tags().find(({ children }) => children[0]?.text === "equalizer.fullbass");
    if (!bass) throw new Error("Missing Bass Boost preset");
    emitHostEvent(bass, "onClick");
    await flushSfcHost();
    expect(tags()).toHaveLength(10);
    expect(state.eqPreset).toBe("fullbass");
    expect(state.eqBands).toEqual([5.5, 4.25, 3.5, 2.5, 1.25, 0, 0, 0, 0, 0]);
    expect(state.eqPreamp).toBe(-3.5);
    expect(player.syncEqualizer).toHaveBeenCalledOnce();

    state.eqPreamp = -1;
    const rock = tags().find(({ children }) => children[0]?.text === "equalizer.rock");
    if (!rock) throw new Error("Missing Rock preset");
    emitHostEvent(rock, "onClick");
    await flushSfcHost();

    const restore = tags().find(({ children }) => children[0]?.text === "equalizer.custom");
    if (!restore) throw new Error("Missing Custom option");
    emitHostEvent(restore, "onClick");
    await flushSfcHost();
    expect(state.eqPreset).toBe("custom");
    expect(state.eqBands).toEqual(gains);
    expect(state.eqPreamp).toBe(-3.5);
    expect(player.syncEqualizer).toHaveBeenCalledTimes(3);
  },
);

it("resets and stores a flat custom curve, including its preamp", async () => {
  state.eqEnabled = processing.value = true;
  const host = mount();
  const findControl = (text: string) =>
    host.all().find(({ children }) => children[0]?.text === text);
  const reset = () => findControl("equalizer.restore_flat");
  expect(reset()).toBeUndefined();

  state.$patch({ eqPreset: "custom", eqBands: [2, 0, 0, 0, 0, 0, 0, 0, 0, 0], eqPreamp: -3 });
  await flushSfcHost();
  const button = reset();
  if (!button) throw new Error("Missing Reset to flat button");
  expect(button.props.disabled).toBe(false);
  emitHostEvent(button, "onClick");
  await flushSfcHost();
  expect(state.eqPreset).toBe("custom");
  expect(state.eqBands).toEqual(Array(10).fill(0));
  expect(state.eqPreamp).toBe(0);
  expect(reset()?.props.disabled).toBe(true);
  expect(player.syncEqualizer).toHaveBeenCalledOnce();

  const bass = findControl("equalizer.fullbass");
  if (!bass) throw new Error("Missing Bass Boost preset");
  emitHostEvent(bass, "onClick");
  await flushSfcHost();
  expect(state.eqCustom).toEqual({ bands: Array(10).fill(0), preamp: 0 });
  expect(reset()).toBeUndefined();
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
