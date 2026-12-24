import { useSettingStore } from "@/stores";
import { SettingConfig } from "@/types/settings";
import { platform } from "@/platform";
import { useMygoNetworkProxySettings } from "./networkProxy";

export const useNetworkSettings = (): SettingConfig => {
  const { networkProxy } = platform;
  if (!networkProxy) return { groups: [] };

  const proxy = useMygoNetworkProxySettings(networkProxy, useSettingStore());
  return {
    groups: [proxy.group],
    onActivate: proxy.onActivate,
    onDeactivate: proxy.onDeactivate,
  };
};
