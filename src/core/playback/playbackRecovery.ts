import { h, shallowRef } from "vue";
import type { DialogReactive } from "naive-ui";
import { t } from "@/i18n";
import type { AudioSourceInfo } from "@/core/audio-player/audioCapability";
import {
  PLAYBACK_ENGINE_ID,
  type PlaybackEngineId,
  type PlaybackError,
} from "@/core/audio-player/IPlaybackEngine";

interface PlaybackAttempt {
  src: string;
  autoPlay: boolean;
  seek: number;
  requestId: number;
  source?: AudioSourceInfo;
  canAutoPlay?: () => boolean;
}

export interface PlaybackRecoveryDependencies {
  audio: {
    readonly engineId: PlaybackEngineId;
    readonly error?: PlaybackError;
    getErrorCode(): number;
    pause(): Promise<void>;
  };
  isMygo(): boolean;
  getRequestId(): number;
  hasRadioOperation(): boolean;
  getAutoPlayOwner(): (() => boolean) | undefined;
  revokeAutoPlay(): void;
  getStatus(): { playStatus: boolean; playLoading: boolean; playQuality: string };
  getSong(): { id: string | number; platform: string } | null | undefined;
  canContinue(requestId: number): boolean;
  hasNextTrack(): boolean;
  reloadSource(): Promise<void>;
  getSeek(): number;
  getSongLogInfo(): string;
  logError(message: string, error: unknown): void;
  selectMpv(): void;
  initPlayer(
    autoPlay: boolean,
    seek: number,
    quality?: string,
    canAutoPlay?: () => boolean,
    preserveIntent?: boolean,
  ): Promise<void>;
  createPlayer(
    src: string,
    autoPlay: boolean,
    seek: number,
    canAutoPlay?: () => boolean,
    source?: AudioSourceInfo,
  ): Promise<void>;
  next(play?: boolean, auto?: boolean, canAutoPlay?: () => boolean): Promise<void>;
}

/** 只维护失败恢复；请求所有权和播放意图由 Player 提供。 */
export class PlaybackRecovery {
  private retryInfo = { songId: "", count: 0, total: 0 };
  private handledRequestId?: number;
  private readonly playbackAttempt = shallowRef<PlaybackAttempt>();
  private httpPlaybackDialog?: DialogReactive;
  private mpvPlaybackDialog?: DialogReactive;
  private mpvRetryRequestId?: number;
  private lastHttpRetrySrc = "";

  constructor(private readonly deps: PlaybackRecoveryDependencies) {}

  public recordAttempt(attempt: PlaybackAttempt): void {
    this.playbackAttempt.value = attempt;
  }

  public getCurrentSourceUrl(): string | undefined {
    const attempt = this.playbackAttempt.value;
    return attempt?.requestId === this.deps.getRequestId() ? attempt.src : undefined;
  }

  public updateAttemptIntent(autoPlay: boolean, canAutoPlay?: () => boolean): void {
    const attempt = this.playbackAttempt.value;
    if (!attempt) return;
    attempt.autoPlay = autoPlay;
    if (autoPlay) attempt.canAutoPlay = canAutoPlay;
  }

  public cancelAttemptAutoplay(requestId: number): void {
    const attempt = this.playbackAttempt.value;
    if (attempt?.requestId === requestId) attempt.autoPlay = false;
  }

  public clearAttempt(): void {
    this.playbackAttempt.value = undefined;
  }

  public closeHttpDialog(): void {
    this.httpPlaybackDialog?.destroy();
    this.httpPlaybackDialog = undefined;
  }

  public closeMpvDialog(): void {
    this.mpvPlaybackDialog?.destroy();
    this.mpvPlaybackDialog = undefined;
  }

  public resetBudget(): void {
    this.retryInfo = { songId: "", count: 0, total: 0 };
  }

