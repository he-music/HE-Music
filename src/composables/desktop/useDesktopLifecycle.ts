import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
  type Ref,
} from "vue";
import { useI18n } from "vue-i18n";
import { useSettingStore, useStatusStore } from "@/stores";
import { platform } from "@/platform";
import type { CloseResolution, LifecycleConfig } from "@/platform/mygo.bindings";
import { createShellShortcutSession } from "./shellShortcuts";
import { createShellSystemMediaSession } from "./shellSystemMedia";
import { createFilesSession } from "@/platform/filesSession";
import { blockLocalAudio } from "@/platform/localAudioSession";
import { createShellDesktopLyricsSession } from "./shellDesktopLyrics";
import { desktopLyricsSession } from "@/platform/desktopLyrics/desktopLyricsSession";
import { createShellUpdatesSession } from "./shellUpdates";
import { installApplicationQuitHandler } from "@/platform/applicationQuit";
import { createShellTraySession } from "./shellTray";
import { createShellLocalArtworkSession } from "./shellLocalArtwork";
import { createShellProtocolSession } from "./shellProtocols";
import { createShellTaskbarSession } from "./shellTaskbar";
import { WindowAppearanceSession } from "@/platform/windowAppearance";
import { LinuxGraphicsSession } from "@/platform/linuxGraphics";
import { createMygoDownloadResolver } from "@/utils/localDownloadResolver";
import { createShellControlSession } from "./shellControl";
import {
  appearanceThemeColorKey,
  appearanceThemeSourceKey,
} from "@/composables/appearanceThemeSource";
import { miniPlayerSession } from "@/platform/miniPlayerSession";
// Serialize shell replacements so an old teardown cannot revoke a newly mounted owner.
let shellTransition: Promise<void> = Promise.resolve();

