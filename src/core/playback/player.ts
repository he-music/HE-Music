import { type PlayModeType } from "@/types/main";
import { cloneDeep } from "lodash-es";
import { useMusicStore, useStatusStore, useDataStore, useSettingStore } from "@/stores";
import { calculateProgress } from "@/utils/time";
import { shuffleArray } from "@/utils/helper";
import songManager from "./songManager";
import { isMygo } from "@/utils/env";
import { desktopLyricsSession } from "@/platform/desktopLyrics/desktopLyricsSession";
import { localResourceURL } from "@/platform/localResource";
import { droppedAudioURL, insertDroppedSongs } from "@/platform/droppedAudio";
import {
  localPlaybackAudioInfo,
  parseLocalPlaybackAudioInfo,
} from "@/core/audio-player/playbackAudioInfo";
import {
  localAudioBlocked,
  registerLocalAudioStopper,
  type LocalAudioBlockTarget,
} from "@/platform/localAudioSession";
import { localSongID, nativeLocalEntry } from "@/platform/library/localFilesSession";
import { cueRangeFor, type CueRange } from "@/platform/library/cueTracks";
import type { ScanEntry } from "@/platform/mygo.bindings";
import lyricManager from "./lyricManager";
import audioManager, { AudioEventType } from "./audioManager";
import { equalizerFrequencies } from "@/core/audio-player/equalizer";
import { getAutoMixStart, type AutoMixTransition } from "@/core/audio-player/autoMix";
import {
  dueMix,
  planMix,
  DEFAULT_OVERLAP,
  MAX_OVERLAP,
  MIN_OVERLAP,
} from "@/core/audio-player/autoMixPlanner";
import { MixTrackQueue } from "@/core/audio-player/autoMixTrackQueue";
import { mixProfile, untilMixAbort, vocalBounds } from "@/core/audio-player/autoMixProfile";
import { audioProcessingAvailable } from "@/core/audio-player/playbackCapabilities";
import type { AudioSourceInfo } from "@/core/audio-player/audioCapability";
import {
  PLAYBACK_ENGINE_ID,
  type PlaybackEngineId,
  type PlaybackError,
} from "@/core/audio-player/IPlaybackEngine";
import { filesSession } from "@/platform/filesSession";
import { selectPlaybackQuality } from "./playbackQuality";
import { songEqual } from "@/utils/song";
import { listRadioSongs } from "@/api/radio";
import { t } from "@/i18n";
import type { Link, SongInfo } from "@/types/main.hemusic";
import { AxiosError } from "axios";
import { createNativePlayModeCoordinator } from "./nativePlayMode";

import { PlaybackRecovery } from "./playbackRecovery";
import { BrowserMediaSession } from "./browserMediaSession";
import {
  downloadedPlaybackCandidates,
  resolveDownloadedPlayback,
  type DownloadedPlayback,
} from "@/platform/download/downloadedPlayback";

import { gatewayProxyUrl } from "@/platform/gateway";

class PlaybackOutputError extends Error {}
class PlaybackAddressError extends Error {}
type PlaybackReason = "continuation" | "quality-change" | "manual-retry";

interface CuePlayback {
  entry: ScanEntry;
  range: CueRange;
  seekTarget?: number;
  stoppedAtEnd: boolean;
}

const AUTO_MIX_PREPARE_MS = 14_000;

interface AutoMixTarget {
  rate: number;
  song: SongInfo;
  index: number;
  link?: Link;
  downloadOwner?: typeof filesSession.value;
  quality?: string;
}

interface AutoMixAttempt {
  request: number;
  session: number;
  target: AutoMixTarget;
  controller: AbortController;
  prepared?: {
    url: string;
    source?: AudioSourceInfo;
    downloaded?: DownloadedPlayback;
    seek: number;
    plan: AutoMixTransition;
  };
  starting?: boolean;
  startTimer?: ReturnType<typeof setTimeout>;
}

function localSourceInfo(
  song: SongInfo,
  path: string,
  dropped: string | undefined,
  entry?: ScanEntry,
) {
  const replayGain = dropped ? song.localReplayGain : entry?.metadata?.replayGain;
  const audioInfo = dropped
    ? parseLocalPlaybackAudioInfo(song.localAudioInfo)
    : entry?.metadata && localPlaybackAudioInfo(entry.metadata);
  const format = (entry?.path ?? path).split(".").pop()?.toLowerCase() ?? "";
  return {
    platform: "local",
    format,
    ...(replayGain ? { replayGain } : {}),
    ...(audioInfo ? { audioInfo } : {}),
  };
}

function mpvLocalSource(info: AudioSourceInfo, id: string, entry?: ScanEntry): AudioSourceInfo {
  return {
    ...info,
    localRef: entry?.ref,
    fileEpoch:
      entry &&
      filesSession.value?.directories.value.find((grant) => grant.token === entry.ref.grantToken)
        ?.epoch,
    identity: id,
  };
}
/**
 * 播放器核心
 * 基于 AudioManager 实现
 */
class Player {
  private autoMixAttempt?: AutoMixAttempt;
  private mixTracks?: { session: number; target: AutoMixTarget; queue: MixTrackQueue };
  private readonly mediaSession = new BrowserMediaSession();
  private downloadedPlayback?: DownloadedPlayback;
  private cuePlayback?: CuePlayback;
  private cueScrub?: { ended: boolean };
  private cueTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly failedDownloads = new Set<string>();
  /** 自动关闭定时器 */
  private autoCloseInterval: ReturnType<typeof setInterval> | undefined;
  /** 存储事件回调函数的引用，用于清理 */
  private eventCallbacks: Map<AudioEventType, (e: Event) => void> = new Map();
  private seekListeners = new Set<() => void>();

  public onSeek(listener: () => void): () => void {
    this.seekListeners.add(listener);
    return () => {
      this.seekListeners.delete(listener);
    };
  }

  private notifySeek(): void {
    this.seekListeners.forEach((listener) => listener());
  }
  /** 播放请求递增序号，用于防止快速切歌异步竞态 */
  private playRequestId = 0;
  /** 独立于界面加载状态，防止获取音源期间重复初始化。 */
  private initializingRequestId?: number;
  private failedRequestId?: number;
  private sourceRequestId?: number;
  private playingRequestId?: number;
  private playbackReason?: PlaybackReason;
  /** 加载受理不等于播放；等同一请求的 playing 再反馈切档成功。 */
  private qualityChange?: { requestId: number; seek: number };
  private authBlockedPlayback?: { requestId: number; seek: number; quality: string };
  private lyricTrackRequestId?: number;
  /** radio API 等待期尚无新 source request，须单独标识这次操作。 */
  private radioOperation?: symbol;
  // Playback intent is separate from source ownership: pause must not discard
  // the pending preload or its metadata, but it must revoke future autoplay.
  private autoPlayIntent = true;
  private autoPlayOwner?: () => boolean;
  private pendingAutoPlay?: { owner: () => boolean; requestId: number; src?: string };
  private recovery = new PlaybackRecovery({
    audio: audioManager,
    isMygo: () => isMygo,
    getRequestId: () => this.playRequestId,
    hasRadioOperation: () => !!this.radioOperation,
    getAutoPlayOwner: () => this.autoPlayOwner,
    revokeAutoPlay: () => {
      this.autoPlayIntent = false;
      this.failedRequestId = this.playRequestId;
    },
    getStatus: () => useStatusStore(),
    getSong: () => songManager.getPlaySongData(),
    canContinue: (requestId) => this.canRecoverContinuously(requestId),
    hasNextTrack: () => this.hasNextTrack(),
    reloadSource: () =>
      this.initPlayer(
        true,
        this.getSeek(),
        useStatusStore().playQuality,
        this.autoPlayOwner,
        false,
        "continuation",
      ),
    getSeek: () => this.getSeek(),
    getSongLogInfo: () => this.getSongLogInfo(),
    logError: (message, error) => this.logPlaybackError(message, error),
    selectMpv: () => {
      useSettingStore().playbackEngine = PLAYBACK_ENGINE_ID.MPV;
    },
    initPlayer: (...args) => this.initPlayer(...args, "manual-retry"),
    createPlayer: (...args) => {
      this.playbackReason = "manual-retry";
      return this.createPlayer(...args);
    },
    next: (play, auto, owner) => this.nextOrPrev("next", play, auto, owner),
  });

  private canRecoverContinuously(requestId: number): boolean {
    return (
      requestId === this.playRequestId &&
      this.autoPlayIntent &&
      !this.radioOperation &&
      this.autoPlayOwner?.() !== false &&
      useStatusStore().playSongMode !== "repeat-once" &&
      (this.playbackReason === "continuation" ||
        (!this.playbackReason && this.playingRequestId === requestId))
    );
  }

  private hasNextTrack(): boolean {
    const status = useStatusStore();
    const { radio, playSong } = useMusicStore();
    if (!status.radioMode && useDataStore().playList.length < 2) return false;
    const list = status.radioMode ? radio.list.slice(radio.playIndex + 1) : useDataStore().playList;
    return list.some((song) => song.id !== playSong.id || song.platform !== playSong.platform);
  }

  private nativeModes?: ReturnType<typeof createNativePlayModeCoordinator>;

  constructor() {
    registerLocalAudioStopper((target?: LocalAudioBlockTarget) => {
      // 已下载文件可能在预读或淡出的音轨上，释放这些音轨后再检查当前曲目。
      this.cancelAutoMix();
      const song = useMusicStore().playSong;
      if (!song.path && !this.downloadedPlayback) return;
      const entry =
        this.downloadedPlayback?.entry ?? (song.path ? nativeLocalEntry(song.id) : undefined);
      if (
        target &&
        (typeof target === "string"
          ? entry?.ref.grantToken !== target
          : !entry ||
            entry.ref.grantToken !== target.grantToken ||
            entry.ref.relativePath !== target.relativePath ||
            entry.ref.fileId !== target.fileId)
      )
        return;
      ++this.playRequestId;
      this.downloadedPlayback = undefined;
      this.clearCuePlayback();
      this.recovery.closeMpvDialog();
      this.recovery.clearAttempt();
      this.pendingAutoPlay = undefined;
      const released = audioManager.clearSource();
      const status = useStatusStore();
      status.playStatus = false;
      status.playLoading = false;
      status.lyricLoading = false;
      return released;
    });
    // 初始化媒体会话
    this.mediaSession.init(this);
    // 绑定音频事件
    this.bindAudioEvents();
  }
  /** 使用明确的歌曲字段，避免日志只留下标题或展开整个歌曲对象。 */
  private getSongLogInfo(): string {
    const song = songManager.getPlaySongData();
    if (!song) return "未知歌曲";
    const { name, artist } = songManager.getPlayerInfoObj(song) || {};
    return `${name} - ${artist} (platform=${song.platform}, id=${song.id})`;
  }

