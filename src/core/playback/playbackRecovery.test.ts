import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlaybackRecovery, type PlaybackRecoveryDependencies } from "./playbackRecovery";

vi.mock("@/i18n", () => ({ t: (key: string) => key }));

interface DialogCallbacks {
  onPositiveClick(): unknown;
  onNegativeClick(): unknown;
  onClose(): unknown;
  onEsc(): unknown;
}

function setup() {
  const context = {
    requestId: 1,
    radio: false,
    autoPlay: true,
    owner: undefined as (() => boolean) | undefined,
    song: { id: "a", platform: "test" },
  };
  const status = { playStatus: true, playLoading: true, playQuality: "flac" };
  const audio = {
    engineId: "web-audio" as "web-audio" | "mpv",
    error: undefined as PlaybackRecoveryDependencies["audio"]["error"],
    getErrorCode: vi.fn(() => 4),
    pause: vi.fn(async () => {}),
  };
  const deps = {
    audio,
    isMygo: () => true,
    getRequestId: () => context.requestId,
    hasRadioOperation: () => context.radio,
    getAutoPlayOwner: () => context.owner,
    revokeAutoPlay: vi.fn(() => {
      context.autoPlay = false;
    }),
    getStatus: () => status,
    getSong: () => context.song,
    canContinue: (requestId: number) =>
      requestId === context.requestId &&
      context.autoPlay &&
      !context.radio &&
      context.owner?.() !== false,
    hasNextTrack: () => true,
    reloadSource: vi.fn(async () => {}),
    getSeek: () => 12000,
    getSongLogInfo: () => "test song",
    logError: vi.fn(),
    selectMpv: vi.fn(),
    initPlayer: vi.fn<PlaybackRecoveryDependencies["initPlayer"]>(async () => {}),
    createPlayer: vi.fn<PlaybackRecoveryDependencies["createPlayer"]>(async () => {}),
    next: vi.fn<PlaybackRecoveryDependencies["next"]>(async () => {}),
  } satisfies PlaybackRecoveryDependencies;
  const destroy = vi.fn();
  const warning = vi.fn<(options: DialogCallbacks) => unknown>(() => ({ destroy }));
  const error = vi.fn();
  const open = vi.fn();
  vi.stubGlobal("window", {
    location: { protocol: "https:" },
    $dialog: { warning },
    $message: { error },
    open,
  });
  const recovery = new PlaybackRecovery(deps);
  const record = (src = "http://audio.example/a.mp3", requestId = context.requestId) =>
    recovery.recordAttempt({ src, requestId, autoPlay: true, seek: 1000 });
  const dialog = () => warning.mock.calls.at(-1)![0];
  return { recovery, context, status, deps, audio, warning, destroy, error, open, record, dialog };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("PlaybackRecovery retry budget", () => {
  it("deduplicates by request and immediately admits a new source request", async () => {
    const { recovery, context, deps } = setup();
    await recovery.handlePlaybackError("network", { refresh: true });
    await recovery.handlePlaybackError("network", { refresh: true });
    expect(deps.reloadSource).toHaveBeenCalledTimes(1);
    context.requestId++;
    await recovery.handlePlaybackError("network", { refresh: true });
    expect(deps.reloadSource).toHaveBeenCalledTimes(2);
    expect(deps.next).not.toHaveBeenCalled();
  });

  it("refreshes ambiguous network errors twice and stops on the current song", async () => {
    const { recovery, context, deps, error, status } = setup();
    for (let i = 0; i < 4; i++) {
      context.requestId++;
      await recovery.handlePlaybackError("network", { refresh: true });
    }
    expect(deps.reloadSource).toHaveBeenCalledTimes(2);
    expect(deps.next).not.toHaveBeenCalled();
    expect(error).toHaveBeenLastCalledWith("network");
    expect(status).toMatchObject({ playStatus: false, playLoading: false });
  });

  it("refreshes a confirmed source failure twice, then skips within the same budget", async () => {
    const { recovery, context, deps, error } = setup();
    for (let i = 0; i < 4; i++) {
      context.requestId++;
      await recovery.handlePlaybackError("missing", { trackFailure: true, refresh: true });
    }
    expect(deps.reloadSource).toHaveBeenCalledTimes(2);
    expect(deps.next).toHaveBeenCalledExactlyOnceWith(true, true, undefined);
    expect(error).toHaveBeenLastCalledWith("播放错误次数过多，已停止播放");
  });

  it("resets the song budget by both id and platform but stops at total 15", async () => {
    const { recovery, context, deps, error } = setup();
    for (let i = 0; i < 15; i++) {
      context.song = { id: "same-id", platform: `platform-${i}` };
      context.requestId++;
      await recovery.handlePlaybackError("decode", { trackFailure: true });
    }
    expect(deps.next).toHaveBeenCalledTimes(14);
    expect(error).toHaveBeenLastCalledWith("播放错误次数过多，已停止播放");
    context.song.id = "sixteenth";
    context.requestId++;
    await recovery.handlePlaybackError("decode", { trackFailure: true });
    expect(deps.next).toHaveBeenCalledTimes(14);
  });

  it("an explicit reset clears both budgets while closing dialogs and clearing attempts does not", async () => {
    const { recovery, context, deps, error } = setup();
    for (let i = 0; i < 3; i++) {
      context.requestId++;
      await recovery.handlePlaybackError("decode", { trackFailure: true });
    }
    recovery.closeHttpDialog();
    recovery.closeMpvDialog();
    recovery.clearAttempt();
    context.requestId++;
    await recovery.handlePlaybackError("decode", { trackFailure: true });
    expect(deps.next).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenLastCalledWith("播放错误次数过多，已停止播放");
    recovery.resetBudget();
    context.autoPlay = true;
    context.requestId++;
    await recovery.handlePlaybackError("network", { refresh: true });
    expect(deps.reloadSource).toHaveBeenCalledTimes(1);
  });

  it("reads the latest pause and owner intent when refreshing or skipping", async () => {
    const { recovery, context, deps } = setup();
    context.autoPlay = false;
    context.owner = () => true;
    await recovery.handlePlaybackError("network", { refresh: true });
    expect(deps.reloadSource).not.toHaveBeenCalled();
    context.requestId++;
    context.autoPlay = true;
    context.owner = () => false;
    await recovery.handlePlaybackError("decode", { trackFailure: true });
    expect(deps.next).not.toHaveBeenCalled();
  });
});

describe("PlaybackRecovery dialog contracts", () => {
  it("prioritizes HTTPS, deduplicates it, and settles dismissal only once", () => {
    const { recovery, context, record, warning, dialog, deps } = setup();
    record();
    recovery.handleMediaError(4);
    recovery.handleMediaError(4);
    expect(warning).toHaveBeenCalledTimes(1);
    dialog().onClose();
    dialog().onEsc();
    expect(deps.next).not.toHaveBeenCalled();
    context.requestId++;
    recovery.closeHttpDialog();
    recovery.clearAttempt();
    record();
    recovery.handleMediaError(2);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(deps.initPlayer).not.toHaveBeenCalled();
  });

  it("rejects destroyed HTTPS callbacks after a newer request", () => {
    const { recovery, context, record, dialog, deps, open, destroy } = setup();
    record();
    recovery.handleMediaError(4);
    const old = dialog();
    context.requestId++;
    recovery.closeHttpDialog();
    recovery.clearAttempt();
    old.onPositiveClick();
    old.onNegativeClick();
    old.onClose();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    expect(deps.createPlayer).not.toHaveBeenCalled();
    expect(deps.next).not.toHaveBeenCalled();
  });

  it("retries HTTPS using the latest attempt intent", () => {
    const { recovery, context, record, dialog, deps } = setup();
    record();
    recovery.handleMediaError(4);
    recovery.cancelAttemptAutoplay(0);
    recovery.updateAttemptIntent(true, () => context.autoPlay);
    recovery.cancelAttemptAutoplay(1);
    dialog().onNegativeClick();
    expect(deps.createPlayer).toHaveBeenCalledWith(
      "https://audio.example/a.mp3",
      false,
      12000,
      expect.any(Function),
      undefined,
    );
  });

  it.each(["radio", "engine"])("ignores a pending HTTPS retry after %s changes", (change) => {
    const { recovery, context, record, dialog, deps } = setup();
    record();
    recovery.handleMediaError(4);
    if (change === "radio") context.radio = true;
    else deps.audio.engineId = "mpv";
    dialog().onNegativeClick();
    expect(deps.createPlayer).not.toHaveBeenCalled();
  });

  it.each(["request", "radio", "engine"])(
    "ignores late mpv callbacks after %s changes",
    async (change) => {
      const { recovery, context, record, dialog, deps } = setup();
      record("https://audio.example/a.mp3");
      recovery.handleMediaError(3);
      const old = dialog();
      if (change === "request") context.requestId++;
      if (change === "radio") context.radio = true;
      if (change === "engine") deps.audio.engineId = "mpv";
      recovery.closeMpvDialog();
      await old.onPositiveClick();
      old.onNegativeClick();
      expect(deps.selectMpv).not.toHaveBeenCalled();
      expect(deps.initPlayer).not.toHaveBeenCalled();
      expect(deps.revokeAutoPlay).not.toHaveBeenCalled();
    },
  );

  it("deduplicates mpv by request even after dismissal and permits a new request", () => {
    const { recovery, context, record, dialog, warning, deps } = setup();
    record("https://audio.example/a.mp3");
    recovery.handleMediaError(3);
    dialog().onNegativeClick();
    recovery.closeMpvDialog();
    recovery.handleMediaError(3);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(deps.next).not.toHaveBeenCalled();
    context.requestId++;
    record("https://audio.example/a.mp3");
    recovery.handleMediaError(3);
    expect(warning).toHaveBeenCalledTimes(2);
  });

  it("ignores a late HTTPS retry rejection after its request was replaced", async () => {
    const { recovery, context, record, dialog, deps } = setup();
    let reject!: (error: Error) => void;
    deps.createPlayer.mockImplementation(
      () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
    );
    deps.audio.getErrorCode.mockReturnValue(0);
    record();
    recovery.handleMediaError(4);
    dialog().onNegativeClick();
    context.requestId++;
    reject(new Error("late failure"));
    await Promise.resolve();
    expect(deps.logError).not.toHaveBeenCalled();
    expect(deps.next).not.toHaveBeenCalled();
  });
});
