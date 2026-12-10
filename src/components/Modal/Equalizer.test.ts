import { afterEach, expect, it, vi } from "vitest";
import { reactive, shallowRef } from "vue";
import * as equalizer from "@/core/audio-player/equalizer";
import * as equalizerPresets from "@/core/audio-player/equalizerPresets";
import { emitHostEvent, flushSfcHost, mountProductionSfc } from "@/test/productionSfc";

const processing = shallowRef(false);
const state = reactive({
  eqEnabled: false,
  eqPreset: "custom",
  eqPreamp: 0,
  eqBands: Array<number>(10).fill(0),
  setEqEnabled: vi.fn((value: boolean) => {
    state.eqEnabled = value;
  }),
  setEqBands: vi.fn((bands: number[]) => {
    state.eqBands = bands;
  }),
  setEqPreset: vi.fn((value: string) => {
    state.eqPreset = value;
  }),
  setEqPreamp: vi.fn((value: number) => {
    state.eqPreamp = value;
  }),
});
const player = { enableEq: vi.fn(), disableEq: vi.fn(), updateEq: vi.fn() };
let close: (() => void) | undefined;
function mount() {
  const host = mountProductionSfc(
    new URL("./Equalizer.vue", import.meta.url),
    {
      "@/core/audio-player/equalizer": equalizer,
      "@/core/audio-player/equalizerPresets": equalizerPresets,
      "@/utils/audioManager": {
        default: { equalizerResponse: shallowRef() },
        audioProcessingAvailable: processing,
      },
      "@/stores": { useStatusStore: () => state },
      "@/utils/player": { usePlayer: () => player },
      "vue-i18n": { useI18n: () => ({ t: (key: string) => key }) },
    },
    ["NFlex", "NAlert", "NTag", "NSwitch", "NSlider"],
    'import { ref, watch } from "vue";',
  );
  close = host.close;
  return host;
}
afterEach(() => {
  close?.();
  close = undefined;
  processing.value = false;
  state.eqEnabled = false;
  state.eqPreset = "custom";
  state.eqPreamp = 0;
  state.eqBands = Array<number>(10).fill(0);
  vi.clearAllMocks();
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
  expect(player.enableEq).toHaveBeenCalledOnce();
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
  expect(player.disableEq).not.toHaveBeenCalled();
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
  expect(player.updateEq).not.toHaveBeenCalled();

  const dance = host
    .all()
    .find((target) => target.tag === "NTag" && target.children[0]?.text === "equalizer.dance");
  if (!dance) throw new Error("Missing VLC Dance preset");
  emitHostEvent(dance, "onClick");
  await flushSfcHost();
  const gains = [9.6, 7.2, 2.4, 0, 0, -5.6, -7.2, -7.2, 0, 0];
  expect(selectedPreset()).toBe("equalizer.dance");
  expect(state.eqBands).toEqual(gains);
  expect(player.updateEq).toHaveBeenCalledExactlyOnceWith({ bands: gains, preampDb: 0 });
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
  expect(player.updateEq).toHaveBeenCalledWith({ bands: state.eqBands, preampDb: -2.5 });
});

it("recognizes the legacy all-zero acoustic preset as Flat", () => {
  state.eqPreset = "acoustic";
  const host = mount();
  expect(
    host.all().find((target) => target.tag === "NTag" && target.props.type === "primary")
      ?.children[0]?.text,
  ).toBe("equalizer.flat");
  expect(state.setEqBands).not.toHaveBeenCalled();
});