  private logPlaybackError(message: string, error: unknown) {
    const reason =
      error instanceof Error
        ? `${error.name}: ${error.message}`
        : typeof error === "string"
          ? error
          : "未知错误";
    // mygo 文件日志只保存首个参数；原始异常留在控制台，便于展开堆栈。
    console.error(`${message} ${this.getSongLogInfo()}; ${reason}`, error);
  }
  /**
   * 解绑 AudioManager 事件
   */
  private unbindAudioEvents() {
    // 清理所有音频事件监听器
    this.eventCallbacks.forEach((callback, event) => {
      audioManager.off(event, callback);
    });
    this.eventCallbacks.clear();
  }
  /**
   * 绑定 AudioManager 事件
   */
  private bindAudioEvents() {
    // 清理可能存在的旧事件监听器
    this.unbindAudioEvents();
    // 播放
    // 播放
    const playCallback = () => {
      const statusStore = useStatusStore();
      const { name, artist } = songManager.getPlayerInfoObj() || {};
      const playTitle = `${name} - ${artist}`;
      window.document.title = `${playTitle} | HE-Music`;
      statusStore.playStatus = true;
      statusStore.playLoading = true;
      console.log(`▶️ song play: ${this.getSongLogInfo()}`);
    };
    audioManager.on("play", playCallback);
    this.eventCallbacks.set("play", playCallback);
    const playingCallback = () => {
      if (
        audioManager.paused ||
        this.sourceRequestId !== this.playRequestId ||
        !this.autoPlayIntent ||
        this.autoPlayOwner?.() === false ||
        this.radioOperation ||
        this.failedRequestId === this.playRequestId
      )
        return;
      this.playingRequestId = this.playRequestId;
      const statusStore = useStatusStore();
      statusStore.playStatus = true;
      statusStore.playLoading = false;
      if (this.qualityChange?.requestId === this.playRequestId) {
        this.qualityChange = undefined;
        window.$message.success(
          t("message.change_quality_to", { quality: statusStore.playQuality }),
        );
      }
      this.scheduleCueBoundary();
    };
    audioManager.on("playing", playingCallback);
    this.eventCallbacks.set("playing", playingCallback);
    const bufferingCallback = (event: Event) => {
      if (audioManager.paused) return;
      // A stalled network request can coexist with enough buffered audio.
      if (event.type === "stalled" && audioManager.readyState >= 3) return;
      useStatusStore().playLoading = true;
      this.cancelCueTimer();
    };
    for (const event of ["waiting", "stalled"] as const) {
      audioManager.on(event, bufferingCallback);
      this.eventCallbacks.set(event, bufferingCallback);
    }
    // 暂停
    const pauseCallback = () => {
      this.cancelAutoMix();
      this.cancelCueTimer();
      const statusStore = useStatusStore();
      statusStore.playStatus = false;
      statusStore.playLoading = false;
      window.document.title = "HE-Music";
      console.log(`⏸️ song pause: ${this.getSongLogInfo()}`);
    };
    audioManager.on("pause", pauseCallback);
    this.eventCallbacks.set("pause", pauseCallback);
    // 结束
    const endedCallback = () => {
      this.cancelAutoMix();
      if (
        !this.autoPlayIntent ||
        this.radioOperation ||
        this.autoPlayOwner?.() === false ||
        this.sourceRequestId !== this.playRequestId ||
        this.failedRequestId === this.playRequestId
      )
        return;
      console.log(`⏹️ song end: ${this.getSongLogInfo()}`);
      this.cancelCueTimer();
      if (this.cueScrub) {
        this.cueScrub.ended = true;
        return;
      }
      if (!this.cuePlayback?.stoppedAtEnd) this.handleTrackEnd(false);
    };
    audioManager.on("ended", endedCallback);
    this.eventCallbacks.set("ended", endedCallback);
    // 错误
    const errorCallback = (e: Event) => {
      if (
        this.sourceRequestId !== this.playRequestId ||
        this.radioOperation ||
        this.failedRequestId === this.playRequestId
      )
        return;
      const customEvent = e as CustomEvent<{
        originalEvent: Event;
        errorCode: number;
        errorMessage?: string;
        errorKind?: PlaybackError["kind"];
      }>;
      const { errorCode, errorMessage, errorKind } = customEvent.detail;
      if (audioManager.engineId === PLAYBACK_ENGINE_ID.MPV) {
        this.logPlaybackError("❌ mpv 播放错误:", errorMessage);
        if (this.retryDownloadedOnline()) return;
        this.qualityChange = undefined;
        const message =
          errorKind === "network" && errorMessage
            ? t("mygo.audio.source_read_failed", { detail: errorMessage })
            : errorMessage;
        this.recovery.handleMediaError(errorCode, message);
        return;
      }
      const reasons: Record<number, string> = {
        1: "加载被中止",
        2: "网络错误或音源过期",
        3: "音频解码失败",
        4: "音源不可用或格式不受支持",
      };
      this.logPlaybackError(
        "❌ song error:",
        `code=${errorCode}; ${reasons[errorCode] || "未知媒体错误"}${errorMessage ? `; ${errorMessage}` : ""}`,
      );
      if (this.retryDownloadedOnline()) return;
      this.qualityChange = undefined;
      this.recovery.handleMediaError(errorCode, errorMessage);
    };
    audioManager.on("error", errorCallback);
    this.eventCallbacks.set("error", errorCallback);
    // 进度更新
    const timeupdateCallback = () => {
      this.confirmCueSeek();
      this.publishPosition();
      this.scheduleCueBoundary();
      this.updateAutoMix();
    };
    audioManager.on("timeupdate", timeupdateCallback);
    this.eventCallbacks.set("timeupdate", timeupdateCallback);
    const seekedCallback = () => {
      if (!this.cuePlayback) return;
      this.confirmCueSeek();
      this.publishPosition();
      this.scheduleCueBoundary();
    };
    audioManager.on("seeked", seekedCallback);
    this.eventCallbacks.set("seeked", seekedCallback);
    // 加载开始
    const loadstartCallback = () => {
      const statusStore = useStatusStore();
      statusStore.playLoading = true;
    };
    audioManager.on("loadstart", loadstartCallback);
    this.eventCallbacks.set("loadstart", loadstartCallback);
    // 可以播放
    const canplayCallback = () => {
      const statusStore = useStatusStore();
      if (audioManager.paused) statusStore.playLoading = false;
      console.log(`▶️ song canplay: ${this.getSongLogInfo()}`);
    };
    audioManager.on("canplay", canplayCallback);
    this.eventCallbacks.set("canplay", canplayCallback);
  }

  private publishPosition() {
    const status = useStatusStore();
    const currentTime = this.getSeek();
    const duration = this.getDuration() || status.duration;
    const progress = calculateProgress(currentTime, duration);
    const lyricIndex = lyricManager.calculateLyricIndex(currentTime);
    status.$patch({ currentTime, duration, progress, lyricIndex });
    this.mediaSession.updatePosition(duration, currentTime);
  }

  private cancelMixTracks(): void {
    this.mixTracks?.queue.cancel();
    this.mixTracks = undefined;
  }

  private analyzeMixTracks(target: AutoMixTarget): void {
    const session = audioManager.sessionId;
    const { song: next, quality, downloadOwner } = target;
    const previous = this.mixTracks;
    if (
      previous &&
      previous.session === session &&
      previous.target.song === next &&
      previous.target.quality === quality &&
      previous.target.downloadOwner === downloadOwner
    )
      return;
    this.cancelMixTracks();
    const queue = new MixTrackQueue();
    this.mixTracks = { session, target, queue };
    queue.enqueue(audioManager.src);
    if (downloadOwner && quality) {
      const candidate = downloadedPlaybackCandidates(
        next,
        quality,
        audioManager.engineId,
        downloadOwner,
        this.failedDownloads,
      ).next().value;
      if (candidate) queue.enqueue(candidate.url);
      return;
    }
    if (!next.path) return;
    const entry = nativeLocalEntry(next.id);
    if (entry && cueRangeFor(entry, next.id)) return;
    const url = droppedAudioURL("audio", next.id) ?? localResourceURL("audio", entry);
    if (url) queue.enqueue(url);
  }

  public cancelAutoMix(): void {
    this.cancelMixTracks();
    if (this.autoMixAttempt) {
      clearTimeout(this.autoMixAttempt.startTimer);
      this.autoMixAttempt.controller.abort();
    }
    this.autoMixAttempt = undefined;
    audioManager.cancelAutoMix?.();
  }

  private getAutoMixTarget(): AutoMixTarget | undefined {
    const settings = useSettingStore();
    if (!settings.autoMixEnabled) return;
    const status = useStatusStore();
    if (
      (audioManager.engineId === PLAYBACK_ENGINE_ID.WEB_AUDIO && !audioProcessingAvailable.value) ||
      !this.autoPlayIntent ||
      this.autoPlayOwner?.() === false ||
      this.radioOperation ||
      this.sourceRequestId !== this.playRequestId ||
      this.playingRequestId !== this.playRequestId ||
      this.failedRequestId === this.playRequestId ||
      this.initializingRequestId !== undefined ||
      audioManager.paused ||
      status.playLoading ||
      !Number.isFinite(status.playRate) ||
      status.playRate <= 0 ||
      status.radioMode ||
      this.cuePlayback ||
      (status.playSongMode !== "repeat" && status.playSongMode !== "shuffle")
    )
      return;
    const { autoClose } = status;
    // 倒计时按整秒刷新。若当前曲结束前可能到点，保留自然结束事件来执行定时停止。
    if (
      autoClose.enable &&
      autoClose.waitSongEnd &&
      autoClose.remainTime <=
        (audioManager.duration - audioManager.currentTime) / status.playRate + 1
    )
      return;
    const { playList } = useDataStore();
    if (playList.length < 2) return;
    const current = useMusicStore().playSong;
    const anchor = playList[status.playIndex];
    if (anchor?.id !== current.id || anchor.platform !== current.platform) return;
    const index = (status.playIndex + 1) % playList.length;
    const song = playList[index];
    if (
      !song ||
      (song.id === current.id && song.platform === current.platform) ||
      ((current.path || song.path || this.downloadedPlayback) && localAudioBlocked())
    )
      return;
    const rate = status.playRate;
    if (song.path) return { song, index, rate };
    const link = this.selectPlayQuality(song, "") ?? undefined;
    const downloadOwner =
      isMygo && settings.preferDownloaded && !localAudioBlocked() ? filesSession.value : undefined;
    if (!link && !downloadOwner) return;
    return {
      song,
      index,
      rate,
      link,
      downloadOwner,
      quality: link?.name || status.selectedQuality,
    };
  }