export function useDesktopLifecycle(ui: {
  showCloseModal: Ref<boolean>;
  rememberNotAsk: Ref<boolean>;
}) {
  const lifecycle = platform.lifecycle;
  const appearanceThemeColor = inject(appearanceThemeColorKey, undefined);
  const shortcuts = createShellShortcutSession();
  const media = platform.lifecycle ? createShellSystemMediaSession() : undefined;
  const files = lifecycle
    ? createFilesSession(platform.files, {
        blockAudio: blockLocalAudio,
        resolveURL: createMygoDownloadResolver(),
      })
    : undefined;
  const lyrics = lifecycle
    ? createShellDesktopLyricsSession(() => appearanceThemeColor?.value)
    : undefined;
  const artwork = lifecycle ? createShellLocalArtworkSession() : undefined;
  const protocols = lifecycle ? createShellProtocolSession(platform.protocols) : undefined;
  const taskbar = lifecycle ? createShellTaskbarSession(platform.taskbar) : undefined;
  const control = lifecycle ? createShellControlSession(platform.playbackControl) : undefined;
  const appearance =
    lifecycle && platform.windowAppearance
      ? new WindowAppearanceSession(platform.windowAppearance)
      : undefined;
  const graphics =
    lifecycle && platform.kind === "mygo" && platform.os === "linux" && platform.linuxGraphics
      ? new LinuxGraphicsSession(platform.linuxGraphics)
      : undefined;
  if (!lifecycle) {
    let disposed = false;
    onMounted(() => {
      shellTransition = shellTransition.then(async () => {
        if (!disposed) await shortcuts?.start();
      });
    });
    onBeforeUnmount(() => {
      disposed = true;
      const cleanup = shortcuts?.dispose();
      shellTransition = shellTransition.then(async () => {
        await cleanup;
      });
    });
    return { resolveClose: async () => {} };
  }

  const setting = useSettingStore();
  const status = useStatusStore();
  const tray = createShellTraySession(lifecycle, {
    reportPlaybackFailure: (error) => {
      console.error("托盘播放操作失败", error);
      window.$message?.error(t("message.song_play_fail"));
    },
  });
  const updates = createShellUpdatesSession(() => setting.checkUpdateOnStart);
  const stopQuitHandler = installApplicationQuitHandler(() =>
    window.$message?.error(t("message.save_before_quit_failed")),
  );
  const { t, locale } = useI18n();
  let disposed = false;
  let requestId: number | null = null;
  let acknowledgement: Promise<void> = Promise.resolve();
  let syncingConfig = Promise.resolve();
  let stopConfig: (() => void) | undefined;
  const stops: Array<() => void> = [];
  if (lyrics) {
    stops.push(
      watch(
        () => {
          const session = desktopLyricsSession.value;
          return session?.ready.value === true && session.window.value?.visible === true;
        },
        (visible) => (status.showDesktopLyric = visible),
        { immediate: true, flush: "sync" },
      ),
    );
  }
  const subscriptions: Array<() => void> = [];
  const reportFailure = (error: unknown) => console.error("桌面生命周期操作失败", error);
  const appearanceThemeSource = inject(appearanceThemeSourceKey, undefined);
  const miniPlayer = shallowRef<typeof miniPlayerSession.value>();
  let trayEpoch = 0;
  const stopMiniPlayer = () => {
    miniPlayer.value?.dispose();
    if (miniPlayerSession.value === miniPlayer.value) miniPlayerSession.value = undefined;
    miniPlayer.value = undefined;
  };
  const config = computed<LifecycleConfig>(() => ({
    showCloseAppTip: setting.showCloseAppTip,
    closeAppMethod: setting.closeAppMethod === "hide" ? "hide" : "exit",
    language: locale.value,
    themeSource: appearanceThemeSource?.value ?? "system",
    miniPlayerAvailable: miniPlayer.value !== undefined,
    labels: {
      show: t("nav.show_main_window"),
      hide: t("nav.hide_main_window"),
      openMiniPlayer: t("miniPlayer.open"),
      closeMiniPlayer: t("miniPlayer.close"),
      showLyrics: t("nav.show_desktop_lyrics"),
      hideLyrics: t("nav.hide_desktop_lyrics"),
      lockLyrics: t("nav.lock_desktop_lyrics"),
      unlockLyrics: t("nav.unlock_desktop_lyrics"),
      settings: t("common.setting"),
      play: t("common.play"),
      pause: t("common.pause"),
      previous: t("common.play_prev"),
      next: t("common.play_next"),
      addToFavorites: t("common.add_to_favorites"),
      removeFromFavorites: t("common.remove_from_favorites"),
      repeat: t("common.play_mode_repeat"),
      repeatOnce: t("common.play_mode_repeat_once"),
      shuffle: t("common.play_mode_shuffle"),
      quit: t("nav.quit_app"),
    },
  }));

  const resolve = async (resolution: CloseResolution) => {
    const remember = ui.rememberNotAsk.value;
    const id = requestId;
    if (id === null || disposed) return;
    requestId = null;
    ui.showCloseModal.value = false;
    try {
      await acknowledgement;
      if (disposed) return;
      if (resolution !== "cancel" && remember) {
        setting.closeAppMethod = resolution;
        setting.showCloseAppTip = false;
        await nextTick();
      }
      await lifecycle.resolveClose(id, resolution);
    } catch (error) {
      reportFailure(error);
    }
  };

  onMounted(() => {
    shellTransition = shellTransition.then(async () => {
      if (disposed) return;
      try {
        subscriptions.push(
          lifecycle.onCloseRequested(({ requestId: id }) => {
            if (disposed || requestId !== null) return;
            requestId = id;
            ui.rememberNotAsk.value = false;
            ui.showCloseModal.value = true;
            acknowledgement = nextTick().then(async () => {
              if (disposed) return;
              await lifecycle.acknowledgeClose(id);
            });
            void acknowledgement.catch((error: unknown) => {
              if (requestId === id) {
                requestId = null;
                ui.showCloseModal.value = false;
              }
              reportFailure(error);
            });
          }),
          lifecycle.onTrayAction((request) => {
            if (request.action === "open-mini-player") {
              // 窗口操作只关联主壳会话，不受托盘歌曲快照更新影响。
              if (!disposed && trayEpoch > 0 && request.epoch === trayEpoch) {
                void miniPlayer.value?.open(setting.miniPlayerMinimizeMain === true);
              }
              return;
            }
            tray.handle(request);
          }),
        );
        const initialConfig = config.value;
        const nativeStatus = await lifecycle.ready(initialConfig);
        if (disposed) return;
        trayEpoch = nativeStatus.epoch;
        if (platform.kind === "mygo" && platform.miniPlayer) {
          try {
            const { createShellMiniPlayerSession } = await import("./shellMiniPlayer");
            if (disposed) return;
            miniPlayer.value = createShellMiniPlayerSession(
              platform.miniPlayer,
              () => ({
                language: locale.value,
                theme: appearanceThemeSource?.value ?? "system",
                themeColor: appearanceThemeColor?.value ?? "",
              }),
              (error) => {
                console.error("迷你播放器操作失败", error);
                window.$message?.error(t("miniPlayer.operation_failed"));
              },
            );
            miniPlayerSession.value = miniPlayer.value;
          } catch (error) {
            console.error("迷你播放器初始化失败", error);
          }
          if (disposed) return;
        }
        stopConfig = watch(
          config,
          (nextConfig) => {
            if (nextConfig === initialConfig) return;
            syncingConfig = syncingConfig
              .then(async () => {
                if (!disposed) await lifecycle.syncConfig(nextConfig);
              })
              .catch(reportFailure);
          },
          { immediate: true },
        );
        await syncingConfig;
        if (disposed) return;
        await tray.start(nativeStatus.epoch);
        void control
          ?.start()
          .catch((error: unknown) => console.error("HTTP 播放控制初始化失败", error));
        void protocols
          ?.start()
          .catch((error: unknown) => console.error("应用协议会话初始化失败", error));
        void taskbar
          ?.start()
          .catch((error: unknown) => console.error("任务栏会话初始化失败", error));
        void appearance
          ?.start()
          .catch((error: unknown) => console.error("窗口外观会话初始化失败", error));
        void graphics
          ?.start()
          .catch((error: unknown) => console.error("Linux 图形设置会话初始化失败", error));
        void updates
          ?.start()
          .catch((error: unknown) => console.error("应用更新会话初始化或检查失败", error));
        void files?.start();
        await shortcuts?.start();
        await media?.start();
        if (disposed) return;
        void lyrics
          ?.start()
          .catch((error: unknown) => console.error("桌面歌词会话初始化失败", error));
      } catch (error) {
        reportFailure(error);
        stopMiniPlayer();
        stopConfig?.();
        await syncingConfig;
        tray.dispose();
        artwork?.dispose();
        appearance?.dispose();
        graphics?.dispose();
        await control?.dispose().catch(reportFailure);
        await protocols?.dispose();
        await taskbar?.dispose();
        await updates?.dispose();
        await lyrics?.dispose();
        await files?.dispose();
        await media?.dispose();
        await shortcuts?.dispose();
        await lifecycle.teardown().catch(reportFailure);
        subscriptions.splice(0).forEach((stop) => stop());
      }
    });
  });
  stops.push(
    watch(ui.showCloseModal, (show) => {
      if (!show && requestId !== null) void resolve("cancel");
    }),
  );
  onBeforeUnmount(() => {
    disposed = true;
    stopMiniPlayer();
    stopConfig?.();
    stopQuitHandler();
    artwork?.dispose();
    appearance?.dispose();
    graphics?.dispose();
    const controlCleanup = control?.dispose().catch(reportFailure);
    const protocolsCleanup = protocols?.dispose();
    const taskbarCleanup = taskbar?.dispose();
    const updatesCleanup = updates?.dispose();
    const lyricsCleanup = lyrics?.dispose();
    const shortcutCleanup = shortcuts?.dispose();
    const mediaCleanup = media?.dispose();
    const filesCleanup = files?.dispose();
    tray.dispose();
    requestId = null;
    ui.showCloseModal.value = false;
    stops.splice(0).forEach((stop) => stop());
    shellTransition = shellTransition.then(async () => {
      await controlCleanup;
      await protocolsCleanup;
      await taskbarCleanup;
      await updatesCleanup;
      await lyricsCleanup;
      await shortcutCleanup;
      await mediaCleanup;
      await filesCleanup;
      await syncingConfig;
      await lifecycle.teardown().catch(reportFailure);
      subscriptions.splice(0).forEach((stop) => stop());
    });
  });
  return { resolveClose: (action: "hide" | "exit") => resolve(action) };
}
