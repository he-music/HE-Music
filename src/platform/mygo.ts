import { flushApplicationWrites } from "./applicationStorage";
import { shallowReactive } from "vue";
import { currentWindow, runtime } from "mygo-runtime";
import {
  DesktopLifecycle,
  PlaybackControl,
  DesktopLyrics,
  DesktopPlatform,
  GlobalShortcuts,
  SystemMedia,
  NativeFiles,
  Updates,
  SystemFonts,
  Protocols,
  Taskbar,
  NetworkProxy,
  NetworkGateway,
  WindowAppearanceService,
  LinuxGraphics,
  MpvPlayback,
  events,
} from "./mygo.bindings";
import { externalHttpURL, type PlatformAdapter } from "./types";
import { playbackShortcutActions } from "./shortcuts";
import { desktopLyricsSession } from "./desktopLyrics/desktopLyricsSession";
import { filesSession } from "./filesSession";
import { createSystemFontsProvider } from "./systemFonts";
import { createNetworkProxyProvider } from "./networkProxy";
import { createMpvPlaybackProvider } from "./mpvPlayback";
import { mygoMiniPlayer } from "./miniPlayer";

export function createMygoPlatform(): PlatformAdapter {
  const os = runtime().platform;
  const mpvPlayback = createMpvPlaybackProvider(MpvPlayback, (listener) =>
    events.desktopMpv.on(listener),
  );
  const capabilities = shallowReactive({
    windowControls: true,
    tray: false,
    get desktopLyrics() {
      return desktopLyricsSession.value?.ready.value === true;
    },
    get localMusic() {
      return filesSession.value?.ready.value === true;
    },
  });
  return {
    kind: "mygo",
    os: os === "darwin" || os === "win32" || os === "linux" ? os : "unknown",
    capabilities,
    miniPlayer: mygoMiniPlayer,
    files: NativeFiles,
    audioDrop: {
      open: DesktopLifecycle.openAudioFiles,
      take: DesktopLifecycle.takeAudioDrop,
      onDrop: (listener) => events.desktopAudioDrop.on(listener),
    },
    mpvPlayback,
    deviceName: DesktopPlatform.deviceName,
    preferencesReset: { reset: (mode) => DesktopPlatform.resetPreferences(mode) },
    playbackControl: {
      ...PlaybackControl,
      onCommand: (listener) => events.desktopControlCommand.on(listener),
    },
    systemFonts:
      os === "darwin" || os === "win32" || os === "linux"
        ? createSystemFontsProvider(SystemFonts)
        : undefined,
    protocols: {
      ...Protocols,
      onIntent: (listener) => events.desktopProtocolIntent.on(listener),
    },
    taskbar:
      os === "win32"
        ? {
            ...Taskbar,
            onCommand: (listener) => events.desktopTaskbarCommand.on(listener),
            onFailure: (listener) => events.desktopTaskbarFailure.on(listener),
          }
        : undefined,
    networkProxy: createNetworkProxyProvider(NetworkProxy),
    gateway: NetworkGateway,
    windowAppearance: WindowAppearanceService,
    fullscreen: {
      current: DesktopPlatform.isFullScreen,
      toggle: currentWindow.toggleFullScreen,
      exitIfActive: DesktopPlatform.exitFullScreenIfActive,
      onChange: (listener) => events.desktopWindowFullscreen.on(listener),
    },
    linuxGraphics: os === "linux" ? LinuxGraphics : undefined,
    updates: {
      ...Updates,
      onChange: (listener) => events.desktopUpdates.on(listener),
    },
    desktopLyrics: {
      ...DesktopLyrics,
      onWindow: (listener) => events.desktopLyricsWindow.on(listener),
      onSnapshot: (listener) => events.desktopLyricsSnapshot.on(listener),
      onClock: (listener) => events.desktopLyricsClock.on(listener),
      onCommand: (listener) => events.desktopLyricsCommand.on(listener),
    },
    systemMedia: {
      ...SystemMedia,
      onCommand: (listener) => events.desktopSystemMediaCommand.on(listener),
    },
    shortcuts: {
      ...GlobalShortcuts,
      actions: [...playbackShortcutActions, "toggleDesktopLyric"],
      replace: (generation, enabled, bindings) =>
        GlobalShortcuts.replace(generation, enabled, bindings),
      onAction: (listener) => events.desktopShortcutAction.on(listener),
    },
    lifecycle: {
      ...DesktopLifecycle,
      async quit() {
        await flushApplicationWrites();
        await DesktopLifecycle.quit();
      },
      async restart() {
        await flushApplicationWrites();
        await DesktopLifecycle.restart();
      },
      async resolveClose(requestId, resolution) {
        if (resolution !== "cancel") await flushApplicationWrites();
        await DesktopLifecycle.resolveClose(requestId, resolution);
      },
      async ready(config) {
        capabilities.tray = false;
        const status = await DesktopLifecycle.ready(config);
        capabilities.tray = status.trayAvailable;
        return status;
      },
      async teardown() {
        capabilities.tray = false;
        mpvPlayback.teardown();
        await DesktopLifecycle.teardown();
      },
      onCloseRequested: (listener) => events.desktopCloseRequested.on(listener),
      onTrayAction: (listener) => events.desktopTrayAction.on(listener),
    },
    window: {
      minimize: currentWindow.minimize,
      toggleMaximize: currentWindow.toggleMaximize,
      isMaximized: currentWindow.isMaximized,
      close: currentWindow.close,
      async reload() {
        await flushApplicationWrites();
        location.reload();
      },
      onMaximized: (listener) => events.desktopWindowMaximized.on(listener),
    },
    readClipboardText: DesktopPlatform.readClipboardText,
    openExternal: async (url) => DesktopPlatform.openExternal(externalHttpURL(url)),
  };
}