  private ownsAutoMix(attempt: AutoMixAttempt, target = this.getAutoMixTarget()): boolean {
    return (
      this.autoMixAttempt === attempt &&
      !attempt.controller.signal.aborted &&
      attempt.request === this.playRequestId &&
      attempt.session === audioManager.sessionId &&
      target?.index === attempt.target.index &&
      target.rate === attempt.target.rate &&
      target.song === attempt.target.song &&
      target.downloadOwner === attempt.target.downloadOwner &&
      target.quality === attempt.target.quality &&
      target.link?.quality === attempt.target.link?.quality &&
      target.link?.format === attempt.target.link?.format
    );
  }

  private updateAutoMix(): void {
    if (!useSettingStore().autoMixEnabled && !this.autoMixAttempt && !this.mixTracks) return;
    const target = this.getAutoMixTarget();
    let attempt = this.autoMixAttempt;
    if (attempt && (!target || !this.ownsAutoMix(attempt, target))) {
      this.cancelAutoMix();
      attempt = undefined;
    }
    if (!target) return this.cancelMixTracks();
    this.analyzeMixTracks(target);
    const duration = audioManager.duration;
    const remaining = duration - audioManager.currentTime;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const { rate } = target;
    if (!attempt) {
      if (
        remaining / rate > MAX_OVERLAP + AUTO_MIX_PREPARE_MS / 1000 ||
        remaining / rate < MIN_OVERLAP
      )
        return;
      attempt = {
        request: this.playRequestId,
        session: audioManager.sessionId,
        target,
        controller: new AbortController(),
      };
      this.autoMixAttempt = attempt;
      void this.prepareAutoMix(attempt);
      return;
    }
    if (!attempt.prepared || attempt.starting) return;
    const owner = attempt;
    const prepared = attempt.prepared;
    const mixRemaining = remaining - prepared.plan.tail;
    const untilStart = (mixRemaining - getAutoMixStart(prepared.plan)) / rate;
    if (untilStart > 0.015 && untilStart < 0.55) {
      if (!owner.startTimer) {
        owner.startTimer = setTimeout(() => {
          owner.startTimer = undefined;
          if (this.autoMixAttempt === owner) this.updateAutoMix();
        }, untilStart * 1000);
      }
      return;
    }
    const plan = dueMix(prepared.plan, remaining, rate);
    if (!plan) return;
    clearTimeout(owner.startTimer);
    owner.startTimer = undefined;
    attempt.starting = true;
    void audioManager
      .tryAutoMix(
        plan,
        prepared.source,
        () => this.ownsAutoMix(owner),
        () => this.commitAutoMix(owner, prepared),
      )
      .catch((error: unknown) => this.logPlaybackError("自动混音交接失败", error))
      .finally(() => {
        owner.starting = false;
      });
  }