  public handleMediaError(errorCode: number, errorMessage?: string): void {
    const requestId = this.deps.getRequestId();
    if (this.handledRequestId === requestId) return;
    const error = this.deps.audio.error;
    const native = this.deps.audio.engineId === PLAYBACK_ENGINE_ID.MPV;
    // libmpv 的 source/-13/-16 和浏览器的 code 4 都可能混入网络或配置问题。
    const mediaStatus =
      native && error?.kind === "network"
        ? /^HTTP (404|410) \(libmpv -?\d+\)$/.exec(error.message)?.[1]
        : undefined;
    const trackFailure = error?.kind === "decode" || !!mediaStatus;
    const message = errorMessage || t("message.song_play_fail");
    if (trackFailure && this.deps.canContinue(requestId) && this.deps.hasNextTrack()) {
      void this.handlePlaybackError(message, { trackFailure, refresh: mediaStatus === "404" });
      return;
    }
    if (
      !native &&
      error?.kind !== "device" &&
      error?.kind !== "engine" &&
      (this.offerHttpsRetry(errorCode) || this.offerMpvRetry(errorCode))
    )
      return;
    // 浏览器的网络错误仍可尝试刷新音源，但耗尽预算后必须保留当前曲目。
    const refresh = !native && errorCode === 2 && error?.kind === "network";
    void this.handlePlaybackError(message, { trackFailure, refresh });
  }
  /** 媒体错误只能提示兼容性可能性；由用户决定是否切换原生引擎重试。 */
  private offerMpvRetry(errorCode: number): boolean {
    const attempt = this.playbackAttempt.value;
    if (
      !this.deps.isMygo() ||
      this.deps.audio.engineId !== PLAYBACK_ENGINE_ID.WEB_AUDIO ||
      (errorCode !== 3 && errorCode !== 4) ||
      this.httpPlaybackDialog ||
      !attempt ||
      attempt.requestId !== this.deps.getRequestId() ||
      this.deps.audio.error?.kind === "device" ||
      this.deps.audio.error?.kind === "engine" ||
      this.deps.audio.error?.kind === "network"
    ) {
      return false;
    }
    if (this.mpvRetryRequestId === attempt.requestId) return true;
    this.mpvRetryRequestId = attempt.requestId;
    const status = this.deps.getStatus();
    status.playStatus = false;
    status.playLoading = false;
    void this.deps.audio.pause().catch((error: unknown) => this.deps.logError("暂停失败:", error));
    let settled = false;
    const isCurrent = () =>
      !settled &&
      attempt.requestId === this.deps.getRequestId() &&
      !this.deps.hasRadioOperation() &&
      this.deps.audio.engineId === PLAYBACK_ENGINE_ID.WEB_AUDIO;
    const dismiss = () => {
      if (!isCurrent()) return;
      settled = true;
      this.mpvPlaybackDialog = undefined;
      this.stop(t("message.song_play_fail"), false);
      attempt.autoPlay = false;
    };
    this.mpvPlaybackDialog = window.$dialog.warning({
      title: t("mygo.audio.compatibility_title"),
      content: t("mygo.audio.compatibility_hint"),
      positiveText: t("mygo.audio.switch_to_mpv"),
      negativeText: t("common.cancel"),
      onPositiveClick: async () => {
        if (!isCurrent()) return;
        settled = true;
        this.mpvPlaybackDialog = undefined;
        const seek = Math.max(attempt.seek, this.deps.getSeek());
        this.deps.selectMpv();
        const requestId = this.deps.getRequestId() + 1;
        try {
          await this.deps.initPlayer(
            true,
            seek,
            status.playQuality,
            this.deps.getAutoPlayOwner(),
            true,
          );
        } catch (error) {
          if (requestId !== this.deps.getRequestId()) return;
          this.deps.logError("切换 mpv 重试失败:", error);
          window.$message.error(t("mygo.audio.engine_change_failed"));
        }
      },
      onNegativeClick: dismiss,
      onClose: dismiss,
      onMaskClick: dismiss,
      onEsc: dismiss,
    });
    return true;
  }
  /** HTTP 地址失败时提供 HTTPS 排查入口；媒体错误码无法判断证书是否有效。 */
  private offerHttpsRetry(errorCode: number): boolean {
    const attempt = this.playbackAttempt.value;
    if (
      window.location.protocol !== "https:" ||
      (errorCode !== 2 && errorCode !== 4) ||
      !attempt ||
      attempt.requestId !== this.deps.getRequestId() ||
      !/^http:\/\//i.test(attempt.src)
    ) {
      return false;
    }
    if (this.httpPlaybackDialog) return true;
    if (this.lastHttpRetrySrc === attempt.src) return false;
    this.lastHttpRetrySrc = attempt.src;
    const httpsUrl = new URL(attempt.src);
    httpsUrl.protocol = "https:";
    const statusStore = this.deps.getStatus();
    const seek = Math.max(attempt.seek, this.deps.getSeek());
    statusStore.playLoading = false;
    statusStore.playStatus = false;
    let settled = false;
    const isCurrent = () =>
      !settled &&
      attempt.requestId === this.deps.getRequestId() &&
      !this.deps.hasRadioOperation() &&
      this.deps.audio.engineId === PLAYBACK_ENGINE_ID.WEB_AUDIO;
    const dismiss = () => {
      if (!isCurrent()) return;
      settled = true;
      this.httpPlaybackDialog = undefined;
      void this.handlePlaybackError(t("message.song_play_fail"));
    };
    this.httpPlaybackDialog = window.$dialog.warning({
      title: "音源 HTTPS 访问失败排查",
      content: () =>
        h("div", { style: { lineHeight: "1.6" } }, [
          h(
            "p",
            null,
            "当前 HTTP 音源加载失败，可能与 HTTPS 页面的安全限制有关，也可能是链接过期、网络或格式问题。",
          ),
          h(
            "p",
            null,
            "可打开 HTTPS 地址检查。仅在确认音源可信且浏览器允许时，手动处理证书提示，然后返回重试。服务端不支持 HTTPS 时，此操作无法解决。",
          ),
          h("p", null, "关闭此提示将继续原有播放错误处理。"),
        ]),
      positiveText: "打开 HTTPS 地址",
      negativeText: "返回后重试",
      onPositiveClick: () => {
        if (!isCurrent()) return;
        window.open(httpsUrl.href, "_blank", "noopener,noreferrer");
        return false;
      },
      onNegativeClick: () => {
        if (!isCurrent()) return;
        settled = true;
        this.httpPlaybackDialog = undefined;
        void this.deps
          .createPlayer(httpsUrl.href, attempt.autoPlay, seek, attempt.canAutoPlay, attempt.source)
          .catch((error: unknown) => {
            if (attempt.requestId !== this.deps.getRequestId()) return;
            this.deps.logError("HTTPS 重试播放失败:", error);
            // 媒体 error 事件负责普通错误；没有媒体错误码时补上恢复逻辑。
            if (this.deps.audio.getErrorCode() === 0)
              void this.handlePlaybackError(t("message.song_play_fail"));
          });
      },
      onClose: dismiss,
      onMaskClick: dismiss,
      onEsc: dismiss,
    });
    return true;
  }
  public handlePlayRejection(error: unknown): boolean {
    if (error instanceof Error && error.name === "NotAllowedError") {
      const status = this.deps.getStatus();
      status.playLoading = false;
      status.playStatus = false;
      window.$message.error(t("message.song_play_fail"));
      return true;
    }
    return this.offerMpvRetry(
      error instanceof Error && error.name === "NotSupportedError"
        ? 4
        : this.deps.audio.getErrorCode(),
    );
  }
  public async handlePlaybackError(
    message: string,
    { trackFailure = false, refresh = false } = {},
  ): Promise<void> {
    const requestId = this.deps.getRequestId();
    if (this.handledRequestId === requestId) return;
    this.handledRequestId = requestId;
    if (!this.deps.canContinue(requestId) || (!trackFailure && !refresh)) {
      this.stop(message);
      return;
    }
    const playSongData = this.deps.getSong();
    const currentSongId = `${playSongData?.id}-${playSongData?.platform}`;
    // 初始化/切换曲目时重置计数
    if (!this.retryInfo.songId || this.retryInfo.songId !== currentSongId) {
      this.retryInfo = { songId: currentSongId, count: 0, total: this.retryInfo.total };
    }
    this.retryInfo.count += 1;
    this.retryInfo.total += 1;

    console.log(
      `Playback retry: ${this.deps.getSongLogInfo()}; count=${this.retryInfo.count}, total=${this.retryInfo.total}`,
    );
    if (this.retryInfo.count >= 4 || this.retryInfo.total >= 15) {
      this.stop("播放错误次数过多，已停止播放");
      return;
    }
    if (refresh && this.retryInfo.count <= 2) {
      await this.deps.reloadSource();
      return;
    }
    if (trackFailure && this.deps.hasNextTrack()) {
      window.$message.error("当前歌曲播放失败，已跳至下一首");
      try {
        await this.deps.next(true, true, this.deps.getAutoPlayOwner());
      } catch (error) {
        if (requestId !== this.deps.getRequestId()) return;
        this.deps.logError("续播失败:", error);
        this.stop(message);
      }
    } else {
      this.stop(message);
    }
  }

  private stop(message: string, notify = true): void {
    this.deps.revokeAutoPlay();
    const status = this.deps.getStatus();
    status.playStatus = false;
    status.playLoading = false;
    void this.deps.audio.pause().catch((error: unknown) => this.deps.logError("暂停失败:", error));
    if (notify) window.$message.error(message);
  }
}
