import type { PlatformAdapter } from "@/platform/types";
import type { SettingType } from "@/types/main";

export const settingCategories = {
  general: { label: "setting.general.general_setting", icon: "SettingsLine" },
  appearance: { label: "setting.appearance.appearance_setting", icon: "Palette" },
  play: { label: "setting.play.play_setting", icon: "Music" },
  lyrics: { label: "setting.lyrics.lyrics_setting", icon: "Lyrics" },
  keyboard: { label: "setting.shortcut.shortcut_setting", icon: "Keyboard" },
  local: { label: "setting.local.local_setting", icon: "Storage" },
  network: { label: "setting.network.network_and_connect", icon: "Link" },
  about: { label: "common.about", icon: "Info" },
} as const satisfies Record<SettingType, { label: string; icon: string }>;

const pageOrder: readonly SettingType[] = [
  "general",
  "appearance",
  "play",
  "lyrics",
  "keyboard",
  "local",
  "network",
  "about",
];
const modalOrder: readonly SettingType[] = [
  "general",
  "appearance",
  "play",
  "lyrics",
  "local",
  "keyboard",
  "network",
  "about",
];

export function getSettingCategories(
  entry: "page" | "modal",
  { kind, networkProxy }: Pick<PlatformAdapter, "kind" | "networkProxy">,
) {
  const order = entry === "page" ? pageOrder : modalOrder;
  return order.filter((key) => {
    if (key === "network") return Boolean(networkProxy);
    if (key === "local" || (key === "keyboard" && entry === "page")) return kind === "mygo";
    return true;
  });
}