  private async prepareAutoMix(attempt: AutoMixAttempt): Promise<void> {
    const { song, link, downloadOwner, quality } = attempt.target;
    const engine = audioManager.engineId;
    const signal = AbortSignal.any([
      attempt.controller.signal,
      AbortSignal.timeout(AUTO_MIX_PREPARE_MS),
    ]);
    const outgoing = audioManager.src;
    const duration = audioManager.duration;
    try {
      let url: string | undefined;
      let source: AudioSourceInfo | undefined;
      let downloaded: DownloadedPlayback | undefined;
      if (song.path) {
        const nativeEntry = nativeLocalEntry(song.id);
        if (nativeEntry && cueRangeFor(nativeEntry, song.id)) return;
        const dropped = droppedAudioURL("audio", song.id);
        url = dropped ?? localResourceURL("audio", nativeEntry);
        source = localSourceInfo(song, song.path, dropped, nativeEntry);
        if (engine === PLAYBACK_ENGINE_ID.MPV)
          source = mpvLocalSource(source, song.id, nativeEntry);
      } else {
        if (downloadOwner && quality) {
          downloaded = await resolveDownloadedPlayback(
            song,
            quality,
            engine,
            downloadOwner,
            () => !signal.aborted && this.ownsAutoMix(attempt),
            this.failedDownloads,
          );
          if (signal.aborted || !this.ownsAutoMix(attempt)) return;
        }
        if (downloaded) {
          ({ url, source } = downloaded);
        } else if (link) {
          const resolved = await songManager.getOnlineSource(
            song.id,
            song.platform,
            link,
            true,
            signal,
          );
          if (!resolved?.url) return;
          url = gatewayProxyUrl(resolved.url);
          source = {
            platform: song.platform,
            format: resolved.format || link.format || "",
            replayGain: resolved.replay_gain,
          };
        }
      }
      if (!url || url === outgoing || !this.ownsAutoMix(attempt)) return;
      const queue = this.mixTracks?.queue;
      queue?.enqueue(url);
      const rate = attempt.target.rate;
      const budget = Math.min(
        6000,
        Math.floor(((duration - audioManager.currentTime) / rate - DEFAULT_OVERLAP) * 1000),
      );
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, budget))]);
      const current = queue?.get(outgoing);
      const next = queue?.get(url);
      const [from, to, lyrics] =
        budget > 0
          ? await Promise.all([
              current ? current.tail : mixProfile(outgoing, "tail", deadline),
              next ? next.head : mixProfile(url, "head", deadline),
              untilMixAbort(
                lyricManager.previewLyric(
                  song.id,
                  song.platform,
                  song.path,
                  downloaded?.entry,
                  deadline,
                ),
                deadline,
              ),
            ])
          : [];
      if (signal.aborted || !this.ownsAutoMix(attempt)) return;
      const tail = from && Math.abs(from.duration - duration) <= 0.5 ? from : undefined;
      const music = useMusicStore();
      const status = useStatusStore();
      const plan = planMix({
        rate,
        duration,
        tail,
        head: to,
        outgoingProfile: queue?.get(outgoing)?.profile,
        incomingProfile: queue?.get(url)?.profile,
        lastVocal: vocalBounds(music.songLyric, status.getSongOffset(music.playSong))?.last,
        firstVocal: vocalBounds(lyrics, status.getSongOffset(song))?.first,
        canBeatCut: engine === PLAYBACK_ENGINE_ID.WEB_AUDIO,
      });
      const trim = to?.trim ?? 0;
      const cue = plan.cue ?? trim;
      if (audioManager.prepareAutoMix(url, { duration: to?.duration ?? 0, trim, cue }, source)) {
        attempt.prepared = {
          url,
          source,
          downloaded,
          seek: cue * 1000,
          plan,
        };
        this.updateAutoMix();
      }
    } catch {
      // 预读不走当前曲目的报错或重试流程，失败时照常自然切歌。
    }
  }

  private commitAutoMix(
    attempt: AutoMixAttempt,
    prepared: NonNullable<AutoMixAttempt["prepared"]>,
  ) {
    clearTimeout(attempt.startTimer);
    this.cancelMixTracks();
    this.autoMixAttempt = undefined;
    const requestId = ++this.playRequestId;
    const status = useStatusStore();
    const { song, index, quality } = attempt.target;
    this.sourceRequestId = requestId;
    this.playingRequestId = requestId;
    this.playbackReason = "continuation";
    this.downloadedPlayback = prepared.downloaded;
    this.authBlockedPlayback = undefined;
    this.pendingAutoPlay = undefined;
    this.recovery.resetBudget();
    this.recovery.recordAttempt({
      src: prepared.url,
      autoPlay: true,
      seek: prepared.seek,
      requestId,
      canAutoPlay: this.autoPlayOwner,
      source: prepared.source,
    });
    const music = useMusicStore();
    music.playSong = song;
    music.setSongLyric({}, true);
    status.$patch({ playIndex: index, ...(quality ? { playQuality: quality } : {}) });
    this.publishPosition();
    this.onTrackSelected();
    this.mediaSession.updateMetadata();
  }

  private cancelCueTimer() {
    clearTimeout(this.cueTimer);
    this.cueTimer = undefined;
  }

  private clearCuePlayback() {
    this.cancelCueTimer();
    this.cuePlayback = undefined;
    this.cueScrub = undefined;
  }

  private confirmCueSeek() {
    const cue = this.cuePlayback;
    if (cue?.seekTarget === undefined) return;
    // 原生时钟确认可能晚于命令返回；不让上一轨的迟到进度触发重复切轨。
    if (Math.abs(audioManager.currentTime * 1000 - cue.seekTarget) < 350) {
      cue.seekTarget = undefined;
    }
  }

  private scheduleCueBoundary() {
    const cue = this.cuePlayback;
    if (!cue || this.cueScrub || cue.range.last || cue.seekTarget !== undefined || cue.stoppedAtEnd)
      return;
    const status = useStatusStore();
    if (
      this.initializingRequestId !== undefined ||
      audioManager.paused ||
      status.playLoading ||
      !status.playStatus
    )
      return;
    const remaining = cue.range.end - audioManager.currentTime * 1000;
    if (remaining <= 0) {
      this.cancelCueTimer();
      this.handleTrackEnd(true);
    } else if (this.cueTimer === undefined) {
      // 定时器只唤醒检查，始终以引擎播放时钟为准，暂停或缓冲时不会越轨。
      this.cueTimer = setTimeout(
        () => {
          this.cueTimer = undefined;
          this.scheduleCueBoundary();
        },
        Math.max(16, remaining / status.playRate),
      );
    }
  }

  private handleTrackEnd(cueBoundary: boolean) {
    const status = useStatusStore();
    const cue = this.cuePlayback;
    this.recovery.resetBudget();
    if (
      status.autoClose.enable &&
      status.autoClose.waitSongEnd &&
      status.autoClose.remainTime <= 0
    ) {
      if (cue) cue.stoppedAtEnd = true;
      this.executeAutoClose();
      return;
    }
    if (cue) {
      const data = useDataStore();
      if (status.playSongMode === "repeat-once" || data.playList.length === 1) {
        if (cueBoundary) this.setSeek(0);
        else if (audioManager.engineId === PLAYBACK_ENGINE_ID.MPV)
          void this.restartTrack(true, this.autoPlayOwner);
        else void this.initPlayer(true);
        return;
      }
      const index = (status.playIndex + 1) % data.playList.length;
      const next = data.playList[index];
      const entry = next?.path ? nativeLocalEntry(next.id) : undefined;
      const range = entry && cueRangeFor(entry, next.id);
      if (
        cueBoundary &&
        next &&
        entry &&
        range &&
        range.start === cue.range.end &&
        cue.entry.ref.fileId === entry.ref.fileId &&
        cue.entry.ref.version === entry.ref.version
      ) {
        this.cuePlayback = { ...cue, range };
        status.playIndex = index;
        useMusicStore().playSong = next;
        this.recovery.clearAttempt();
        const { name, artist } = songManager.getPlayerInfoObj() || {};
        window.document.title = `${name} - ${artist} | HE-Music`;
        this.onTrackSelected();
        this.scheduleCueBoundary();
        return;
      }
    }
    void this.nextOrPrev("next", true, true, this.autoPlayOwner);
  }

  private restartTrack(autoPlay: boolean, canAutoPlay?: () => boolean, reason?: PlaybackReason) {
    const status = useStatusStore();
    status.currentTime = 0;
    status.progress = 0;
    return this.initPlayer(autoPlay, 0, status.playQuality, canAutoPlay, false, reason);
  }
  /**
   * 创建播放器并播放
   * @param src 播放地址
   * @param autoPlay 是否自动播放
   * @param seek 播放位置
   */
  private async createPlayer(
    src: string,
    autoPlay: boolean = true,
    seek: number = 0,
    canAutoPlay = this.autoPlayOwner,
    source?: AudioSourceInfo,
  ) {
    const statusStore = useStatusStore();
    const cue = this.cuePlayback;
    const sourceSeek = (seek + (cue?.range.start ?? 0)) / 1000;
    // 设置音量和速率
    const requestId = this.playRequestId;
    await this.toggleOutputDevice();
    await audioManager.setVolume(statusStore.playVolume);
    await audioManager.setRate(statusStore.playRate);
    if (requestId !== this.playRequestId || this.radioOperation) return;
    this.recovery.recordAttempt({ src, autoPlay, seek, requestId, canAutoPlay, source });
    const pending = this.pendingAutoPlay;
    if (pending && pending.owner === canAutoPlay && pending.requestId === requestId) {
      pending.src =
        audioManager.engineId === PLAYBACK_ENGINE_ID.MPV ? (source?.identity ?? src) : src;
    }
    const allowsAutoPlay = () =>
      autoPlay &&
      this.autoPlayIntent &&
      !this.radioOperation &&
      requestId === this.playRequestId &&
      (!this.autoPlayOwner || this.autoPlayOwner());
    // 加载并播放
    try {
      // AudioManager reads autoPlay after its asynchronous source probe/load.
      // A getter keeps explicit pause and owner revocation effective during it.
      this.sourceRequestId = requestId;
      this.syncEqualizer();
      await audioManager.play(src, {
        fadeIn: false,
        ...(sourceSeek > 0 ? { seek: sourceSeek } : {}),
        ...(source ? { source } : {}),
        get autoPlay() {
          return allowsAutoPlay();
        },
      });
      if (requestId !== this.playRequestId || this.failedRequestId === requestId) return;
    } catch (error) {
      if (requestId !== this.playRequestId) return;
      if (!this.recovery.handlePlayRejection(error)) {
        this.logPlaybackError("Player create failed:", error);
        throw error;
      }
    }
    if (requestId !== this.playRequestId) return;
    // 播放引擎已应用初始位置，不能在就绪后覆盖用户的跳转。
    if (sourceSeek > 0) this.notifySeek();
    this.onTrackSelected();
  }

  private onTrackSelected() {
    const musicStore = useMusicStore();
    const { path } = musicStore.playSong;
    // 获取歌词数据
    this.lyricTrackRequestId = this.playRequestId;
    void this.loadTrackLyrics();
    // 新增播放历史
    void useDataStore().setHistory(musicStore.playSong);
    // 获取歌曲封面主色
    if (!path) songManager.getCoverColor(musicStore.songCover);
    // 更新 MediaSession
    if (!path || this.cuePlayback) this.mediaSession.updateMetadata();
    if (this.cuePlayback) this.publishPosition();
  }

  private loadTrackLyrics(showLoading = true) {
    const { id, platform, path } = useMusicStore().playSong;
    const downloadedEntry = this.downloadedPlayback?.entry;
    const requestId = this.playRequestId;
    return lyricManager.handleLyric(
      id,
      platform,
      path,
      downloadedEntry,
      () => requestId === this.playRequestId,
      showLoading,
    );
  }

  /** 重读当前音源的歌词，不切歌、不跳转播放位置。 */
  public async reloadTrackLyrics() {
    if (!useMusicStore().playSong.id || this.lyricTrackRequestId !== this.playRequestId) return;
    await this.loadTrackLyrics(false);
  }

  public async reloadLocalLyrics(): Promise<void> {
    const { id, path } = useMusicStore().playSong;
    if (
      !id ||
      this.lyricTrackRequestId !== this.playRequestId ||
      (!path && !this.downloadedPlayback)
    )
      return;
    await this.loadTrackLyrics();
  }
  setSpectrumDemand(enabled: boolean): void {
    audioManager.setSpectrumDemand(enabled);
  }

  get spectrumSampleRate(): number | undefined {
    return audioManager.frequencySampleRate;
  }

  /**
   * 获取频谱数据
   */
  getSpectrumData(buffer?: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
    return audioManager.getSpectrumData(buffer);
  }
  /**
   * 重置状态
   */
  public resetStatus(isCurrent?: () => boolean) {
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    // radio 的同步订阅也可能发起后继操作，每次提交前再次核对。
    if (isCurrent && !isCurrent()) return;
    statusStore.$patch({
      currentTime: 0,
      duration: 0,
      progress: 0,
      lyricIndex: -1,
      lyricLoading: false,
      manualLyricTarget: null,
      playStatus: false,
      playLoading: false,
    });
    if (isCurrent && !isCurrent()) return;
    musicStore.$patch({
      playPlaylist: {},
    });
    if (isCurrent && !isCurrent()) return;
    musicStore.resetMusicData();
    if (isCurrent && !isCurrent()) return;
  }
  /** 本地副本读取或解码失败时只回退一次，保留歌曲身份、位置及最新播放意图。 */
  private retryDownloadedOnline(): boolean {
    const downloaded = this.downloadedPlayback;
    if (!downloaded || ["device", "engine"].includes(audioManager.error?.kind ?? "")) return false;
    this.downloadedPlayback = undefined;
    this.failedDownloads.add(downloaded.key);
    if (this.failedDownloads.size > 32) {
      const oldest = this.failedDownloads.values().next().value;
      if (oldest) this.failedDownloads.delete(oldest);
    }
    const position = this.getSeek();
    const seek = Number.isFinite(position) && position >= 0 ? position : 0;
    const requestId = this.playRequestId + 1;
    const reason = this.canRecoverContinuously(this.playRequestId)
      ? "continuation"
      : this.playbackReason;
    void this.initPlayer(
      this.autoPlayIntent,
      seek,
      useStatusStore().playQuality,
      this.autoPlayOwner,
      true,
      reason,
    ).catch((error: unknown) => {
      if (requestId !== this.playRequestId) return;
      this.logPlaybackError("已下载文件回退在线失败:", error);
      window.$message.error(
        error instanceof PlaybackAddressError ? error.message : t("message.song_play_fail"),
      );
    });
    return true;
  }
  /**
   * 初始化播放器
   * 核心外部调用
   * @param autoPlay 是否自动播放
   * @param seek 播放位置
   * @param quality 音质
   * @param canAutoPlay HTTP shell owner 存活检查，独立于歌曲切换 stamp
   */
  public async initPlayer(
    autoPlay: boolean = true,
    seek: number = 0,
    quality: string = "",
    canAutoPlay?: () => boolean,
    preserveIntent = false,
    reason?: PlaybackReason,
  ) {
    this.radioOperation = undefined;
    if (!preserveIntent) this.autoPlayIntent = autoPlay;
    this.autoPlayOwner = canAutoPlay;
    const currentRequestId = ++this.playRequestId;
    this.cancelAutoMix();
    this.playbackReason = reason;
    if (reason !== "continuation" && !preserveIntent) this.recovery.resetBudget();
    this.authBlockedPlayback = undefined;
    this.clearCuePlayback();
    this.initializingRequestId = currentRequestId;
    this.pendingAutoPlay = canAutoPlay
      ? { owner: canAutoPlay, requestId: currentRequestId }
      : undefined;
    this.recovery.closeHttpDialog();
    this.recovery.closeMpvDialog();
    this.recovery.clearAttempt();
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    try {
      const engine = isMygo
        ? (useSettingStore().playbackEngine ?? PLAYBACK_ENGINE_ID.WEB_AUDIO)
        : PLAYBACK_ENGINE_ID.WEB_AUDIO;
      this.qualityChange =
        reason === "quality-change" ? { requestId: currentRequestId, seek } : undefined;
      if (
        engine === PLAYBACK_ENGINE_ID.MPV ||
        audioManager.engineId === PLAYBACK_ENGINE_ID.MPV ||
        preserveIntent ||
        useMusicStore().playSong.path ||
        this.downloadedPlayback
      ) {
        await audioManager.clearSource();
        if (currentRequestId !== this.playRequestId) return;
      }
      this.downloadedPlayback = undefined;
      if (
        engine === PLAYBACK_ENGINE_ID.MPV ||
        (audioManager.engineId && audioManager.engineId !== engine)
      )
        await audioManager.setEngine(engine);
      if (currentRequestId !== this.playRequestId) return;
      // 获取播放数据
      const playSongData = songManager.getPlaySongData();
      if (!playSongData) {
        statusStore.playLoading = false;
        return;
      }
      const { id, platform, path } = playSongData;
      // 更改当前播放歌曲
      musicStore.playSong = playSongData;
      statusStore.playLoading = true;
      // 停止当前播放
      audioManager.pause();
      // 本地歌曲
      if (path) {
        const nativeEntry = nativeLocalEntry(id);
        const droppedURL = droppedAudioURL("audio", id);
        if (!nativeEntry?.path && !droppedURL) {
          statusStore.playLoading = false;
          statusStore.playStatus = false;
          return;
        }
        try {
          if (localAudioBlocked()) {
            statusStore.playLoading = false;
            statusStore.playStatus = false;
            return;
          }
          const url = droppedURL ?? localResourceURL("audio", nativeEntry);
          if (!url || currentRequestId !== this.playRequestId) return;
          if (droppedURL) {
            const available = await fetch(droppedURL, {
              method: "HEAD",
              credentials: "omit",
              signal: AbortSignal.timeout(5000),
            }).then(
              (response) => response.ok,
              () => false,
            );
            if (currentRequestId !== this.playRequestId) return;
            if (!available) {
              statusStore.playLoading = false;
              statusStore.playStatus = false;
              window.$message?.warning(t("message.dropped_audio_missing"));
              return;
            }
          }
          const range = nativeEntry && cueRangeFor(nativeEntry, id);
          if (nativeEntry && range) {
            this.cuePlayback = { entry: nativeEntry, range, stoppedAtEnd: false };
            seek = this.clampCueSeek(seek);
          }
          const info = localSourceInfo(playSongData, path, droppedURL, nativeEntry);
          const source: AudioSourceInfo | undefined =
            engine === PLAYBACK_ENGINE_ID.MPV
              ? mpvLocalSource(
                  info,
                  nativeEntry && range ? localSongID(nativeEntry) : id,
                  nativeEntry,
                )
              : info.format === "flac" || info.replayGain || info.audioInfo
                ? info
                : undefined;
          await this.createPlayer(url, autoPlay, seek, this.autoPlayOwner, source);
        } catch (error) {
          if (currentRequestId !== this.playRequestId) return;
          if (
            engine === PLAYBACK_ENGINE_ID.MPV ||
            preserveIntent ||
            error instanceof PlaybackOutputError
          )
            throw error;
          this.logPlaybackError("播放器初始化错误（本地）：", error);
          if (audioManager.getErrorCode() === 0)
            await this.recovery.handlePlaybackError(t("message.song_play_fail"));
        }
      }
      // 在线歌曲
      else if (id && platform) {
        // 播放地址
        let playerUrl: string | null = null;
        let source: AudioSourceInfo | undefined;

        const link = this.selectPlayQuality(playSongData, quality);
        if (isMygo && useSettingStore().preferDownloaded && !localAudioBlocked()) {
          const owner = filesSession.value;
          const downloaded = await resolveDownloadedPlayback(
            playSongData,
            link?.name || quality || statusStore.selectedQuality,
            engine,
            owner,
            () => currentRequestId === this.playRequestId && filesSession.value === owner,
            this.failedDownloads,
          );
          if (currentRequestId !== this.playRequestId) return;
          if (downloaded) {
            this.downloadedPlayback = downloaded;
            statusStore.playQuality = link?.name || quality || statusStore.selectedQuality;
            try {
              await this.createPlayer(
                downloaded.url,
                autoPlay,
                seek,
                this.autoPlayOwner,
                downloaded.source,
              );
            } catch (error) {
              if (currentRequestId !== this.playRequestId) return;
              if (error instanceof PlaybackOutputError || !this.retryDownloadedOnline())
                throw error;
            }
            return;
          }
        }

        // 只把取址阶段的错误归为取址失败，不混入本地读取或原生加载错误。
        try {
          if (!link) throw new Error("Get song link error");
          statusStore.playQuality = link.name;
          console.log(`Getting online song url: ${this.getSongLogInfo()}; quality=${link.name}`);
          let resolved;
          for (let retry = 0; ; retry++) {
            try {
              resolved = await songManager.getOnlineSource(
                id,
                platform,
                link,
                engine === PLAYBACK_ENGINE_ID.MPV || reason === "continuation",
              );
              break;
            } catch (error) {
              if (currentRequestId !== this.playRequestId) return;
              const status = error instanceof AxiosError ? error.response?.status : undefined;
              const retryable =
                error instanceof AxiosError &&
                (status !== undefined
                  ? status === 408 || status === 429 || status >= 500
                  : ["ERR_NETWORK", "ECONNABORTED", "ETIMEDOUT"].includes(error.code ?? ""));
              if (
                retry >= 2 ||
                !retryable ||
                this.radioOperation ||
                (engine !== PLAYBACK_ENGINE_ID.MPV &&
                  !this.canRecoverContinuously(currentRequestId))
              )
                throw error;
              this.logPlaybackError(
                `获取歌曲地址失败，正在重试（${retry + 1}/2）：`,
                status ? `HTTP ${status}` : "网络请求失败",
              );
            }
          }
          playerUrl = resolved?.url ?? null;
          if (!playerUrl) throw new Error("Get song URL error");
          const format = resolved?.format;
          const replayGain = resolved?.replay_gain;
          if (
            engine === PLAYBACK_ENGINE_ID.MPV ||
            replayGain ||
            format === "flac" ||
            (platform === "migu" && format === "m4a") ||
            (isMygo && platform === "soda" && (format === "m4a" || format === "mp4"))
          ) {
            source = {
              platform,
              format: format || link.format || "",
              ...(replayGain ? { replayGain } : {}),
              ...(engine === PLAYBACK_ENGINE_ID.MPV ? { identity: `${platform}:${id}` } : {}),
            };
          }
        } catch (err) {
          if (currentRequestId !== this.playRequestId || this.radioOperation) return;
          const status = err instanceof AxiosError ? err.response?.status : undefined;
          if (status === 401) {
            this.logPlaybackError("❌ 获取歌曲地址出错：", "HTTP 401");
            // 请求层已完成鉴权处理，不把 401 当作媒体错误自动切歌。
            if (audioManager.src) {
              await audioManager
                .clearSource()
                .catch((error: unknown) => this.logPlaybackError("清除旧音源失败：", error));
              if (currentRequestId !== this.playRequestId) return;
            }
            this.authBlockedPlayback = { requestId: currentRequestId, seek, quality };
            statusStore.playStatus = false;
            statusStore.playLoading = false;
            return;
          }
          if (engine === PLAYBACK_ENGINE_ID.MPV) {
            if (status) this.logPlaybackError("❌ 获取歌曲地址出错：", `HTTP ${status}`);
            throw new PlaybackAddressError(t("mygo.audio.address_failed"));
          }
          if (preserveIntent) throw err;
          this.logPlaybackError("❌ 获取歌曲地址出错：", status ? "HTTP " + status : "取址失败");
          await this.recovery.handlePlaybackError(t("message.no_song_link"));
          return;
        }
        if (currentRequestId !== this.playRequestId || this.radioOperation) return;
        if (playerUrl) playerUrl = gatewayProxyUrl(playerUrl);
        // 有有效 URL 才创建播放器
        if (playerUrl) {
          try {
            await this.createPlayer(playerUrl, autoPlay, seek, undefined, source);
            if (currentRequestId !== this.playRequestId) return;
          } catch (error) {
            if (currentRequestId !== this.playRequestId) return;
            if (
              engine === PLAYBACK_ENGINE_ID.MPV ||
              preserveIntent ||
              error instanceof PlaybackOutputError
            )
              throw error;
            this.logPlaybackError("播放器初始化错误（在线）：", error);
            if (audioManager.getErrorCode() === 0)
              await this.recovery.handlePlaybackError(t("message.song_play_fail"));
          }
        }
      }
    } catch (error) {
      if (currentRequestId !== this.playRequestId || this.radioOperation) return;
      if (
        error instanceof PlaybackOutputError ||
        preserveIntent ||
        (isMygo && useSettingStore().playbackEngine === PLAYBACK_ENGINE_ID.MPV)
      ) {
        this.logPlaybackError("初始化播放器失败：", error);
        this.autoPlayIntent = false;
        statusStore.playStatus = false;
        statusStore.playLoading = false;
        const alreadyReported = this.failedRequestId === currentRequestId;
        this.failedRequestId = currentRequestId;
        this.qualityChange = undefined;
        await audioManager
          .clearSource()
          .catch((clearError: unknown) => this.logPlaybackError("清除旧音源失败：", clearError));
        if (currentRequestId !== this.playRequestId || alreadyReported) return;
        if (preserveIntent) throw error;
        window.$message.error(
          error instanceof PlaybackOutputError || error instanceof PlaybackAddressError
            ? error.message
            : t("message.song_play_fail"),
        );
        return;
      }
      this.logPlaybackError("❌ 初始化音乐播放器出错：", error);
      await this.recovery.handlePlaybackError(t("message.song_play_fail"));
    } finally {
      if (this.initializingRequestId === currentRequestId) {
        this.initializingRequestId = undefined;
        this.scheduleCueBoundary();
      }
    }
  }
  /** 登录成功后只恢复仍属于当前歌曲的鉴权中断，不重启正常的预加载。 */
  public retryAfterLogin(): void {
    const blocked = this.authBlockedPlayback;
    if (blocked?.requestId !== this.playRequestId || this.radioOperation) return;
    void this.initPlayer(
      this.autoPlayIntent,
      blocked.seek,
      blocked.quality,
      this.autoPlayOwner,
      false,
      "manual-retry",
    );
  }
  /**
   * 播放
   */
  async play(canAutoPlay?: () => boolean) {
    if (canAutoPlay && !canAutoPlay()) return;
    const pendingRadio = this.radioOperation !== undefined;
    this.radioOperation = undefined;
    const statusStore = useStatusStore();
    if (pendingRadio) statusStore.playLoading = false;
    this.autoPlayIntent = true;
    this.autoPlayOwner = canAutoPlay;
    if (this.initializingRequestId === this.playRequestId && !audioManager.src) return;
    const blocked = this.authBlockedPlayback;
    if (blocked?.requestId === this.playRequestId) {
      await this.initPlayer(
        true,
        blocked.seek,
        blocked.quality,
        canAutoPlay,
        false,
        "manual-retry",
      );
      return;
    }
    if (
      this.failedRequestId === this.playRequestId ||
      !!audioManager.error ||
      (audioManager.engineId === PLAYBACK_ENGINE_ID.MPV && audioManager.state === "ended")
    ) {
      await this.restartTrack(true, canAutoPlay, "manual-retry");
      return;
    }
    const cue = this.cuePlayback;
    if (cue?.stoppedAtEnd) {
      await this.initPlayer(true, 0, "", canAutoPlay);
      return;
    }
    if (
      useMusicStore().playSong?.path &&
      (localAudioBlocked() ||
        (audioManager.src &&
          audioManager.src !== useMusicStore().playSong.id &&
          (!cue || audioManager.src !== localSongID(cue.entry)) &&
          (!cue || audioManager.src !== localResourceURL("audio", cue.entry)) &&
          audioManager.src !== droppedAudioURL("audio", useMusicStore().playSong.id) &&
          audioManager.src !==
            localResourceURL("audio", nativeLocalEntry(useMusicStore().playSong.id))))
    ) {
      statusStore.playStatus = false;
      return;
    }
    const settingStore = useSettingStore();
    // 检查播放器状态
    const src = audioManager.src;
    if (!src) {
      if (songManager.getPlaySongData()) {
        await this.initPlayer(true, 0, "", canAutoPlay);
        return;
      }
      window.$message.warning("播放器未就绪，请稍后重试");
      return;
    }
    const requestId = this.playRequestId;
    this.autoPlayIntent = true;
    this.autoPlayOwner = canAutoPlay;
    // Direct HTTP resumes enter Driver.prepareOutput too: retain their owner
    // for cancellation, while an ordinary no-argument UI play takes ownership.
    this.pendingAutoPlay = canAutoPlay ? { owner: canAutoPlay, requestId, src } : undefined;
    this.recovery.updateAttemptIntent(true, canAutoPlay);
    // 已在播放
    if (!audioManager.paused) {
      statusStore.playStatus = true;
      return;
    }
    const fadeTime = settingStore.getFadeTime ? settingStore.getFadeTime / 1000 : 0;
    try {
      await audioManager.play(undefined, { fadeIn: !!fadeTime, fadeDuration: fadeTime });
    } catch (error) {
      if (requestId !== this.playRequestId) return;
      if (!this.recovery.handlePlayRejection(error)) throw error;
    }
  }
  /** Revoke one shell's pending start without pausing an already playing source. */
  public cancelPendingAutoplay(owner: () => boolean): void {
    const pending = this.pendingAutoPlay;
    if (
      !pending ||
      pending.owner !== owner ||
      this.autoPlayOwner !== owner ||
      pending.requestId !== this.playRequestId
    )
      return;
    this.autoPlayIntent = false;
    this.recovery.cancelAttemptAutoplay(pending.requestId);
    if (pending.src && pending.src === audioManager.src && audioManager.paused) {
      // No fade: cancel Driver.prepareOutput/element.play immediately, retaining the preload.
      audioManager.pause();
    }
  }
  /**
   * 暂停
   * @param changeStatus 是否更改播放状态
   */
  public async pause(changeStatus: boolean = true) {
    this.cancelAutoMix();
    this.cancelCueTimer();
    const statusStore = useStatusStore();
    const settingStore = useSettingStore();
    if (changeStatus) {
      this.autoPlayIntent = false;
      this.recovery.updateAttemptIntent(false);
      statusStore.playStatus = false;
    }
    // 淡出
    const fadeTime = this.cuePlayback?.stoppedAtEnd ? 0 : (settingStore.getFadeTime || 0) / 1000;
    await audioManager.pause({ fadeOut: !!fadeTime, fadeDuration: fadeTime });
  }
  /**
   * 播放或暂停
   */
  public async playOrPause(canAutoPlay?: () => boolean) {
    if (canAutoPlay && !canAutoPlay()) return;
    const statusStore = useStatusStore();
    if (statusStore.playStatus) await this.pause();
    else await this.play(canAutoPlay);
  }
  /**
   * 下一首或上一首
   * @param type 切换类别 next 下一首 prev 上一首
   * @param play 是否立即播放
   * @param autoEnd 是否为歌曲自动播放结束
   * @param canAutoPlay HTTP shell owner 存活检查
   */
  public async nextOrPrev(
    type: "next" | "prev" = "next",
    play: boolean = true,
    autoEnd: boolean = false,
    canAutoPlay?: () => boolean,
  ) {
    this.radioOperation = undefined;
    this.autoPlayIntent = play;
    this.autoPlayOwner = canAutoPlay;
    const statusStore = useStatusStore();
    const dataStore = useDataStore();
    try {
      // 立即更新UI状态，防止用户重复点击
      statusStore.playLoading = true;
      statusStore.playStatus = false;
      // 获取数据
      const { playList } = dataStore;
      const { playSongMode } = statusStore;
      // 若为私人FM
      if (statusStore.radioMode) {
        await this.nextRadio(false, true, canAutoPlay, play, autoEnd ? "continuation" : undefined);
        return;
      }
      // 列表长度
      const playListLength = playList.length;
      // 播放列表是否为空
      if (playListLength === 0) {
        window.$message.error("播放列表为空，请添加歌曲");
        return;
      }
      // mpv keep-open=no：自然结束后文件已关闭，seek/play 不能重开。
      if (playListLength === 1 || (playSongMode === "repeat-once" && autoEnd)) {
        if (
          audioManager.engineId === PLAYBACK_ENGINE_ID.MPV &&
          (autoEnd || audioManager.state === "ended")
        ) {
          await this.restartTrack(play, canAutoPlay);
          return;
        }
        statusStore.playLoading = false;
        this.setSeek(0);
        await this.play(canAutoPlay);
        return;
      }
      // 列表循环、单曲循环（手动切歌）、处于心动模式或随机模式
      if (
        playSongMode === "repeat" ||
        playSongMode === "repeat-once" ||
        playSongMode === "shuffle"
      ) {
        statusStore.playIndex += type === "next" ? 1 : -1;
      } else {
        throw new Error("The play mode is not supported");
      }
      // 索引是否越界
      if (statusStore.playIndex < 0) {
        statusStore.playIndex = playListLength - 1;
      } else if (statusStore.playIndex >= playListLength) {
        statusStore.playIndex = 0;
      }
      // 重置播放进度
      statusStore.currentTime = 0;
      statusStore.progress = 0;
      // 初始化播放器（不传入seek参数，确保从头开始播放）
      await this.initPlayer(play, 0, "", canAutoPlay, false, autoEnd ? "continuation" : undefined);
    } catch (error) {
      this.logPlaybackError("Error in nextOrPrev:", error);
      statusStore.playLoading = false;
      throw error;
    }
  }
  /** 本地临时封面变化沿用现有配色请求代次，不写入歌曲快照。 */
  public updateArtworkTheme(url: string): Promise<void> {
    return songManager.getCoverColor(url);
  }
  private nativeModeCoordinator() {
    if (!this.nativeModes) {
      const data = useDataStore();
      const status = useStatusStore();
      const music = useMusicStore();
      this.nativeModes = createNativePlayModeCoordinator({
        read: () => ({
          mode: status.playSongMode,
          playList: data.playList,
          originalPlayList: data.originalPlayList,
          playIndex: status.playIndex,
          currentSong: music.playSong,
          revision: data.playbackRevision,
        }),
        readOriginal: () => data.getOriginalPlayList(false),
        shuffle: (songs) => shuffleArray(songs),
        commit: (snapshot) => {
          data.$patch({
            playList: snapshot.playList,
            originalPlayList: snapshot.originalPlayList,
            playbackRevision: Symbol("playback"),
          });
          status.$patch({ playIndex: snapshot.playIndex, playSongMode: snapshot.mode });
        },
        persist: (snapshot) => data.persistPlayModeLists(snapshot),
      });
    }
    return this.nativeModes;
  }
  /**
   * 切换播放模式
   */
  public async togglePlayMode(mode: PlayModeType | false, isCurrent: () => boolean = () => true) {
    if (isMygo) {
      const result = await this.nativeModeCoordinator().request({ target: mode, isCurrent });
      if (result.status === "persist-failed" && isCurrent()) {
        window.$message?.warning(t("message.play_mode_save_failed"));
      }
      return result;
    }
    const statusStore = useStatusStore();
    const dataStore = useDataStore();
    const musicStore = useMusicStore();
    // 计算目标模式
    let targetMode: PlayModeType;
    if (mode) {
      targetMode = mode;
    } else {
      switch (statusStore.playSongMode) {
        case "repeat":
          targetMode = "repeat-once";
          break;
        case "shuffle":
          targetMode = "repeat";
          break;
        case "repeat-once":
          targetMode = "shuffle";
          break;
        default:
          targetMode = "repeat";
      }
    }
    // 进入随机模式：保存原顺序并打乱当前歌单
    if (targetMode === "shuffle" && statusStore.playSongMode !== "shuffle") {
      const currentList = dataStore.playList;
      if (currentList && currentList.length > 1) {
        const currentSongId = musicStore.playSong?.id;
        const currentPlatform = musicStore.playSong?.platform;
        await dataStore.setOriginalPlayList(currentList);
        const shuffled = shuffleArray(currentList);
        await dataStore.setPlayList(shuffled);
        if (currentSongId) {
          const newIndex = shuffled.findIndex(
            (s) => s?.id === currentSongId && s?.platform === currentPlatform,
          );
          if (newIndex !== -1) useStatusStore().playIndex = newIndex;
        }
      }
    }
    // 离开随机模式：恢复到原顺序
    if (
      statusStore.playSongMode === "shuffle" &&
      (targetMode === "repeat" || targetMode === "repeat-once")
    ) {
      const original = await dataStore.getOriginalPlayList();
      if (original && original.length) {
        const currentSongId = musicStore.playSong?.id;
        const currentPlatform = musicStore.playSong?.platform;
        await dataStore.setPlayList(original);
        if (currentSongId) {
          const origIndex = original.findIndex(
            (s) => s?.id === currentSongId && s?.platform === currentPlatform,
          );
          useStatusStore().playIndex = origIndex !== -1 ? origIndex : 0;
        } else {
          useStatusStore().playIndex = 0;
        }
        await dataStore.clearOriginalPlayList();
      }
    }
    // 应用模式
    statusStore.playSongMode = targetMode;
    return undefined;
  }
  /** 两种引擎共用的音源；地图的分析入口只接受本地音频。 */
  public getSongMapSource(): { url: string; offset: number } | undefined {
    const cue = this.cuePlayback;
    if (!useMusicStore().playSong.path && !this.downloadedPlayback) return;
    const url =
      this.recovery.getCurrentSourceUrl() ?? (cue && localResourceURL("audio", cue.entry));
    return url ? { url, offset: cue?.range.start ?? 0 } : undefined;
  }

  /** 拖动绑定到开始操作时的曲目。CUE 拖动期间暂停整轨，避免松手前越过轨道边界。 */
  public beginProgressDrag(): (time?: number) => void {
    const requestId = this.playRequestId;
    const cue = this.cuePlayback;
    if (!cue) {
      return (time) => {
        if (time !== undefined && requestId === this.playRequestId) this.setSeek(time);
      };
    }
    if (this.cueScrub || this.initializingRequestId !== undefined) return () => {};

    const scrub = { ended: false };
    const initialTime = this.getSeek();
    const shouldResume = this.autoPlayIntent && !audioManager.paused;
    const autoPlayOwner = this.autoPlayOwner;
    this.cueScrub = scrub;
    this.cancelCueTimer();
    if (shouldResume) {
      // 只暂停引擎，不覆盖用户的播放意图。用户在拖动时主动暂停仍然优先。
      void audioManager
        .pause()
        .catch((error: unknown) => this.logPlaybackError("暂停拖动失败", error));
    }

    return (time) => {
      if (this.cueScrub !== scrub || requestId !== this.playRequestId) return;
      this.cueScrub = undefined;
      const resume = shouldResume && this.autoPlayIntent && (!autoPlayOwner || autoPlayOwner());
      if (scrub.ended) {
        void this.initPlayer(resume, time ?? initialTime, "", autoPlayOwner);
        return;
      }
      if (time !== undefined) this.setSeek(time);
      if (resume && audioManager.paused) {
        void this.play(autoPlayOwner).catch((error: unknown) =>
          this.logPlaybackError("拖动后恢复失败", error),
        );
      }
    };
  }

  /**
   * 设置播放进度
   * @param time 播放进度（单位：毫秒）
   */
  public setSeek(time: number) {
    this.cancelAutoMix();
    const statusStore = useStatusStore();
    const cue = this.cuePlayback;
    if (cue) {
      time = this.clampCueSeek(time);
      this.cancelCueTimer();
      cue.seekTarget = time + cue.range.start;
      cue.stoppedAtEnd = false;
    } else if (time < 0 || time > this.getDuration()) {
      time = Math.max(0, Math.min(time, this.getDuration()));
    }
    const pending = audioManager.seek((time + (cue?.range.start ?? 0)) / 1000);
    if (cue) {
      const target = cue.seekTarget;
      void Promise.resolve(pending).catch((error: unknown) => {
        if (cue === this.cuePlayback && cue.seekTarget === target) cue.seekTarget = undefined;
        this.logPlaybackError("CUE 跳转失败", error);
      });
    }
    statusStore.currentTime = time;
    statusStore.$persist?.();
    this.notifySeek();
  }

  private clampCueSeek(time: number) {
    // 拖动到 100% 也不能跳进下一轨。
    if (!Number.isFinite(time)) return 0;
    return Math.min(Math.max(0, time), Math.max(0, this.getDuration() - 1));
  }
  /**
   * 获取播放进度
   * @returns 播放进度（单位：毫秒）
   */
  public getSeek(): number {
    const cue = this.cuePlayback;
    const time = cue?.seekTarget ?? audioManager.currentTime * 1000;
    const range = cue?.range;
    return Math.floor(range ? Math.max(0, Math.min(time, range.end) - range.start) : time);
  }
  /**
   * 获取播放时长
   * @returns 播放时长（单位：毫秒）
   */
  public getDuration(): number {
    const range = this.cuePlayback?.range;
    return Math.floor(range ? range.end - range.start : audioManager.duration * 1000);
  }
  /**
   * 设置播放速率
   */
  public setRate(rate: number) {
    const statusStore = useStatusStore();
    const changed = audioManager.setRate(rate);
    statusStore.playRate = rate;
    if (this.cuePlayback) {
      this.cancelCueTimer();
      void Promise.resolve(changed).then(() => this.scheduleCueBoundary());
    }
  }

  /**
   * 设置播放音量
   */
  public setVolume(actions: number | "up" | "down" | WheelEvent) {
    const statusStore = useStatusStore();
    const increment = 0.05;

    if (typeof actions === "number") {
      actions = Math.max(0, Math.min(actions, 1));
      statusStore.playVolume = actions;
    } else if (actions === "up" || actions === "down") {
      statusStore.playVolume = Math.max(
        0,
        Math.min(statusStore.playVolume + (actions === "up" ? increment : -increment), 1),
      );
    } else {
      const deltaY = actions.deltaY;
      const volumeChange = deltaY > 0 ? -increment : increment;
      statusStore.playVolume = Math.max(0, Math.min(statusStore.playVolume + volumeChange, 1));
    }

    audioManager.setVolume(statusStore.playVolume);
  }

  /**
   * 切换静音
   */
  public toggleMute() {
    const statusStore = useStatusStore();
    const isMuted = statusStore.playVolume === 0;

    if (isMuted) {
      statusStore.playVolume = statusStore.playVolumeMute;
    } else {
      statusStore.playVolumeMute = audioManager.getVolume();
      statusStore.playVolume = 0;
    }
    audioManager.setVolume(statusStore.playVolume);
  }

  /**
   * 更新播放列表
   * @param data 播放列表
   * @param song 当前播放歌曲
   * @param playlist
   * @param options 配置
   * @param options.showTip 是否显示提示
   * @param options.scrobble 是否打卡
   * @param options.play 是否直接播放
   */
  public async updatePlayList(
    data: SongInfo[],
    song?: SongInfo,
    playlist: {
      id?: string;
      platform?: string;
      type?: string;
    } = {
      id: "",
      platform: "",
      type: "",
    },
    options: {
      showTip?: boolean;
      scrobble?: boolean;
      play?: boolean;
    } = {
      showTip: true,
      scrobble: true,
      play: true,
    },
  ) {
    if (!data || !data.length) return;
    const dataStore = useDataStore();
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    // 获取配置
    const { showTip, play } = options;
    // 处理随机播放模式
    let processedData = cloneDeep(data);
    if (statusStore.playSongMode === "shuffle") {
      // 保存原始播放列表
      await dataStore.setOriginalPlayList(cloneDeep(data));
      // 随机排序
      processedData = shuffleArray(processedData);
    }
    // 更新列表
    await dataStore.setPlayList(processedData);
    // 关闭特殊模式
    if (statusStore.radioMode) statusStore.radioMode = false;
    // 是否直接播放
    if (song && typeof song === "object" && "id" in song) {
      // 列表变化后，即使复用当前音频也要更新歌曲在新列表中的位置。
      statusStore.playIndex = processedData.findIndex(
        (item) => item.id === song.id && item.platform === song.platform,
      );
      // 是否为当前播放歌曲
      if (musicStore.playSong.id === song.id && musicStore.playSong.platform === song.platform) {
        if (play) await this.play();
      } else {
        // 播放
        await this.initPlayer();
      }
    } else {
      statusStore.playIndex =
        statusStore.playSongMode === "shuffle"
          ? Math.floor(Math.random() * processedData.length)
          : 0;
      await this.initPlayer();
    }
    musicStore.playPlaylist.type = playlist.type || "";
    musicStore.playPlaylist.id = playlist.id || "";
    musicStore.playPlaylist.platform = playlist.platform || "";
    if (showTip) window.$message.success("已开始播放");
  }

  /**
   * 添加下一首歌曲
   * @param song 歌曲
   * @param play 是否立即播放
   */
  public async addNextSong(song: SongInfo, play: boolean = false) {
    const dataStore = useDataStore();
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    const isCurrent = songEqual(musicStore.playSong, song);
    if (isCurrent && !play) return;

    // 关闭特殊模式
    if (statusStore.radioMode) statusStore.radioMode = false;

    // 是否为当前播放歌曲
    if (isCurrent) {
      this.play();
      window.$message.success(t("message.play_started"));
      return;
    }
    // 尝试添加
    const currentSongId = musicStore.playSong.id;
    const currentPlatform = musicStore.playSong.platform;
    const songIndex = await dataStore.setNextPlaySong(song, statusStore.playIndex);
    // 播放歌曲
    if (songIndex < 0) return;
    if (statusStore.playSongMode === "shuffle") {
      await dataStore.addSongToOriginalList(song, musicStore.playSong);
    }
    if (play) {
      this.togglePlayIndex(songIndex, true);
    } else {
      // 修正当前播放索引
      const newCurrentIndex = dataStore.playList.findIndex(
        (s) => s.id === currentSongId && s.platform === currentPlatform,
      );
      if (newCurrentIndex !== -1 && newCurrentIndex !== statusStore.playIndex) {
        statusStore.playIndex = newCurrentIndex;
      }
      window.$message.success(t("message.added_to_next_play"));
    }
  }

  /** 将原生拖入的曲目批量加入普通播放队列，不改变曲库目录。 */
  public async playDroppedSongs(songs: SongInfo[]) {
    const [first] = songs;
    if (!first) return;
    const data = useDataStore();
    const status = useStatusStore();
    const playing = useMusicStore().playSong;
    const current = data.playList[status.playIndex];
    const { queue, currentIndex } = insertDroppedSongs(data.playList, songs, current);
    const index = queue.findIndex(
      (song) => song.id === first.id && song.platform === first.platform,
    );
    const original = data.originalPlayList.length ? data.originalPlayList : data.playList;
    status.radioMode = false;
    const writes: Promise<unknown>[] = [data.setPlayList(queue)];
    if (status.playSongMode === "shuffle") {
      writes.push(data.setOriginalPlayList(insertDroppedSongs(original, songs, current).queue));
    }
    if (index === currentIndex && playing.id === first.id && playing.platform === first.platform) {
      status.playIndex = index;
      await Promise.all([...writes, this.play()]);
    } else {
      await Promise.all([...writes, this.togglePlayIndex(index, true)]);
    }
  }
  /**
   * 切换播放索引
   * @param index 播放索引
   * @param play 是否立即播放
   */
  public async togglePlayIndex(index: number, play: boolean = false) {
    const dataStore = useDataStore();
    const statusStore = useStatusStore();
    try {
      // 立即更新UI状态，防止用户重复点击
      statusStore.playLoading = true;
      statusStore.playStatus = false;
      // 获取数据
      const { playList } = dataStore;
      // 若超出播放列表
      if (index >= playList.length) return;
      // 相同
      if (!play && statusStore.playIndex === index) {
        this.play();
        return;
      }
      // 更改状态
      statusStore.playIndex = index;
      // 重置播放进度（切换歌曲时必须重置）
      statusStore.currentTime = 0;
      statusStore.progress = 0;
      statusStore.lyricIndex = -1;
      await this.initPlayer(true, 0);
    } catch (error) {
      this.logPlaybackError("Error in togglePlayIndex:", error);
      statusStore.playLoading = false;
      throw error;
    }
  }
  /**
   * 移除指定歌曲
   * @param index 歌曲索引
   */
  public removeSongIndex(index: number) {
    const dataStore = useDataStore();
    const statusStore = useStatusStore();
    // 获取数据
    const { playList } = dataStore;
    // 若超出播放列表
    if (index >= playList.length) return;
    // 仅剩一首
    if (playList.length === 1) {
      this.cleanPlayList();
      return;
    }
    const targetSong = playList[index];
    // 是否为当前播放歌曲
    const isCurrentPlay = statusStore.playIndex === index;
    // 深拷贝，防止影响原数据
    const newPlaylist = cloneDeep(playList);
    // 若移除当前播放且为最后一首
    if (isCurrentPlay && index === playList.length - 1) {
      statusStore.playIndex = 0;
    }
    // 若为当前播放之后
    else if (statusStore.playIndex > index) {
      statusStore.playIndex--;
    }
    // 移除指定歌曲
    newPlaylist.splice(index, 1);
    dataStore.setPlayList(newPlaylist);
    if (statusStore.playSongMode === "shuffle" && targetSong) {
      dataStore.removeSongFromOriginalList(targetSong);
    }
    // 若为当前播放
    if (isCurrentPlay) {
      this.initPlayer(statusStore.playStatus);
    }
  }

  /** 只调整实际播放队列，保留当前音源、当前索引所指条目和随机前的原始顺序。 */
  public async moveQueueItem(from: number, to: number, revision: symbol): Promise<boolean> {
    const data = useDataStore();
    const status = useStatusStore();
    if (
      revision !== data.playbackRevision ||
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= data.playList.length ||
      to >= data.playList.length
    )
      return false;

    const queue = [...data.playList];
    const [item] = queue.splice(from, 1);
    queue.splice(to, 0, item);
    const current = status.playIndex;
    let nextIndex = current;
    if (current === from) nextIndex = to;
    else if (from < current && current <= to) nextIndex--;
    else if (to <= current && current < from) nextIndex++;
    const saved = data.setPlayList(queue);
    status.playIndex = nextIndex;
    await saved;
    return true;
  }
  /**
   * 清空播放列表
   */
  public async cleanPlayList() {
    this.radioOperation = undefined;
    this.clearCuePlayback();
    ++this.playRequestId;
    await audioManager.clearSource();
    this.recovery.closeHttpDialog();
    this.recovery.closeMpvDialog();
    this.recovery.clearAttempt();
    const dataStore = useDataStore();
    const statusStore = useStatusStore();
    await audioManager.stop();
    this.resetStatus();
    statusStore.resetPlayStatus();
    await dataStore.setPlayList([]);
    await dataStore.clearOriginalPlayList();
  }
  /** 保存设置后重新解析当前源；恢复阶段持续读取最新播放意图。 */
  public async changePlaybackOutput(engine?: PlaybackEngineId): Promise<void> {
    const setting = useSettingStore();
    if (engine) setting.playbackEngine = engine;
    const seek = this.getSeek();
    const status = useStatusStore();
    if (!status.playLoading) this.autoPlayIntent = status.playStatus;
    if (songManager.getPlaySongData()) {
      await this.initPlayer(
        true,
        seek,
        status.playQuality,
        this.autoPlayOwner,
        true,
        "manual-retry",
      );
    } else {
      ++this.playRequestId;
      await audioManager.clearSource();
      await audioManager.setEngine(isMygo ? setting.playbackEngine : PLAYBACK_ENGINE_ID.WEB_AUDIO);
      await this.toggleOutputDevice();
    }
  }
  /**
   * 切换输出设备
   * @param deviceId 输出设备
   */
  public async toggleOutputDevice(deviceId?: string) {
    const settingStore = useSettingStore();
    const engine = isMygo
      ? (settingStore.playbackEngine ?? PLAYBACK_ENGINE_ID.WEB_AUDIO)
      : PLAYBACK_ENGINE_ID.WEB_AUDIO;
    const selected =
      deviceId ?? settingStore.outputDevices?.[engine]?.id ?? settingStore.playDevice;
    if (typeof selected !== "string") return;
    const id =
      !selected || selected === "default"
        ? engine === PLAYBACK_ENGINE_ID.MPV
          ? "auto"
          : ""
        : selected;
    try {
      if (id && id !== "auto") {
        const devices = await audioManager.getOutputDevices();
        if (!devices.some((device) => device.id === id && device.available)) {
          await audioManager.pause();
          throw new PlaybackOutputError(t("mygo.audio.device_unavailable"));
        }
      }
      await audioManager.setSinkId(id);
    } catch (error) {
      await Promise.resolve(audioManager.pause()).catch((pauseError: unknown) =>
        this.logPlaybackError("暂停输出失败:", pauseError),
      );
      if (error instanceof PlaybackOutputError) throw error;
      throw new PlaybackOutputError(t("message.output_device_change_failed"), { cause: error });
    }
  }
  /** 应用已选模式；关闭时仍保留频谱与输出峰值保护。 */
  public syncEqualizer(): void {
    const { eqMode, eqCalibration, eqEnabled, eqBands, eqPreamp } = useStatusStore();
    if (eqMode === "calibration" && eqCalibration) {
      audioManager.setEqualizerCalibration({ profile: eqCalibration, enabled: eqEnabled });
    } else if (eqEnabled && eqBands.length === equalizerFrequencies.length) {
      audioManager.setEqualizerGains(eqBands, eqPreamp);
    } else {
      audioManager.setEqualizerGains([]);
    }
  }
  /**
   * 切换桌面歌词
   */
  public toggleDesktopLyric() {
    const session = desktopLyricsSession.value;
    if (session?.ready.value) {
      this.requestNativeDesktopLyrics(
        !(session.window.value?.visible || session.window.value?.pending),
      );
    }
  }
  /**
   * 显式设置桌面歌词显示/隐藏
   * @param show 是否显示
   */
  public setDesktopLyricShow(show: boolean) {
    this.requestNativeDesktopLyrics(show);
  }

  private requestNativeDesktopLyrics(show: boolean): void {
    const session = desktopLyricsSession.value;
    if (!session?.ready.value) return;
    // 显示标记由主会话的窗口回执更新，pending 不能冒充窗口已打开。
    void session.requestVisible(show).catch(() => {
      window.$message?.error(t("message.desktop_lyrics_connection_failed"));
    });
  }

  // 切换音质
  async changeQuality(quality: string) {
    const statusStore = useStatusStore();
    statusStore.selectedQuality = quality;
    if (isMygo && useSettingStore().playbackEngine === PLAYBACK_ENGINE_ID.MPV) {
      const failed =
        this.failedRequestId === this.playRequestId || (!!audioManager.src && !!audioManager.error);
      if (
        statusStore.playQuality === quality &&
        !failed &&
        (audioManager.src || this.initializingRequestId === this.playRequestId)
      )
        return;
      const pending = this.qualityChange;
      let seek = 0;
      if (!failed) {
        if (pending?.requestId === this.playRequestId) seek = pending.seek;
        else {
          const position = this.getSeek();
          if (Number.isFinite(position) && position >= 0 && position < this.getDuration()) {
            seek = position;
          }
        }
      }
      if (seek === 0) {
        statusStore.currentTime = 0;
        statusStore.progress = 0;
      }
      statusStore.playQuality = quality;
      await this.initPlayer(true, seek, quality, undefined, false, "quality-change");
      return;
    }
    const failed = this.failedRequestId === this.playRequestId || !!audioManager.error;
    if (statusStore.playQuality === quality && !failed) return;
    statusStore.playQuality = quality;
    await this.initPlayer(
      true,
      failed ? 0 : statusStore.currentTime,
      quality,
      undefined,
      false,
      "quality-change",
    );
  }

  selectPlayQuality(songInfo: SongInfo, quality: string): Link | null {
    const statusStore = useStatusStore();
    const settingStore = useSettingStore();
    return selectPlaybackQuality(songInfo, {
      engine: isMygo ? settingStore.playbackEngine : PLAYBACK_ENGINE_ID.WEB_AUDIO,
      requested: quality,
      configured: settingStore.songLevel,
      current: statusStore.playQuality,
      selected: statusStore.selectedQuality,
    });
  }

  /**
   * 初始化私人FM
   * @param init 是否初始化
   * @param playNext 是否播放下一首
   */
  async nextRadio(
    init: boolean = true,
    playNext: boolean = false,
    canAutoPlay?: () => boolean,
    autoPlay: boolean = true,
    reason?: "continuation",
  ) {
    const operation = Symbol("radio");
    this.radioOperation = operation;
    this.recovery.closeHttpDialog();
    this.recovery.closeMpvDialog();
    this.autoPlayIntent = autoPlay;
    this.autoPlayOwner = canAutoPlay;
    const requestId = this.playRequestId;
    const musicStore = useMusicStore();
    const statusStore = useStatusStore();
    const radio = musicStore.radio;
    const { id, platform } = radio;
    const isCurrent = () =>
      this.radioOperation === operation &&
      requestId === this.playRequestId &&
      musicStore.radio === radio &&
      radio.id === id &&
      radio.platform === platform;
    try {
      const loadPage = async (page: number) => {
        const result = await listRadioSongs(id, platform, page);
        // No radio state is published until this exact pre-init operation wins.
        if (!isCurrent()) return false;
        radio.playIndex = 0;
        if (!isCurrent()) return false;
        radio.list = result.list;
        if (!isCurrent()) return false;
        radio.pageIndex = result.page_index || page;
        return isCurrent();
      };
      if (init || radio.list.length === 0) {
        if (!(await loadPage(1))) return;
        if (!isCurrent()) return;
        statusStore.radioMode = true;
      } else if (playNext) {
        if (radio.playIndex < radio.list.length - 1) {
          if (!isCurrent()) return;
          radio.playIndex++;
        } else if (!(await loadPage(radio.pageIndex + 1 || 1))) return;
      } else return;
      if (!isCurrent()) return;
      this.resetStatus(isCurrent);
      if (!isCurrent()) return;
      // initPlayer consumes the token as it acquires a new source request.
      await this.initPlayer(this.autoPlayIntent, 0, "", canAutoPlay, false, reason);
    } catch (error) {
      if (isCurrent()) this.logPlaybackError("Failed to initialize radio:", error);
    }
  }

  /**
   * 开始定时关闭
   */
  public startAutoCloseTimer(time: number, remainTime: number) {
    const statusStore = useStatusStore();
    if (!time || !remainTime) return;
    if (this.autoCloseInterval) {
      clearInterval(this.autoCloseInterval);
      this.autoCloseInterval = undefined;
    }
    Object.assign(statusStore.autoClose, {
      enable: true,
      time,
      remainTime,
    });
    this.autoCloseInterval = setInterval(() => {
      if (statusStore.autoClose.remainTime <= 0) {
        clearInterval(this.autoCloseInterval);
        this.autoCloseInterval = undefined;
        if (!statusStore.autoClose.waitSongEnd) {
          this.executeAutoClose();
        }
        return;
      }
      statusStore.autoClose.remainTime--;
    }, 1000);
  }
  /**
   * 执行自动关闭
   */
  private executeAutoClose() {
    console.log("🔄 执行自动关闭");
    this.pause();
    const { autoClose } = useStatusStore();
    autoClose.enable = false;
    autoClose.remainTime = autoClose.time * 60;
  }
}

let _player: Player | null = null;

/**
 * 获取播放器实例
 * @returns Player
 */
export const usePlayer = (): Player => {
  if (!_player) _player = new Player();
  return _player;
};
